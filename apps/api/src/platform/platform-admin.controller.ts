import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FEATURE_FLAGS, MODULES, PERMISSIONS } from '@taxi/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import { AuditQueryService } from '../audit/audit-query.service';
import { AuditService } from '../audit/audit.service';
import { CurrentAdmin, PlatformAdminOnly } from '../auth/access.decorators';
import { COOKIES } from '../auth/cookies';
import type { AdminPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import { clientInfo } from '../common/request-context';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { isCoreModule } from '../plans/access-rules';
import { PlatformDb } from '../prisma/platform-db.service';
import { runAsTenant } from '../tenancy/tenant-context';
import { PlatformDashboardService } from './platform-dashboard.service';
import { PlatformPlansService } from './platform-plans.service';
import { PlatformSettingsService } from './platform-settings.service';
import { PlatformSubscriptionsService } from './platform-subscriptions.service';
import { PlatformTenantsService } from './platform-tenants.service';
import {
  createPlanSchema,
  featureFlagSchema,
  platformAuditQuerySchema,
  settingsSchema,
  subscriptionListQuerySchema,
  updatePlanSchema,
} from './platform.schemas';

const uuid = new ParseUUIDPipe();

/**
 * Providers built for the "Coming soon" services. Empty until the owner writes "ENABLE <service>" and the
 * provider is built (CLAUDE.md scope decisions); until then a platform switch can never be turned on.
 */
const PROVIDERS_READY = new Set<string>();

/** Super Admin: plans, modules, subscriptions due, feature switches, settings, audit log, dashboard. */
@ApiTags('platform')
@ApiCookieAuth(COOKIES.adminAccess)
@PlatformAdminOnly()
@Controller('platform')
export class PlatformAdminController {
  constructor(
    private readonly plans: PlatformPlansService,
    private readonly subscriptions: PlatformSubscriptionsService,
    private readonly settings: PlatformSettingsService,
    private readonly dashboard: PlatformDashboardService,
    private readonly tenants: PlatformTenantsService,
    private readonly auditQuery: AuditQueryService,
    private readonly audit: AuditService,
    private readonly platformDb: PlatformDb,
  ) {}

  @Get('dashboard')
  @ApiOperation({
    summary: 'Counts: companies by status, subscriptions by status, trials ending soon.',
  })
  async dashboardSummary() {
    return { data: await this.dashboard.summary() };
  }

  // ------------------------------------------------------------------ plans and modules

  @Get('modules')
  @ApiOperation({ summary: 'Module catalogue (core modules are in every plan).' })
  modules() {
    return {
      data: Object.entries(MODULES).map(([key, description]) => ({
        key,
        description,
        core: isCoreModule(key),
        permissions: Object.entries(PERMISSIONS)
          .filter(([, p]) => p.module === key)
          .map(([permission]) => permission),
      })),
    };
  }

  @Get('plans')
  @ApiOperation({ summary: 'All plans, with how many companies use each.' })
  async listPlans() {
    return { data: await this.plans.list() };
  }

  @Post('plans')
  @ApiOperation({ summary: 'Create a plan (prices as decimal strings, null limit = no limit).' })
  @ApiZodBody(createPlanSchema)
  async createPlan(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(createPlanSchema)) body: z.output<typeof createPlanSchema>,
  ) {
    return { data: await this.plans.create(admin, body, clientInfo(request)) };
  }

  @Get('plans/:id')
  @ApiOperation({ summary: 'One plan.' })
  async getPlan(@Param('id', uuid) id: string) {
    return { data: await this.plans.get(id) };
  }

  @Patch('plans/:id')
  @ApiOperation({
    summary: 'Change a plan (applies to every company on it). Deactivate instead of deleting.',
  })
  @ApiZodBody(updatePlanSchema)
  async updatePlan(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updatePlanSchema)) body: z.output<typeof updatePlanSchema>,
  ) {
    return { data: await this.plans.update(admin, id, body, clientInfo(request)) };
  }

  // ------------------------------------------------------------------ subscriptions

  @Get('subscriptions')
  @ApiOperation({ summary: 'Subscriptions by status, e.g. ?status=PAST_DUE,EXPIRED' })
  async listSubscriptions(
    @Query(new ZodValidationPipe(subscriptionListQuerySchema))
    query: z.output<typeof subscriptionListQuerySchema>,
  ) {
    return { data: await this.subscriptions.list(query.status) };
  }

  // ------------------------------------------------------------------ feature switches

  @Get('feature-flags')
  @ApiOperation({ summary: 'Platform switches for the "Coming soon" services.' })
  async featureFlags() {
    const flags = await this.platformDb.platformFeatureFlag.findMany({ orderBy: { key: 'asc' } });
    return {
      data: flags.map((flag) => ({
        key: flag.key,
        description: FEATURE_FLAGS[flag.key as keyof typeof FEATURE_FLAGS] ?? flag.description,
        enabled: flag.enabled,
        providerReady: PROVIDERS_READY.has(flag.key),
        updatedAt: flag.updatedAt.toISOString(),
      })),
    };
  }

  @Patch('feature-flags/:key')
  @ApiOperation({
    summary: 'Platform switch. ON is refused (NOT_ENABLED) until the owner approves the service.',
  })
  @ApiZodBody(featureFlagSchema)
  async setFeatureFlag(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('key') key: string,
    @Body(new ZodValidationPipe(featureFlagSchema)) body: z.output<typeof featureFlagSchema>,
  ) {
    if (!(key in FEATURE_FLAGS)) throw AppError.notFound();
    if (body.enabled && !PROVIDERS_READY.has(key)) {
      throw new AppError(
        HttpStatus.CONFLICT,
        'NOT_ENABLED',
        'This service is "Coming soon". It can be switched on only after the owner approves it and it is set up.',
      );
    }
    const before = await this.platformDb.platformFeatureFlag.findUniqueOrThrow({ where: { key } });
    const flag = await this.platformDb.platformFeatureFlag.update({
      where: { key },
      data: { enabled: body.enabled },
    });
    if (before.enabled !== flag.enabled) {
      await this.audit.record({
        action: 'platform.feature_flag.updated',
        actorType: 'PLATFORM_ADMIN',
        actorId: admin.adminId,
        entityType: 'platform_feature_flag',
        changes: { key, enabled: { from: before.enabled, to: flag.enabled } },
        client: clientInfo(request),
      });
    }
    return { data: { key: flag.key, enabled: flag.enabled } };
  }

  // ------------------------------------------------------------------ settings

  @Get('settings')
  @ApiOperation({
    summary: 'Platform settings (name, support email, reminder time/days, grace days).',
  })
  async getSettings() {
    return { data: await this.settings.view() };
  }

  @Patch('settings')
  @ApiOperation({ summary: 'Change platform settings. Reserved subdomains are read-only.' })
  @ApiZodBody(settingsSchema)
  async updateSettings(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(settingsSchema)) body: z.output<typeof settingsSchema>,
  ) {
    return { data: await this.settings.update(admin, body, clientInfo(request)) };
  }

  // ------------------------------------------------------------------ audit log viewer (FR-SA-08)

  @Get('audit-logs')
  @ApiOperation({
    summary:
      'Audit log: scope=platform (platform entries) or scope=tenant&tenantId=… (one company). Never mixed.',
  })
  async auditLogs(
    @Query(new ZodValidationPipe(platformAuditQuerySchema))
    query: z.output<typeof platformAuditQuerySchema>,
  ) {
    const { scope, tenantId, ...filters } = query;
    if (scope === 'platform') return { data: await this.auditQuery.platformEntries(filters) };
    const tenant = await this.tenants.requireTenant(tenantId!);
    return {
      data: await runAsTenant(tenant, () => this.auditQuery.forCurrentTenant(filters, true)),
    };
  }
}
