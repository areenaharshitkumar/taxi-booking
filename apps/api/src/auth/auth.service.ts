import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { ModuleKey, PermissionKey, SystemRoleKey } from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import { APP_CONFIG, type AppConfig, webUrlForHost } from '../config/env';
import { Prisma } from '../generated/prisma/client';
import type { AuthTokenPurpose } from '../generated/prisma/enums';
import { MailService } from '../mail/mail.service';
import { PlanAccessService } from '../plans/plan-access.service';
import type { Db } from '../prisma/prisma.service';
import type { ResolvedTenant } from '../tenancy/tenant-context';
import { TenantDb } from '../tenancy/tenant-db.service';
import { AccessTokenService } from './access-token.service';
import { authEmails } from './auth-emails';
import { generateToken, sha256 } from './crypto';
import { PasswordService } from './password/password.service';
import type { UserPrincipal } from './principal';
import { RolesService } from './roles.service';
import { type IssuedSession, SessionService } from './session.service';

/** 07 §4 / SRS FR-AUTH-09: 5 failures → 15 minutes locked. */
export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_MINUTES = 15;
export const RESET_TOKEN_MINUTES = 30;
export const INVITE_TOKEN_HOURS = 72;
export const VERIFY_TOKEN_HOURS = 24;

const INVALID_CREDENTIALS_MESSAGE =
  'Email or password is wrong, or the account is temporarily locked. Try again later or reset your password.';

export interface LoginResult extends IssuedSession {
  accessToken: string;
  userId: string;
}

export interface Profile {
  user: { id: string; name: string; email: string; mobile: string | null; emailVerified: boolean };
  tenant: { id: string; slug: string; name: string };
  roles: { key: string; name: string }[];
  permissions: PermissionKey[];
  /** Plan modules that are on for the company (the dashboard shows "Not in your plan" for the others). */
  modules: ModuleKey[];
}

