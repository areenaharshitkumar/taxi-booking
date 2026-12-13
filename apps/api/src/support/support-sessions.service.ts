import { HttpStatus, Injectable } from '@nestjs/common';
import { SUPPORT_SESSION_MINUTES, type SupportSessionView } from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import type { ClientInfo } from '../common/request-context';
import { PlatformDb } from '../prisma/platform-db.service';
import { runAsTenant, type ResolvedTenant } from '../tenancy/tenant-context';
import { supportSessionSelect, toSupportSessionView } from './support-view';

/**
 * "Act as support" (FR-SA-11, 07 §11, ADR-0014 §4). A Super Admin may change a company's data only while
 * one of their own support sessions for that company is open: written reason, 60 minutes, can be ended early.
 * Start and end are logged in the platform log AND in the company's own log.
 */
@Injectable()
export class SupportSessionsService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, admin: AdminPrincipal): Promise<SupportSessionView[]> {
    const rows = await this.platformDb.supportSession.findMany({
      where: { tenantId },
      select: { ...supportSessionSelect, platformAdminId: true },
      orderBy: { startedAt: 'desc' },
      take: 100,
    });
    return rows.map(({ platformAdminId, ...row }) => ({
      ...toSupportSessionView(row),
      mine: platformAdminId === admin.adminId,
    }));
  }

  async start(
    admin: AdminPrincipal,
    tenant: ResolvedTenant,
    reason: string,
    client: ClientInfo,
  ): Promise<SupportSessionView> {
    const now = new Date();
    const created = await this.platformDb.$transaction(async (tx) => {
      // A session that simply ran out is closed at its expiry time, so a new one can be opened.
      await tx.supportSession.updateMany({
        where: {
          tenantId: tenant.id,
          platformAdminId: admin.adminId,
          endedAt: null,
          expiresAt: { lte: now },
        },
        data: { endedAt: now },
      });
      const open = await tx.supportSession.findFirst({
        where: { tenantId: tenant.id, platformAdminId: admin.adminId, endedAt: null },
        select: { id: true },
      });
      if (open) {
        throw new AppError(
          HttpStatus.CONFLICT,
          'CONFLICT',
          'You already have an open support session for this company.',
          { supportSessionId: open.id },
        );
      }
      const profile = await tx.platformAdmin.findUniqueOrThrow({
        where: { id: admin.adminId },
        select: { name: true },
      });
      const session = await tx.supportSession.create({
        data: {
          tenantId: tenant.id,
          platformAdminId: admin.adminId,
          adminName: profile.name,
          reason,
          startedAt: now,
          expiresAt: new Date(now.getTime() + SUPPORT_SESSION_MINUTES * 60_000),
        },
        select: supportSessionSelect,
      });
      await this.audit.record(
        {
          action: 'platform.support.started',
          actorType: 'PLATFORM_ADMIN',
          actorId: admin.adminId,
          entityType: 'tenant',
          entityId: tenant.id,
          changes: { supportSessionId: session.id, reason },
          client,
        },
        tx,
      );
      return session;
    });
    await this.logForTenant(tenant, 'support.session.started', admin, created.id, client, {
      reason,
      expiresAt: created.expiresAt.toISOString(),
    });
    return toSupportSessionView(created, now);
  }

  async end(
    admin: AdminPrincipal,
    tenant: ResolvedTenant,
    sessionId: string,
    client: ClientInfo,
  ): Promise<SupportSessionView> {
    const now = new Date();
    const session = await this.platformDb.supportSession.findFirst({
      where: { id: sessionId, tenantId: tenant.id, platformAdminId: admin.adminId },
      select: supportSessionSelect,
    });
    if (!session) throw AppError.notFound();
    if (session.endedAt) return toSupportSessionView(session, now);
    const ended = await this.platformDb.supportSession.update({
      where: { id: session.id },
      data: { endedAt: session.expiresAt < now ? session.expiresAt : now },
      select: supportSessionSelect,
    });
    await this.audit.record({
      action: 'platform.support.ended',
      actorType: 'PLATFORM_ADMIN',
      actorId: admin.adminId,
      entityType: 'tenant',
      entityId: tenant.id,
      changes: { supportSessionId: session.id },
      client,
    });
    await this.logForTenant(tenant, 'support.session.ended', admin, session.id, client, {});
    return toSupportSessionView(ended, now);
  }

  /** The admin's open, unexpired session for this company, or 403 SUPPORT_SESSION_REQUIRED. */
  async requireActive(admin: AdminPrincipal, tenantId: string): Promise<{ id: string }> {
    const session = await this.platformDb.supportSession.findFirst({
      where: {
        tenantId,
        platformAdminId: admin.adminId,
        endedAt: null,
        expiresAt: { gt: new Date() },
      },
      select: { id: true },
    });
    if (!session) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        'SUPPORT_SESSION_REQUIRED',
        'Start a support session with a reason before changing this company’s data.',
      );
    }
    return session;
  }

  private logForTenant(
    tenant: ResolvedTenant,
    action: 'support.session.started' | 'support.session.ended',
    admin: AdminPrincipal,
    supportSessionId: string,
    client: ClientInfo,
    extra: Record<string, string>,
  ): Promise<void> {
    return runAsTenant(tenant, () =>
      this.audit.record({
        action,
        tenantId: tenant.id,
        actorType: 'PLATFORM_ADMIN',
        actorId: admin.adminId,
        entityType: 'support_session',
        entityId: supportSessionId,
        changes: { supportSessionId, ...extra },
        client,
      }),
    );
  }
}
