import { randomUUID } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import QRCode from 'qrcode';
import { AuditService } from '../../audit/audit.service';
import { AppError } from '../../common/app-error';
import type { ClientInfo } from '../../common/request-context';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import { MailService } from '../../mail/mail.service';
import { PlatformDb } from '../../prisma/platform-db.service';
import { RedisService } from '../../redis/redis.module';
import { AccessTokenService } from '../access-token.service';
import { authEmails } from '../auth-emails';
import { LOCKOUT_MINUTES, LOCKOUT_THRESHOLD } from '../auth.service';
import { PasswordService } from '../password/password.service';
import { type IssuedSession, SessionService } from '../session.service';
import {
  decryptSecret,
  encryptSecret,
  generateRecoveryCode,
  generateTotpSecret,
  normalizeRecoveryCode,
  otpauthUrl,
  verifyTotp,
} from './totp';

export const RECOVERY_CODE_COUNT = 10;
const CHALLENGE_TTL_SECONDS = 5 * 60;
const CHALLENGE_MAX_ATTEMPTS = 5;
const challengeKey = (id: string): string => `p:pchal:${id}`;

/** State between "password correct" and "2-step code correct". Kept in Redis for 5 minutes only. */
interface Challenge {
  adminId: string;
  next: 'TOTP_SETUP' | 'TOTP_VERIFY';
  attempts: number;
  /** Secret shown during first-time setup, saved to the database only after a correct code. */
  pendingSecret?: string;
}

export interface AdminLoginResult extends IssuedSession {
  accessToken: string;
  adminId: string;
}

function invalidCredentials(): AppError {
  return new AppError(
    HttpStatus.UNAUTHORIZED,
    'INVALID_CREDENTIALS',
    'Email or password is wrong, or the account is temporarily locked.',
  );
}

function challengeExpired(): AppError {
  return new AppError(
    HttpStatus.UNAUTHORIZED,
    'UNAUTHENTICATED',
    'This login attempt has expired. Please enter your email and password again.',
  );
}

/**
 * Super Admin login (FR-AUTH-14, ADR-0006): password, then a mandatory 6-digit authenticator code.
 * No session exists until both steps succeed. TOTP is set up on the first login.
 * Uses only the platform database role (ADR-0013): it can never read tenant users or data.
 */
