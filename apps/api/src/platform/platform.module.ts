import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SupportSessionsService } from '../support/support-sessions.service';
import { TenantSettingsService } from '../tenancy/tenant-settings.service';
import { PlatformAccessService } from './platform-access.service';
import { PlatformAdminController } from './platform-admin.controller';
import { PlatformDashboardService } from './platform-dashboard.service';
import { PlatformPlansService } from './platform-plans.service';
import { PlatformSettingsService } from './platform-settings.service';
import { PlatformSubscriptionsService } from './platform-subscriptions.service';
import { PlatformTenantsController } from './platform-tenants.controller';
import { PlatformTenantsService } from './platform-tenants.service';

/** The Super Admin area (Phase 5, ADR-0014). Every route is @PlatformAdminOnly. */
@Module({
  imports: [AuthModule],
  controllers: [PlatformTenantsController, PlatformAdminController],
  providers: [
    PlatformAccessService,
    PlatformDashboardService,
    PlatformPlansService,
    PlatformSettingsService,
    PlatformSubscriptionsService,
    PlatformTenantsService,
    SupportSessionsService,
    TenantSettingsService,
  ],
  exports: [PlatformSettingsService],
})
export class PlatformModule {}
