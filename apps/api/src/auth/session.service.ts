import { Injectable } from '@nestjs/common';
import type { ClientInfo } from '../common/request-context';
import { PlatformDb } from '../prisma/platform-db.service';
import type { Db } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.module';
import { TenantDb } from '../tenancy/tenant-db.service';
import { ADMIN_SESSION_TTL_SECONDS, type Audience, REFRESH_TOKEN_TTL_SECONDS } from './cookies';
import { generateToken, sha256 } from './crypto';

export type SessionSubject =
  { kind: 'user'; tenantId: string; userId: string } | { kind: 'platform_admin'; adminId: string };

export interface IssuedSession {
  sessionId: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export type RotateResult =
  | ({ ok: true; subject: SessionSubject } & IssuedSession)
  | { ok: false; reason: 'UNKNOWN' | 'EXPIRED' | 'REVOKED' }
  /** An already-used refresh token came back: likely stolen. The whole session is now revoked. */
  | { ok: false; reason: 'REUSED'; sessionId: string; subject: SessionSubject };

export type RevokeReason =
  | 'LOGOUT'
  | 'LOGOUT_ALL'
  | 'USER_REVOKED'
  | 'PASSWORD_RESET'
  | 'REFRESH_TOKEN_REUSE'
  | 'TOTP_RESET'
  | 'BREAK_GLASS'
  // Phase 6: the company's Owner/Manager acted on a staff member or customer.
  | 'DEACTIVATED'
  | 'FORCE_LOGOUT'
  | 'ANONYMISED'
  // Phase 7: a driver's login was removed by the office (ADR-0016 §7).
  | 'LOGIN_REMOVED';

/** How long "this session is still active" is cached. Revocation deletes the cache entry at once. */
const ACTIVE_CACHE_SECONDS = 300;

/** Redis keys (07 §3.3): t:<tenantId>: for tenant data, p: for platform data. */
function cacheKey(subject: SessionSubject, sessionId: string): string {
  return subject.kind === 'user'
    ? `t:${subject.tenantId}:sess:${sessionId}`
    : `p:sess:${sessionId}`;
}

type SessionRow = {
  id: string;
  tenantId: string | null;
  userId: string | null;
  platformAdminId: string | null;
};

/** Stable text form of a subject (cache value and comparisons). */
function subjectKey(subject: SessionSubject): string {
  return subject.kind === 'user'
    ? `u:${subject.tenantId}:${subject.userId}`
    : `a:${subject.adminId}`;
}

function subjectOf(session: SessionRow): SessionSubject {
  if (session.platformAdminId) return { kind: 'platform_admin', adminId: session.platformAdminId };
  return { kind: 'user', tenantId: session.tenantId!, userId: session.userId! };
}

/**
 * Login sessions with rotating refresh tokens (ADR-0006):
 *   - one row per login/device; only SHA-256 hashes of refresh tokens are stored
 *   - every refresh replaces the token; presenting an old one revokes the whole session
 *   - every request checks the session is still active (cached in Redis, cleared on revoke)
 *
 * Tenant sessions are read and written ONLY through TenantDb (RLS: the current tenant's rows), Super Admin
 * sessions ONLY through PlatformDb (RLS: rows without a tenant). A refresh token of tenant A is therefore
 * invisible on tenant B's site, and a tenant token is invisible on the admin site (ADR-0013).
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly platformDb: PlatformDb,
    private readonly redis: RedisService,
  ) {}

  /** Runs `fn` with the database access that matches the audience. */
  private run<T>(audience: Audience, fn: (db: Db) => Promise<T>): Promise<T> {
    return audience === 'tenant' ? this.tenantDb.transaction(fn) : fn(this.platformDb);
  }

  async create(subject: SessionSubject, client: ClientInfo, db?: Db): Promise<IssuedSession> {
    const now = Date.now();
    const absoluteExpiresAt =
      subject.kind === 'platform_admin' ? new Date(now + ADMIN_SESSION_TTL_SECONDS * 1000) : null;
    const refreshExpiresAt = absoluteExpiresAt ?? new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000);
    const refreshToken = generateToken();

