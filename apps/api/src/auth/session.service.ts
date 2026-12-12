import { Injectable } from '@nestjs/common';
import type { ClientInfo } from '../common/request-context';
import { type Db, PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.module';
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
  | 'BREAK_GLASS';

/** How long "this session is still active" is cached. Revocation deletes the cache entry at once. */
const ACTIVE_CACHE_SECONDS = 300;
const cacheKey = (sessionId: string): string => `p:sess:${sessionId}`;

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
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async create(
    subject: SessionSubject,
    client: ClientInfo,
    db: Db = this.prisma,
  ): Promise<IssuedSession> {
    const now = Date.now();
    const absoluteExpiresAt =
      subject.kind === 'platform_admin' ? new Date(now + ADMIN_SESSION_TTL_SECONDS * 1000) : null;
    const refreshExpiresAt = absoluteExpiresAt ?? new Date(now + REFRESH_TOKEN_TTL_SECONDS * 1000);
    const refreshToken = generateToken();

    const session = await db.authSession.create({
      data: {
        ...(subject.kind === 'user'
          ? { tenantId: subject.tenantId, userId: subject.userId }
          : { platformAdminId: subject.adminId }),
        ip: client.ip,
        userAgent: client.userAgent,
        absoluteExpiresAt,
        refreshTokens: { create: { tokenHash: sha256(refreshToken), expiresAt: refreshExpiresAt } },
      },
      select: { id: true },
    });
    return { sessionId: session.id, refreshToken, refreshExpiresAt };
  }

  /**
   * Exchanges a refresh token for a new one. `audience` and `tenantId` must match the session, so a
   * Super Admin token never works on a tenant site and a tenant-A token never works on tenant B.
   */
  async rotate(
    rawToken: string,
    audience: Audience,
    tenantId: string | null,
  ): Promise<RotateResult> {
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rawToken) },
      include: { session: true },
    });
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
      await this.revoke(session.id, 'REFRESH_TOKEN_REUSE');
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

    const rotated = await this.prisma.$transaction(async (tx) => {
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
    });
    if (!rotated) {
      await this.revoke(session.id, 'REFRESH_TOKEN_REUSE');
      return { ok: false, reason: 'REUSED', sessionId: session.id, subject };
    }
    return { ok: true, subject, sessionId: session.id, refreshToken, refreshExpiresAt };
  }

  /** The session behind a refresh token, if it is still usable (used by logout when the access token expired). */
  async findByRefreshToken(
    rawToken: string,
  ): Promise<{ sessionId: string; subject: SessionSubject } | null> {
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rawToken) },
      include: { session: true },
    });
    if (!record || record.session.revokedAt) return null;
    return { sessionId: record.session.id, subject: subjectOf(record.session) };
  }

  /** True if the session exists, is not revoked or expired, and its user/admin is still ACTIVE. */
  async isActive(sessionId: string, expected: SessionSubject): Promise<boolean> {
    const expectedKey = subjectKey(expected);
    if ((await this.redis.get(cacheKey(sessionId))) === expectedKey) return true;

    const session = await this.prisma.authSession.findUnique({
      where: { id: sessionId },
      include: {
        user: { select: { status: true, deletedAt: true } },
        platformAdmin: { select: { status: true } },
      },
    });
    if (!session || session.revokedAt) return false;
    if (session.absoluteExpiresAt && session.absoluteExpiresAt <= new Date()) return false;
    if (subjectKey(subjectOf(session)) !== expectedKey) return false;
    const subjectActive = session.platformAdminId
      ? session.platformAdmin?.status === 'ACTIVE'
      : session.user?.status === 'ACTIVE' && session.user.deletedAt === null;
    if (!subjectActive) return false;

    await this.redis.set(cacheKey(sessionId), expectedKey, 'EX', ACTIVE_CACHE_SECONDS);
    return true;
  }

  async revoke(sessionId: string, reason: RevokeReason): Promise<boolean> {
    const result = await this.prisma.authSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: reason },
    });
    await this.redis.del(cacheKey(sessionId));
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
    const sessions = await this.prisma.authSession.findMany({
      where: {
        ...where,
        revokedAt: null,
        ...(options.exceptSessionId ? { id: { not: options.exceptSessionId } } : {}),
      },
      select: { id: true },
    });
    if (sessions.length === 0) return 0;
    const ids = sessions.map((s) => s.id);
    await this.prisma.authSession.updateMany({
      where: { id: { in: ids }, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: reason },
    });
    await this.redis.del(...ids.map(cacheKey));
    return ids.length;
  }

  /** Active sessions of a tenant user, newest first (for "where am I logged in"). */
  listForUser(tenantId: string, userId: string) {
    return this.prisma.authSession.findMany({
      where: {
        tenantId,
        userId,
        revokedAt: null,
        refreshTokens: { some: { usedAt: null, expiresAt: { gt: new Date() } } },
      },
      select: { id: true, ip: true, userAgent: true, createdAt: true, lastSeenAt: true },
      orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
    });
  }
}