@Injectable()
export class PlatformAuthService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly redis: RedisService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly tokens: AccessTokenService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ------------------------------------------------------------------ step 1: password

  async login(
    email: string,
    password: string,
    client: ClientInfo,
  ): Promise<{ challengeId: string; next: Challenge['next'] }> {
    const admin = await this.platformDb.platformAdmin.findUnique({
      where: { email },
      select: {
        id: true,
        passwordHash: true,
        status: true,
        lockedUntil: true,
        totpEnabledAt: true,
      },
    });
    const failed = (reason: string) =>
      this.audit.record({
        action: 'platform.auth.login.failed',
        actorType: 'PLATFORM_ADMIN',
        actorId: admin?.id ?? null,
        entityType: admin ? 'platform_admin' : null,
        entityId: admin?.id ?? null,
        changes: { reason },
        client,
      });

    if (!admin) {
      await this.passwords.verifyDummy(password);
      await failed('UNKNOWN_ACCOUNT');
      throw invalidCredentials();
    }
    if (admin.lockedUntil && admin.lockedUntil > new Date()) {
      await failed('LOCKED');
      throw invalidCredentials();
    }
    if (!(await this.passwords.verify(admin.passwordHash, password))) {
      await this.registerFailure(admin.id, 'WRONG_PASSWORD', client);
      throw invalidCredentials();
    }
    if (admin.status !== 'ACTIVE') {
      await failed(`STATUS_${admin.status}`);
      throw invalidCredentials();
    }

    const challengeId = randomUUID();
    const next = admin.totpEnabledAt ? 'TOTP_VERIFY' : 'TOTP_SETUP';
    await this.saveChallenge(challengeId, { adminId: admin.id, next, attempts: 0 }, true);
    await this.audit.record({
      action: 'platform.auth.login.password_ok',
      actorType: 'PLATFORM_ADMIN',
      actorId: admin.id,
      entityType: 'platform_admin',
      entityId: admin.id,
      changes: { next },
      client,
    });
    return { challengeId, next };
  }

  // ------------------------------------------------------------------ step 2a: first-time setup

  /** Creates a new authenticator secret for the first login and returns it as text and QR code. */
  async startTotpSetup(challengeId: string) {
    const challenge = await this.loadChallenge(challengeId);
    if (challenge.next !== 'TOTP_SETUP') throw challengeExpired();
    const admin = await this.platformDb.platformAdmin.findUniqueOrThrow({
      where: { id: challenge.adminId },
      select: { email: true },
    });
    const secret = generateTotpSecret();
    await this.saveChallenge(challengeId, { ...challenge, pendingSecret: secret });
    const url = otpauthUrl(secret, admin.email, this.config.APP_NAME);
    return { secret, otpauthUrl: url, qrCodeDataUrl: await QRCode.toDataURL(url) };
  }

  /** Confirms the setup with a code from the app; enables 2-step login and returns the recovery codes once. */
  async confirmTotpSetup(
    challengeId: string,
    code: string,
    client: ClientInfo,
  ): Promise<AdminLoginResult & { recoveryCodes: string[] }> {
    const challenge = await this.loadChallenge(challengeId);
    if (challenge.next !== 'TOTP_SETUP' || !challenge.pendingSecret) throw challengeExpired();
    const step = verifyTotp(challenge.pendingSecret, code, Date.now());
    if (step === null) return this.failCode(challengeId, challenge, client);

    const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
    const hashes = await Promise.all(
      recoveryCodes.map((c) => this.passwords.hash(normalizeRecoveryCode(c))),
    );
    const encrypted = encryptSecret(challenge.pendingSecret, this.config.TOTP_ENCRYPTION_KEY);

    const issued = await this.platformDb.$transaction(async (tx) => {
      // Only if 2-step is still off: a parallel setup cannot overwrite a secret that is already active.
      const enabled = await tx.platformAdmin.updateMany({
        where: { id: challenge.adminId, totpEnabledAt: null },
        data: {
          totpSecretEncrypted: encrypted,
          totpEnabledAt: new Date(),
          totpLastUsedStep: step,
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: new Date(),
        },
      });
      if (enabled.count !== 1) throw challengeExpired();
      const batchId = randomUUID();
      await tx.platformAdminRecoveryCode.deleteMany({
        where: { platformAdminId: challenge.adminId },
      });
      await tx.platformAdminRecoveryCode.createMany({
        data: hashes.map((codeHash) => ({ platformAdminId: challenge.adminId, codeHash, batchId })),
      });
      const session = await this.sessions.create(
        { kind: 'platform_admin', adminId: challenge.adminId },
        client,
        tx,
      );
      await this.audit.record(
        {
          action: 'platform.totp.enabled',
          actorType: 'PLATFORM_ADMIN',
          actorId: challenge.adminId,
          entityType: 'platform_admin',
          entityId: challenge.adminId,
          client,
        },
        tx,
      );
      await this.audit.record(
        {
          action: 'platform.auth.login.succeeded',
          actorType: 'PLATFORM_ADMIN',
          actorId: challenge.adminId,
          entityType: 'session',
          entityId: session.sessionId,
          changes: { method: 'TOTP_SETUP' },
          client,
        },
        tx,
      );
      return session;
    });
    await this.redis.del(challengeKey(challengeId));
    return { ...(await this.withAccessToken(challenge.adminId, issued)), recoveryCodes };
  }

  // ------------------------------------------------------------------ step 2b: normal login

  async verifySecondStep(
    challengeId: string,
    proof: { code?: string; recoveryCode?: string },
    client: ClientInfo,
  ): Promise<AdminLoginResult & { recoveryCodesLeft?: number }> {
    const challenge = await this.loadChallenge(challengeId);
    if (challenge.next !== 'TOTP_VERIFY') throw challengeExpired();

    let method: 'TOTP' | 'RECOVERY_CODE';
    let recoveryCodesLeft: number | undefined;
    if (proof.code) {
      method = 'TOTP';
      if (!(await this.acceptTotpCode(challenge.adminId, proof.code))) {
        return this.failCode(challengeId, challenge, client);
      }
    } else if (proof.recoveryCode) {
      method = 'RECOVERY_CODE';
      const left = await this.useRecoveryCode(challenge.adminId, proof.recoveryCode, client);
      if (left === null) return this.failCode(challengeId, challenge, client);
      recoveryCodesLeft = left;
    } else {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Enter the 6-digit code or a recovery code.',
      );
    }

    const issued = await this.platformDb.$transaction(async (tx) => {
      await tx.platformAdmin.update({
        where: { id: challenge.adminId },
        data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
      });
      const session = await this.sessions.create(
        { kind: 'platform_admin', adminId: challenge.adminId },
        client,
        tx,
      );
      await this.audit.record(
        {
          action: 'platform.auth.login.succeeded',
          actorType: 'PLATFORM_ADMIN',
          actorId: challenge.adminId,
          entityType: 'session',
          entityId: session.sessionId,
          changes: { method },
          client,
        },
        tx,
      );
      return session;
    });
    await this.redis.del(challengeKey(challengeId));
    return { ...(await this.withAccessToken(challenge.adminId, issued)), recoveryCodesLeft };
  }

  // ------------------------------------------------------------------ session

  async refresh(refreshToken: string, client: ClientInfo): Promise<AdminLoginResult> {
    const result = await this.sessions.rotate(refreshToken, 'platform', null);
    if (!result.ok) {
      if (result.reason === 'REUSED' && result.subject.kind === 'platform_admin') {
        await this.audit.record({
          action: 'platform.auth.refresh.reuse_detected',
          actorType: 'SYSTEM',
          entityType: 'session',
          entityId: result.sessionId,
          changes: { adminId: result.subject.adminId },
          client,
        });
      }
      throw AppError.unauthenticated('Your session has ended. Please log in again.');
    }
    if (
      result.subject.kind !== 'platform_admin' ||
      !(await this.sessions.isActive(result.sessionId, result.subject))
    ) {
      throw AppError.unauthenticated('Your session has ended. Please log in again.');
    }
    return this.withAccessToken(result.subject.adminId, result);
  }

  async logout(refreshToken: string | undefined, client: ClientInfo): Promise<void> {
    if (!refreshToken) return;
    const found = await this.sessions.findByRefreshToken('platform', refreshToken);
    if (!found || found.subject.kind !== 'platform_admin') return;
    if (await this.sessions.revoke(found.subject, found.sessionId, 'LOGOUT')) {
      await this.audit.record({
        action: 'platform.auth.logout',
        actorType: 'PLATFORM_ADMIN',
        actorId: found.subject.adminId,
        entityType: 'session',
        entityId: found.sessionId,
        client,
      });
    }
  }

  async profile(adminId: string) {
    const admin = await this.platformDb.platformAdmin.findUniqueOrThrow({
      where: { id: adminId },
      select: {
        id: true,
        name: true,
        email: true,
        totpEnabledAt: true,
        _count: { select: { recoveryCodes: { where: { usedAt: null } } } },
      },
    });
    return {
      id: admin.id,
      name: admin.name,
      email: admin.email,
      twoStepEnabled: admin.totpEnabledAt !== null,
      recoveryCodesLeft: admin._count.recoveryCodes,
    };
  }

  // ------------------------------------------------------------------ managing 2-step (logged in)

  /** New set of recovery codes (old ones stop working). Needs password + a current code. */
  async regenerateRecoveryCodes(
    adminId: string,
    password: string,
    code: string,
    client: ClientInfo,
  ): Promise<string[]> {
    await this.assertPasswordAndCode(adminId, password, code);
    const recoveryCodes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
    const hashes = await Promise.all(
      recoveryCodes.map((c) => this.passwords.hash(normalizeRecoveryCode(c))),
    );
    await this.platformDb.$transaction(async (tx) => {
      const batchId = randomUUID();
      await tx.platformAdminRecoveryCode.deleteMany({ where: { platformAdminId: adminId } });
      await tx.platformAdminRecoveryCode.createMany({
        data: hashes.map((codeHash) => ({ platformAdminId: adminId, codeHash, batchId })),
      });
      await this.audit.record(
        {
          action: 'platform.recovery_codes.regenerated',
          actorType: 'PLATFORM_ADMIN',
          actorId: adminId,
          entityType: 'platform_admin',
          entityId: adminId,
          client,
        },
        tx,
      );
    });
    return recoveryCodes;
  }

  /** Turns 2-step off for moving to a new phone. Ends all sessions; the next login sets it up again. */
  async resetTotp(
    adminId: string,
    password: string,
    code: string,
    client: ClientInfo,
  ): Promise<void> {
    await this.assertPasswordAndCode(adminId, password, code);
    await this.clearTotp(adminId);
    await this.sessions.revokeAll({ kind: 'platform_admin', adminId }, 'TOTP_RESET');
    await this.audit.record({
      action: 'platform.totp.reset',
      actorType: 'PLATFORM_ADMIN',
      actorId: adminId,
      entityType: 'platform_admin',
      entityId: adminId,
      client,
    });
  }

  /**
   * FR-AUTH-14b break-glass: only from the server command line (scripts, never a web endpoint).
   * Resets the admin's 2-step login, ends their sessions, audit-logs it and emails every Super Admin.
   */
  async breakGlassReset(email: string): Promise<{ adminId: string; notified: number }> {
    const admin = await this.platformDb.platformAdmin.findUnique({
      where: { email },
      select: { id: true },
    });
    if (!admin) throw AppError.notFound(`No Super Admin with the email ${email}.`);
    await this.clearTotp(admin.id);
    await this.sessions.revokeAll({ kind: 'platform_admin', adminId: admin.id }, 'BREAK_GLASS');
    await this.audit.record({
      action: 'platform.totp.break_glass_reset',
      actorType: 'SYSTEM',
      entityType: 'platform_admin',
      entityId: admin.id,
      changes: { via: 'server command' },
    });
    const admins = await this.platformDb.platformAdmin.findMany({
      where: { status: 'ACTIVE' },
      select: { email: true, name: true },
    });
    for (const recipient of admins) {
      await this.mail.send(
        authEmails.adminBreakGlass({
          to: recipient.email,
          name: recipient.name,
          targetEmail: email,
          platform: this.config.APP_NAME,
        }),
      );
    }
    return { adminId: admin.id, notified: admins.length };
  }

  // ------------------------------------------------------------------ helpers

  private async withAccessToken(adminId: string, issued: IssuedSession): Promise<AdminLoginResult> {
    const accessToken = await this.tokens.sign('platform', { sub: adminId, sid: issued.sessionId });
    return {
      sessionId: issued.sessionId,
      refreshToken: issued.refreshToken,
      refreshExpiresAt: issued.refreshExpiresAt,
      accessToken,
      adminId,
    };
  }

  private async clearTotp(adminId: string): Promise<void> {
    await this.platformDb.$transaction([
      this.platformDb.platformAdmin.update({
        where: { id: adminId },
        data: { totpSecretEncrypted: null, totpEnabledAt: null, totpLastUsedStep: null },
      }),
      this.platformDb.platformAdminRecoveryCode.deleteMany({ where: { platformAdminId: adminId } }),
    ]);
  }

  /**
   * Checks a 6-digit code against the stored secret and records its time step, so the same code can
   * never be used twice (not even by a parallel request).
   */
  private async acceptTotpCode(adminId: string, code: string): Promise<boolean> {
    const admin = await this.platformDb.platformAdmin.findUnique({
      where: { id: adminId },
      select: { totpSecretEncrypted: true, totpLastUsedStep: true },
    });
    if (!admin?.totpSecretEncrypted) return false;
    const secret = decryptSecret(admin.totpSecretEncrypted, this.config.TOTP_ENCRYPTION_KEY);
    const step = verifyTotp(secret, code, Date.now());
    if (step === null) return false;
    const updated = await this.platformDb.platformAdmin.updateMany({
      where: {
        id: adminId,
        OR: [{ totpLastUsedStep: null }, { totpLastUsedStep: { lt: step } }],
      },
      data: { totpLastUsedStep: step },
    });
    return updated.count === 1;
  }

  /** Returns how many codes are left after using one, or null if the code is wrong or already used. */
  private async useRecoveryCode(
    adminId: string,
    input: string,
    client: ClientInfo,
  ): Promise<number | null> {
    const normalized = normalizeRecoveryCode(input);
    if (!/^[a-z0-9]{10}$/.test(normalized)) return null;
    const codes = await this.platformDb.platformAdminRecoveryCode.findMany({
      where: { platformAdminId: adminId, usedAt: null },
      select: { id: true, codeHash: true },
    });
    let matchId: string | null = null;
    for (const candidate of codes) {
      if (await this.passwords.verify(candidate.codeHash, normalized)) {
        matchId = candidate.id;
        break;
      }
    }
    if (!matchId) return null;
    const claimed = await this.platformDb.platformAdminRecoveryCode.updateMany({
      where: { id: matchId, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) return null;
    const remaining = codes.length - 1;
    await this.audit.record({
      action: 'platform.recovery_code.used',
      actorType: 'PLATFORM_ADMIN',
      actorId: adminId,
      entityType: 'platform_admin',
      entityId: adminId,
      changes: { remaining },
      client,
    });
    const admin = await this.platformDb.platformAdmin.findUniqueOrThrow({
      where: { id: adminId },
      select: { email: true, name: true },
    });
    void this.mail.sendAndLogFailure(
      authEmails.adminRecoveryCodeUsed({
        to: admin.email,
        name: admin.name,
        remaining,
        platform: this.config.APP_NAME,
      }),
      client.requestId,
    );
    return remaining;
  }

  private async assertPasswordAndCode(
    adminId: string,
    password: string,
    code: string,
  ): Promise<void> {
    const admin = await this.platformDb.platformAdmin.findUniqueOrThrow({
      where: { id: adminId },
      select: { passwordHash: true },
    });
    const passwordOk = await this.passwords.verify(admin.passwordHash, password);
    const codeOk = passwordOk && (await this.acceptTotpCode(adminId, code));
    if (!passwordOk || !codeOk) {
      throw new AppError(
        HttpStatus.UNAUTHORIZED,
        'TOTP_INVALID',
        'The password or the 6-digit code is wrong.',
      );
    }
  }

  private async registerFailure(
    adminId: string,
    reason: string,
    client: ClientInfo,
  ): Promise<void> {
    const updated = await this.platformDb.platformAdmin.update({
      where: { id: adminId },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    await this.audit.record({
      action:
        reason === 'WRONG_PASSWORD' ? 'platform.auth.login.failed' : 'platform.auth.totp_failed',
      actorType: 'PLATFORM_ADMIN',
      actorId: adminId,
      entityType: 'platform_admin',
      entityId: adminId,
      changes: { reason, failedCount: updated.failedLoginCount },
      client,
    });
    if (updated.failedLoginCount >= LOCKOUT_THRESHOLD) {
      const lockedUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60_000);
      await this.platformDb.platformAdmin.update({
        where: { id: adminId },
        data: { lockedUntil, failedLoginCount: 0 },
      });
      await this.audit.record({
        action: 'platform.auth.lockout',
        actorType: 'SYSTEM',
        entityType: 'platform_admin',
        entityId: adminId,
        changes: { lockedUntil: lockedUntil.toISOString(), minutes: LOCKOUT_MINUTES },
        client,
      });
    }
  }

  /** A wrong code: counts towards the account lockout and ends the challenge after 5 tries. */
  private async failCode(
    challengeId: string,
    challenge: Challenge,
    client: ClientInfo,
  ): Promise<never> {
    await this.registerFailure(challenge.adminId, 'WRONG_2STEP_CODE', client);
    const attempts = challenge.attempts + 1;
    if (attempts >= CHALLENGE_MAX_ATTEMPTS) {
      await this.redis.del(challengeKey(challengeId));
    } else {
      await this.saveChallenge(challengeId, { ...challenge, attempts });
    }
    throw new AppError(
      HttpStatus.UNAUTHORIZED,
      'TOTP_INVALID',
      'The code is wrong or was already used. Try again.',
      {
        attemptsLeft: Math.max(0, CHALLENGE_MAX_ATTEMPTS - attempts),
      },
    );
  }

  private async saveChallenge(id: string, challenge: Challenge, isNew = false): Promise<void> {
    const value = JSON.stringify(challenge);
    if (isNew) await this.redis.set(challengeKey(id), value, 'EX', CHALLENGE_TTL_SECONDS);
    else await this.redis.set(challengeKey(id), value, 'KEEPTTL');
  }

  private async loadChallenge(id: string): Promise<Challenge> {
    const raw = await this.redis.get(challengeKey(id));
    if (!raw) throw challengeExpired();
    return JSON.parse(raw) as Challenge;
  }
}
