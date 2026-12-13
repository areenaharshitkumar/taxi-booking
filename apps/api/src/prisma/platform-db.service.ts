import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { APP_CONFIG, type AppConfig } from '../config/env';
import { PrismaClient } from '../generated/prisma/client';

/**
 * Database client for PLATFORM data only (role taxi_platform, ADR-0013): tenant lookup by host,
 * Super Admin login and sessions, the break-glass command.
 *
 * The role has no rights on users, roles or any tenant business table, and on shared tables
 * (auth_sessions, refresh_tokens, audit_logs) RLS shows it only platform rows (tenant_id IS NULL).
 * Tenant code must use TenantDb instead.
 */
@Injectable()
export class PlatformDb extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super({ adapter: new PrismaPg({ connectionString: config.PLATFORM_DATABASE_URL }) });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