    const insert = (target: Db) =>
      target.authSession.create({
        data: {
          ...(subject.kind === 'user'
            ? { tenantId: subject.tenantId, userId: subject.userId }
            : { platformAdminId: subject.adminId }),
          ip: client.ip,
          userAgent: client.userAgent,
          absoluteExpiresAt,
          // tenant_id of the refresh token is copied from the session by a database trigger.
          refreshTokens: {
            create: { tokenHash: sha256(refreshToken), expiresAt: refreshExpiresAt },
          },
        },
        select: { id: true },
      });
    const session = db
      ? await insert(db)
      : await this.run(subject.kind === 'user' ? 'tenant' : 'platform', insert);
    return { sessionId: session.id, refreshToken, refreshExpiresAt };
  }

  /**
   * Exchanges a refresh token for a new one. `audience` and `tenantId` must match the session, so a
   * Super Admin token never works on a tenant site and a tenant-A token never works on tenant B.
   * (RLS already hides other tenants' tokens; the comparison is a second check.)
   */
  async rotate(
    rawToken: string,
    audience: Audience,
    tenantId: string | null,
  ): Promise<RotateResult> {
    const record = await this.run(audience, (db) =>
      db.refreshToken.findUnique({
        where: { tokenHash: sha256(rawToken) },
        include: { session: true },
      }),
    );
    if (!record) return { ok: false, reason: 'UNKNOWN' };
    const { session } = record;
    const subject = subjectOf(session);
    const matches =
      audience === 'platform'
        ? subject.kind === 'platform_admin'
        : subject.kind === 'user' && subject.tenantId === tenantId;
    if (!matches) return { ok: false, reason: 'UNKNOWN' };
    if (session.revokedAt) return { ok: false, reason: 'REVOKED' };

    if (record.usedAt) {
      await this.revoke(subject, session.id, 'REFRESH_TOKEN_REUSE');
      return { ok: false, reason: 'REUSED', sessionId: session.id, subject };
    }
    const now = new Date();
    if (
      record.expiresAt <= now ||
      (session.absoluteExpiresAt && session.absoluteExpiresAt <= now)
    ) {
      return { ok: false, reason: 'EXPIRED' };
    }

    const refreshToken = generateToken();
    const refreshExpiresAt =
      session.absoluteExpiresAt ?? new Date(now.getTime() + REFRESH_TOKEN_TTL_SECONDS * 1000);

    const swap = async (tx: Db): Promise<boolean> => {
      // Only one caller can mark the token used; a parallel second use counts as reuse.
      const claimed = await tx.refreshToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: now },
      });
      if (claimed.count === 0) return false;
      const next = await tx.refreshToken.create({
        data: {
          sessionId: session.id,
          tokenHash: sha256(refreshToken),
          expiresAt: refreshExpiresAt,
        },
        select: { id: true },
      });
      await tx.refreshToken.update({ where: { id: record.id }, data: { replacedById: next.id } });
      await tx.authSession.update({ where: { id: session.id }, data: { lastSeenAt: now } });
      return true;
    };
    const rotated =
      audience === 'tenant'
        ? await this.tenantDb.transaction(swap)
        : await this.platformDb.$transaction(swap);
    if (!rotated) {
      await this.revoke(subject, session.id, 'REFRESH_TOKEN_REUSE');
      return { ok: false, reason: 'REUSED', sessionId: session.id, subject };
    }
    return { ok: true, subject, sessionId: session.id, refreshToken, refreshExpiresAt };
  }

  /** The session behind a refresh token, if it is still usable (used by logout when the access token expired). */
  async findByRefreshToken(
    audience: Audience,
    rawToken: string,
  ): Promise<{ sessionId: string; subject: SessionSubject } | null> {
    const record = await this.run(audience, (db) =>
      db.refreshToken.findUnique({
        where: { tokenHash: sha256(rawToken) },
        include: { session: true },
      }),
    );
    if (!record || record.session.revokedAt) return null;
    return { sessionId: record.session.id, subject: subjectOf(record.session) };
  }

  /** True if the session exists, is not revoked or expired, and its user/admin is still ACTIVE. */
  async isActive(sessionId: string, expected: SessionSubject): Promise<boolean> {
    const expectedKey = subjectKey(expected);
    const key = cacheKey(expected, sessionId);
    if ((await this.redis.get(key)) === expectedKey) return true;

    const now = new Date();
    let active: boolean;
    if (expected.kind === 'user') {
      const session = await this.tenantDb.transaction((tx) =>
        tx.authSession.findUnique({
          where: { id: sessionId },
          include: { user: { select: { status: true, deletedAt: true } } },
        }),
      );
      active =
        !!session &&
        !session.revokedAt &&
        !(session.absoluteExpiresAt && session.absoluteExpiresAt <= now) &&
        subjectKey(subjectOf(session)) === expectedKey &&
        session.user?.status === 'ACTIVE' &&
        session.user.deletedAt === null;
    } else {
      const session = await this.platformDb.authSession.findUnique({
        where: { id: sessionId },
        include: { platformAdmin: { select: { status: true } } },
      });
      active =
        !!session &&
        !session.revokedAt &&
        !(session.absoluteExpiresAt && session.absoluteExpiresAt <= now) &&
        subjectKey(subjectOf(session)) === expectedKey &&
        session.platformAdmin?.status === 'ACTIVE';
    }
    if (!active) return false;

    await this.redis.set(key, expectedKey, 'EX', ACTIVE_CACHE_SECONDS);
    return true;
  }

  /** Revokes one session of the given subject. Returns false if it was already revoked or is not theirs. */
  async revoke(subject: SessionSubject, sessionId: string, reason: RevokeReason): Promise<boolean> {
    const owner =
      subject.kind === 'user'
        ? { tenantId: subject.tenantId, userId: subject.userId }
        : { platformAdminId: subject.adminId };
    const result = await this.run(subject.kind === 'user' ? 'tenant' : 'platform', (db) =>
      db.authSession.updateMany({
        where: { id: sessionId, ...owner, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: reason },
      }),
    );
    await this.redis.del(cacheKey(subject, sessionId));
    return result.count > 0;
  }

  /** Revokes every active session of a subject (optionally keeping one). Returns how many. */
  async revokeAll(
    subject: SessionSubject,
    reason: RevokeReason,
    options: { exceptSessionId?: string } = {},
  ): Promise<number> {
    const where =
      subject.kind === 'user'
        ? { tenantId: subject.tenantId, userId: subject.userId }
        : { platformAdminId: subject.adminId };
    const ids = await this.run(subject.kind === 'user' ? 'tenant' : 'platform', async (db) => {
      const sessions = await db.authSession.findMany({
        where: {
          ...where,
          revokedAt: null,
          ...(options.exceptSessionId ? { id: { not: options.exceptSessionId } } : {}),
        },
        select: { id: true },
      });
      if (sessions.length === 0) return [];
      const found = sessions.map((s) => s.id);
      await db.authSession.updateMany({
        where: { id: { in: found }, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: reason },
      });
      return found;
    });
    if (ids.length === 0) return 0;
    await this.redis.del(...ids.map((id) => cacheKey(subject, id)));
    return ids.length;
  }

  /** Active sessions of a tenant user, newest first (for "where am I logged in"). */
  listForUser(tenantId: string, userId: string) {
    return this.tenantDb.transaction((tx) =>
      tx.authSession.findMany({
        where: {
          tenantId,
          userId,
          revokedAt: null,
          refreshTokens: { some: { usedAt: null, expiresAt: { gt: new Date() } } },
        },
        select: { id: true, ip: true, userAgent: true, createdAt: true, lastSeenAt: true },
        orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
      }),
    );
  }
}
