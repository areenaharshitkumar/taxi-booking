import { Injectable } from '@nestjs/common';
import { PLATFORM_TIME_ZONE, type PlatformSettingsView, RESERVED_SUBDOMAINS } from '@taxi/shared';
import { AuditService } from '../audit/audit.service';
import type { AdminPrincipal } from '../auth/principal';
import type { ClientInfo } from '../common/request-context';
import type { PlatformSettings, Prisma } from '../generated/prisma/client';
import { PlatformDb } from '../prisma/platform-db.service';

export interface PlatformSettingsInput {
  platformName?: string;
  supportEmail?: string | null;
  legalFooter?: string | null;
  reminderTime?: string;
  reminderDays?: number[];
  defaultGraceDays?: number;
}

export function toSettingsView(row: PlatformSettings): PlatformSettingsView {
  return {
    platformName: row.platformName,
    supportEmail: row.supportEmail,
    legalFooter: row.legalFooter,
    reminderTime: row.reminderTime,
    reminderDays: row.reminderDays,
    defaultGraceDays: row.defaultGraceDays,
    timeZone: PLATFORM_TIME_ZONE,
    reservedSubdomains: RESERVED_SUBDOMAINS,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Platform-wide settings (FR-SA-09; reminder time/days and grace days per owner request, Q-P5-5). */
@Injectable()
export class PlatformSettingsService {
  constructor(
    private readonly platformDb: PlatformDb,
    private readonly audit: AuditService,
  ) {}

  /** The one settings row (created by the migration). */
  load(): Promise<PlatformSettings> {
    return this.platformDb.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
  }

  async view(): Promise<PlatformSettingsView> {
    return toSettingsView(await this.load());
  }

  async update(
    admin: AdminPrincipal,
    input: PlatformSettingsInput,
    client: ClientInfo,
  ): Promise<PlatformSettingsView> {
    const updated = await this.platformDb.$transaction(async (tx) => {
      const before = await tx.platformSettings.findUniqueOrThrow({ where: { id: 1 } });
      const after = await tx.platformSettings.update({
        where: { id: 1 },
        data: { ...input, updatedByAdminId: admin.adminId },
      });
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of Object.keys(input) as (keyof PlatformSettingsInput)[]) {
        if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
          changes[key] = { from: before[key], to: after[key] };
        }
      }
      if (Object.keys(changes).length > 0) {
        await this.audit.record(
          {
            action: 'platform.settings.updated',
            actorType: 'PLATFORM_ADMIN',
            actorId: admin.adminId,
            entityType: 'platform_settings',
            changes: changes as Prisma.InputJsonValue,
            client,
          },
          tx,
        );
      }
      return after;
    });
    return toSettingsView(updated);
  }
}