function invalidCredentials(): AppError {
  return new AppError(HttpStatus.UNAUTHORIZED, 'INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
}

function invalidToken(): AppError {
  return new AppError(
    HttpStatus.BAD_REQUEST,
    'INVALID_TOKEN',
    'This link is invalid, was already used, or has expired. Please ask for a new one.',
  );
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * Login and account flows for tenant users (owner, staff, drivers, customers).
 * Every query runs through TenantDb (RLS: only the current request's tenant) and is also filtered by the
 * tenant id resolved on the server (defence in depth, ADR-0013).
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly db: TenantDb,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly tokens: AccessTokenService,
    private readonly roles: RolesService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly plans: PlanAccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ------------------------------------------------------------------ login

  async login(
    tenant: ResolvedTenant,
    email: string,
    password: string,
    client: ClientInfo,
  ): Promise<LoginResult> {
    const user = await this.db.transaction((tx) =>
      tx.user.findFirst({
        where: { tenantId: tenant.id, email, deletedAt: null },
        select: { id: true, passwordHash: true, status: true, lockedUntil: true },
      }),
    );
    const failed = (reason: string, userId: string | null = null) =>
      this.audit.record({
        action: 'auth.login.failed',
        tenantId: tenant.id,
        actorType: 'USER',
        actorId: userId,
        entityType: userId ? 'user' : null,
        entityId: userId,
        changes: { reason },
        client,
      });

    if (!user?.passwordHash) {
      await this.passwords.verifyDummy(password); // same timing as a real check
      await failed(user ? 'NO_PASSWORD_SET' : 'UNKNOWN_ACCOUNT', user?.id ?? null);
      throw invalidCredentials();
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      await failed('LOCKED', user.id);
      throw invalidCredentials();
    }
    if (!(await this.passwords.verify(user.passwordHash, password))) {
      await this.registerFailedPassword(tenant.id, user.id, client);
      throw invalidCredentials();
    }
    if (user.status !== 'ACTIVE') {
      await failed(`STATUS_${user.status}`, user.id);
      throw invalidCredentials();
    }

    const issued = await this.db.transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
      });
      const session = await this.sessions.create(
        { kind: 'user', tenantId: tenant.id, userId: user.id },
        client,
        tx,
      );
      await this.audit.record(
        {
          action: 'auth.login.succeeded',
          tenantId: tenant.id,
          actorType: 'USER',
          actorId: user.id,
          entityType: 'session',
          entityId: session.sessionId,
          client,
        },
        tx,
      );
      return session;
    });
    const accessToken = await this.tokens.sign('tenant', {
      sub: user.id,
      sid: issued.sessionId,
      tid: tenant.id,
    });
    return { ...issued, accessToken, userId: user.id };
  }

  /** Counts a wrong password; the 5th in a row locks the account for 15 minutes. */
  private async registerFailedPassword(
    tenantId: string,
    userId: string,
    client: ClientInfo,
  ): Promise<void> {
    const updated = await this.db.transaction((tx) =>
      tx.user.update({
        where: { id: userId },
        data: { failedLoginCount: { increment: 1 } },
        select: { failedLoginCount: true },
      }),
    );
    await this.audit.record({
      action: 'auth.login.failed',
      tenantId,
      actorType: 'USER',
      actorId: userId,
      entityType: 'user',
      entityId: userId,
      changes: { reason: 'WRONG_PASSWORD', failedCount: updated.failedLoginCount },
      client,
    });
    if (updated.failedLoginCount >= LOCKOUT_THRESHOLD) {
      const lockedUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60_000);
      await this.db.transaction((tx) =>
        tx.user.update({
          where: { id: userId },
          data: { lockedUntil, failedLoginCount: 0 },
        }),
      );
      await this.audit.record({
        action: 'auth.lockout',
        tenantId,
        actorType: 'SYSTEM',
        entityType: 'user',
        entityId: userId,
        changes: { lockedUntil: lockedUntil.toISOString(), minutes: LOCKOUT_MINUTES },
        client,
      });
    }
  }

  /** New access + refresh token for a valid refresh token (the old one stops working). */
  async refresh(
    tenant: ResolvedTenant,
    refreshToken: string,
    client: ClientInfo,
  ): Promise<LoginResult> {
    const result = await this.sessions.rotate(refreshToken, 'tenant', tenant.id);
    if (!result.ok) {
      if (result.reason === 'REUSED' && result.subject.kind === 'user') {
        await this.audit.record({
          action: 'auth.refresh.reuse_detected',
          tenantId: tenant.id,
          actorType: 'SYSTEM',
          entityType: 'session',
          entityId: result.sessionId,
          changes: { userId: result.subject.userId },
          client,
        });
      }
      throw AppError.unauthenticated('Your session has ended. Please log in again.');
    }
    if (result.subject.kind !== 'user') throw AppError.unauthenticated();
    const { userId } = result.subject;
    if (!(await this.sessions.isActive(result.sessionId, result.subject))) {
      throw AppError.unauthenticated('Your session has ended. Please log in again.');
    }
    const accessToken = await this.tokens.sign('tenant', {
      sub: userId,
      sid: result.sessionId,
      tid: tenant.id,
    });
    return {
      sessionId: result.sessionId,
      refreshToken: result.refreshToken,
      refreshExpiresAt: result.refreshExpiresAt,
      accessToken,
      userId,
    };
  }

  // ------------------------------------------------------------------ logout & sessions

  /** Ends the session behind the refresh token, if any. Always succeeds (logging out twice is fine). */
  async logout(
    tenant: ResolvedTenant,
    refreshToken: string | undefined,
    client: ClientInfo,
  ): Promise<void> {
    if (!refreshToken) return;
    const found = await this.sessions.findByRefreshToken('tenant', refreshToken);
    if (!found || found.subject.kind !== 'user' || found.subject.tenantId !== tenant.id) return;
    if (await this.sessions.revoke(found.subject, found.sessionId, 'LOGOUT')) {
      await this.audit.record({
        action: 'auth.logout',
        tenantId: tenant.id,
        actorType: 'USER',
        actorId: found.subject.userId,
        entityType: 'session',
        entityId: found.sessionId,
        client,
      });
    }
  }

  async logoutAll(principal: UserPrincipal, client: ClientInfo): Promise<number> {
    const count = await this.sessions.revokeAll(
      { kind: 'user', tenantId: principal.tenantId, userId: principal.userId },
      'LOGOUT_ALL',
    );
    await this.audit.record({
      action: 'auth.logout_all',
      tenantId: principal.tenantId,
      actorType: 'USER',
      actorId: principal.userId,
      entityType: 'user',
      entityId: principal.userId,
      changes: { sessionsEnded: count },
      client,
    });
    return count;
  }

  async listSessions(principal: UserPrincipal) {
    const sessions = await this.sessions.listForUser(principal.tenantId, principal.userId);
    return sessions.map((s) => ({ ...s, current: s.id === principal.sessionId }));
  }

  /** Ends one of the user's own sessions. Another user's session id gives 404 (no hint it exists). */
  async revokeOwnSession(
    principal: UserPrincipal,
    sessionId: string,
    client: ClientInfo,
  ): Promise<void> {
    const subject = {
      kind: 'user',
      tenantId: principal.tenantId,
      userId: principal.userId,
    } as const;
    const session = await this.db.transaction((tx) =>
      tx.authSession.findFirst({
        where: {
          id: sessionId,
          tenantId: subject.tenantId,
          userId: subject.userId,
          revokedAt: null,
        },
        select: { id: true },
      }),
    );
    if (!session) throw AppError.notFound();
    await this.sessions.revoke(subject, session.id, 'USER_REVOKED');
    await this.audit.record({
      action: 'auth.session.revoked',
      tenantId: principal.tenantId,
      actorType: 'USER',
      actorId: principal.userId,
      entityType: 'session',
      entityId: session.id,
      client,
    });
  }

  async profile(tenant: ResolvedTenant, userId: string): Promise<Profile> {
    const user = await this.db.transaction((tx) =>
      tx.user.findFirst({
        where: { id: userId, tenantId: tenant.id, deletedAt: null },
        select: { id: true, name: true, email: true, mobile: true, emailVerifiedAt: true },
      }),
    );
    if (!user) throw AppError.unauthenticated();
    const [roles, permissions, modules] = await Promise.all([
      this.roles.rolesOf(tenant.id, userId),
      this.roles.permissionsOf(tenant.id, userId),
      this.plans.enabledModules(),
    ]);
    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        mobile: user.mobile,
        emailVerified: user.emailVerifiedAt !== null,
      },
      tenant: { id: tenant.id, slug: tenant.slug, name: tenant.displayName },
      roles,
      permissions: [...permissions].sort(),
      modules: [...modules].sort(),
    };
  }

  // ------------------------------------------------------------------ registration & email verification

  /**
   * Customer self-registration (FR-AUTH-02). The answer is the same whether or not the email is
   * already registered, so the form cannot be used to find out who has an account.
   */
  async register(
    tenant: ResolvedTenant,
    input: { name: string; email: string; mobile?: string; password: string },
    client: ClientInfo,
  ): Promise<void> {
    this.passwords.assertAcceptable(input.password, { email: input.email });
    const existing = await this.findUserByEmail(tenant.id, input.email);
    if (existing) return this.notifyExistingAccount(tenant, existing, input.email, client);

    const passwordHash = await this.passwords.hash(input.password);
    let created: { userId: string; token: string };
    try {
      created = await this.db.transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            tenantId: tenant.id,
            email: input.email,
            name: input.name,
            mobile: input.mobile ?? null,
            passwordHash,
            status: 'ACTIVE',
          },
          select: { id: true },
        });
        await this.roles.assignRole(tx, tenant.id, user.id, 'customer');
        // The company sees every registered customer in its customer list (ADR-0015 §9).
        await tx.customer.create({
          data: {
            tenantId: tenant.id,
            userId: user.id,
            name: input.name,
            mobile: input.mobile ?? null,
            email: input.email,
          },
        });
        const token = await this.createToken(
          tx,
          tenant.id,
          user.id,
          'VERIFY_EMAIL',
          VERIFY_TOKEN_HOURS * 60,
        );
        await this.audit.record(
          {
            action: 'auth.register',
            tenantId: tenant.id,
            actorType: 'CUSTOMER',
            actorId: user.id,
            entityType: 'user',
            entityId: user.id,
            client,
          },
          tx,
        );
        return { userId: user.id, token };
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Registered at the same moment by a parallel request: behave as "already exists".
      const raced = await this.findUserByEmail(tenant.id, input.email);
      if (raced) return this.notifyExistingAccount(tenant, raced, input.email, client);
      throw error;
    }
    void this.mail.sendAndLogFailure(
      authEmails.verifyEmail({
        to: input.email,
        name: input.name,
        company: tenant.displayName,
        link: this.link(tenant, 'verify-email', created.token),
        hours: VERIFY_TOKEN_HOURS,
      }),
      client.requestId,
    );
  }

  private async notifyExistingAccount(
    tenant: ResolvedTenant,
    user: { id: string; name: string },
    email: string,
    client: ClientInfo,
  ): Promise<void> {
    await this.audit.record({
      action: 'auth.register',
      tenantId: tenant.id,
      actorType: 'CUSTOMER',
      entityType: 'user',
      entityId: user.id,
      changes: { result: 'EMAIL_ALREADY_REGISTERED' },
      client,
    });
    void this.mail.sendAndLogFailure(
      authEmails.accountAlreadyExists({
        to: email,
        name: user.name,
        company: tenant.displayName,
        resetLink: `${webUrlForHost(this.config, tenant.primaryHost)}/forgot-password`,
      }),
      client.requestId,
    );
  }

  async verifyEmail(tenant: ResolvedTenant, rawToken: string, client: ClientInfo): Promise<void> {
    await this.db.transaction(async (tx) => {
      const token = await this.consumeToken(tx, tenant.id, 'VERIFY_EMAIL', rawToken);
      await tx.user.update({ where: { id: token.userId }, data: { emailVerifiedAt: new Date() } });
      await this.audit.record(
        {
          action: 'auth.email_verified',
          tenantId: tenant.id,
          actorType: 'USER',
          actorId: token.userId,
          entityType: 'user',
          entityId: token.userId,
          client,
        },
        tx,
      );
    });
  }

  /** Sends a fresh verification link to an unverified account. Same answer in every case. */
  async resendVerification(
    tenant: ResolvedTenant,
    email: string,
    client: ClientInfo,
  ): Promise<void> {
    const user = await this.db.transaction((tx) =>
      tx.user.findFirst({
        where: {
          tenantId: tenant.id,
          email,
          deletedAt: null,
          status: 'ACTIVE',
          emailVerifiedAt: null,
        },
        select: { id: true, name: true },
      }),
    );
    if (!user) return;
    const token = await this.db.transaction((tx) =>
      this.createToken(tx, tenant.id, user.id, 'VERIFY_EMAIL', VERIFY_TOKEN_HOURS * 60),
    );
    void this.mail.sendAndLogFailure(
      authEmails.verifyEmail({
        to: email,
        name: user.name,
        company: tenant.displayName,
        link: this.link(tenant, 'verify-email', token),
        hours: VERIFY_TOKEN_HOURS,
      }),
      client.requestId,
    );
  }

  // ------------------------------------------------------------------ password reset

  /** FR-AUTH-05: always the same answer; a link is emailed only if an active account exists. */
  async forgotPassword(tenant: ResolvedTenant, email: string, client: ClientInfo): Promise<void> {
    const user = await this.db.transaction((tx) =>
      tx.user.findFirst({
        where: { tenantId: tenant.id, email, deletedAt: null, status: 'ACTIVE' },
        select: { id: true, name: true },
      }),
    );
    if (!user) return;
    const token = await this.db.transaction(async (tx) => {
      const raw = await this.createToken(
        tx,
        tenant.id,
        user.id,
        'RESET_PASSWORD',
        RESET_TOKEN_MINUTES,
      );
      await this.audit.record(
        {
          action: 'auth.password_reset.requested',
          tenantId: tenant.id,
          actorType: 'USER',
          actorId: user.id,
          entityType: 'user',
          entityId: user.id,
          client,
        },
        tx,
      );
      return raw;
    });
    void this.mail.sendAndLogFailure(
      authEmails.resetPassword({
        to: email,
        name: user.name,
        company: tenant.displayName,
        link: this.link(tenant, 'reset-password', token),
        minutes: RESET_TOKEN_MINUTES,
      }),
      client.requestId,
    );
  }

  /** Sets the new password, unlocks the account and logs the user out everywhere (07 §4). */
  async resetPassword(
    tenant: ResolvedTenant,
    rawToken: string,
    password: string,
    client: ClientInfo,
  ): Promise<void> {
    const pending = await this.findValidToken(tenant.id, 'RESET_PASSWORD', rawToken);
    const user = await this.db.transaction((tx) =>
      tx.user.findFirst({
        where: { id: pending.userId, tenantId: tenant.id, deletedAt: null, status: 'ACTIVE' },
        select: { id: true, email: true, name: true },
      }),
    );
    if (!user) throw invalidToken();
    // Check the password before using up the link, so a weak password does not burn it.
    this.passwords.assertAcceptable(password, { email: user.email });
    const passwordHash = await this.passwords.hash(password);

    await this.db.transaction(async (tx) => {
      await this.consumeToken(tx, tenant.id, 'RESET_PASSWORD', rawToken);
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, failedLoginCount: 0, lockedUntil: null },
      });
      await this.audit.record(
        {
          action: 'auth.password_reset.completed',
          tenantId: tenant.id,
          actorType: 'USER',
          actorId: user.id,
          entityType: 'user',
          entityId: user.id,
          client,
        },
        tx,
      );
    });
    await this.sessions.revokeAll(
      { kind: 'user', tenantId: tenant.id, userId: user.id },
      'PASSWORD_RESET',
    );
    void this.mail.sendAndLogFailure(
      authEmails.passwordChanged({ to: user.email, name: user.name, company: tenant.displayName }),
      client.requestId,
    );
  }

  // ------------------------------------------------------------------ invitations

  /**
   * Invites a staff member, driver or owner (FR-AUTH-04): used by staff management (Phase 6) and tenant
   * creation (Phase 5).
   *   - requireNew: refuse an email that already has an account here (staff screens); otherwise a pending
   *     invitation is sent again (Owner invitation from the Super Admin panel).
   *   - beforeCreate: runs first inside the same transaction (e.g. the staff-limit check under a lock).
   *   - afterCreate: runs inside the same transaction once the login exists (e.g. link it to a driver record).
   */
  async invite(
    tenant: ResolvedTenant,
    input: { email: string; name: string; roleKey: SystemRoleKey; mobile?: string | null },
    invitedBy: { actorType: 'USER' | 'PLATFORM_ADMIN'; actorId: string; supportSessionId?: string },
    client: ClientInfo,
    options: {
      requireNew?: boolean;
      beforeCreate?: (tx: Db) => Promise<void>;
      afterCreate?: (tx: Db, userId: string) => Promise<void>;
    } = {},
  ): Promise<{ userId: string; emailSent: boolean }> {
    const result = await this.db.transaction(async (tx) => {
      await options.beforeCreate?.(tx);
      const existing = await tx.user.findFirst({
        where: { tenantId: tenant.id, email: input.email, deletedAt: null },
        select: { id: true, status: true },
      });
      if (existing && (options.requireNew || existing.status !== 'INVITED')) {
        throw new AppError(
          HttpStatus.CONFLICT,
          'ALREADY_EXISTS',
          'A user with this email already exists.',
          { status: existing.status },
        );
      }
      const user =
        existing ??
        (await tx.user.create({
          data: {
            tenantId: tenant.id,
            email: input.email,
            name: input.name,
            mobile: input.mobile ?? null,
            status: 'INVITED',
          },
          select: { id: true, status: true },
        }));
      await this.roles.assignRole(tx, tenant.id, user.id, input.roleKey);
      await options.afterCreate?.(tx, user.id);
      const token = await this.createToken(
        tx,
        tenant.id,
        user.id,
        'INVITE',
        INVITE_TOKEN_HOURS * 60,
      );
      await this.audit.record(
        {
          action: 'auth.invite.created',
          tenantId: tenant.id,
          actorType: invitedBy.actorType,
          actorId: invitedBy.actorId,
          entityType: 'user',
          entityId: user.id,
          changes: {
            role: input.roleKey,
            ...(invitedBy.supportSessionId ? { supportSessionId: invitedBy.supportSessionId } : {}),
          },
          client,
        },
        tx,
      );
      return { userId: user.id, token };
    });
    // The invitation exists now; a mail problem is reported to the caller (it can be re-sent), not thrown.
    const emailSent = await this.mail.sendAndLogFailure(
      authEmails.invite({
        to: input.email,
        name: input.name,
        company: tenant.displayName,
        link: this.link(tenant, 'accept-invite', result.token),
        hours: INVITE_TOKEN_HOURS,
      }),
      client.requestId,
    );
    return { userId: result.userId, emailSent };
  }

  /**
   * Sends a pending invitation again with a new link (the old link stops working). Only for INVITED users;
   * the caller has already checked who may do this.
   */
  async resendInvite(
    tenant: ResolvedTenant,
    userId: string,
    invitedBy: { actorType: 'USER'; actorId: string },
    client: ClientInfo,
  ): Promise<{ emailSent: boolean }> {
    const sent = await this.db.transaction(async (tx) => {
      const user = await tx.user.findFirst({
        where: { id: userId, tenantId: tenant.id, deletedAt: null, status: 'INVITED' },
        select: { id: true, email: true, name: true },
      });
      if (!user) {
        throw new AppError(
          HttpStatus.CONFLICT,
          'CONFLICT',
          'This person has no pending invitation.',
        );
      }
      const token = await this.createToken(
        tx,
        tenant.id,
        user.id,
        'INVITE',
        INVITE_TOKEN_HOURS * 60,
      );
      await this.audit.record(
        {
          action: 'staff.invite_resent',
          tenantId: tenant.id,
          actorType: invitedBy.actorType,
          actorId: invitedBy.actorId,
          entityType: 'user',
          entityId: user.id,
          client,
        },
        tx,
      );
      return { user, token };
    });
    const emailSent = await this.mail.sendAndLogFailure(
      authEmails.invite({
        to: sent.user.email,
        name: sent.user.name,
        company: tenant.displayName,
        link: this.link(tenant, 'accept-invite', sent.token),
        hours: INVITE_TOKEN_HOURS,
      }),
      client.requestId,
    );
    return { emailSent };
  }

  /** The invited person chooses a password; the account becomes ACTIVE and the email counts as verified. */
  async acceptInvite(
    tenant: ResolvedTenant,
    rawToken: string,
    password: string,
    client: ClientInfo,
  ): Promise<void> {
    const pending = await this.findValidToken(tenant.id, 'INVITE', rawToken);
    const user = await this.db.transaction((tx) =>
      tx.user.findFirst({
        where: { id: pending.userId, tenantId: tenant.id, deletedAt: null, status: 'INVITED' },
        select: { id: true, email: true },
      }),
    );
    if (!user) throw invalidToken();
    this.passwords.assertAcceptable(password, { email: user.email });
    const passwordHash = await this.passwords.hash(password);
    await this.db.transaction(async (tx) => {
      await this.consumeToken(tx, tenant.id, 'INVITE', rawToken);
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, status: 'ACTIVE', emailVerifiedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'auth.invite.accepted',
          tenantId: tenant.id,
          actorType: 'USER',
          actorId: user.id,
          entityType: 'user',
          entityId: user.id,
          client,
        },
        tx,
      );
    });
  }

  // ------------------------------------------------------------------ single-use tokens

  /** Creates a single-use token (only its hash is stored); older unused tokens of the same kind stop working. */
  private async createToken(
    db: Db,
    tenantId: string,
    userId: string,
    purpose: AuthTokenPurpose,
    minutes: number,
  ): Promise<string> {
    const now = new Date();
    await db.authToken.updateMany({
      where: { tenantId, userId, purpose, usedAt: null },
      data: { usedAt: now },
    });
    const raw = generateToken();
    await db.authToken.create({
      data: {
        tenantId,
        userId,
        purpose,
        tokenHash: sha256(raw),
        expiresAt: new Date(now.getTime() + minutes * 60_000),
      },
    });
    return raw;
  }

  private async findValidToken(
    tenantId: string,
    purpose: AuthTokenPurpose,
    raw: string,
  ): Promise<{ id: string; userId: string }> {
    const token = await this.db.transaction((tx) =>
      tx.authToken.findUnique({
        where: { tokenHash: sha256(raw) },
        select: {
          id: true,
          tenantId: true,
          userId: true,
          purpose: true,
          usedAt: true,
          expiresAt: true,
        },
      }),
    );
    if (
      !token ||
      token.tenantId !== tenantId ||
      token.purpose !== purpose ||
      token.usedAt ||
      token.expiresAt <= new Date() ||
      !token.userId
    ) {
      throw invalidToken();
    }
    return { id: token.id, userId: token.userId };
  }

  /** Marks the token used. Only one request can win, even if the link is clicked twice at once. */
  private async consumeToken(
    db: Db,
    tenantId: string,
    purpose: AuthTokenPurpose,
    raw: string,
  ): Promise<{ userId: string }> {
    const now = new Date();
    const token = await db.authToken.findUnique({
      where: { tokenHash: sha256(raw) },
      select: { id: true, userId: true },
    });
    const claimed = token
      ? await db.authToken.updateMany({
          where: { id: token.id, tenantId, purpose, usedAt: null, expiresAt: { gt: now } },
          data: { usedAt: now },
        })
      : { count: 0 };
    if (!token?.userId || claimed.count !== 1) throw invalidToken();
    return { userId: token.userId };
  }

  private findUserByEmail(tenantId: string, email: string) {
    return this.db.transaction((tx) =>
      tx.user.findFirst({
        where: { tenantId, email, deletedAt: null },
        select: { id: true, name: true },
      }),
    );
  }

  /** Website link with the token in the URL fragment (#), which browsers never send to servers or logs. */
  private link(tenant: ResolvedTenant, page: string, token: string): string {
    return `${webUrlForHost(this.config, tenant.primaryHost)}/${page}#token=${token}`;
  }
}
