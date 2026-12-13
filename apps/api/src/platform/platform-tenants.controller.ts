import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { z } from 'zod';
import { AuditQueryService, auditQuerySchema } from '../audit/audit-query.service';
import { CurrentAdmin, PlatformAdminOnly } from '../auth/access.decorators';
import { COOKIES } from '../auth/cookies';
import type { AdminPrincipal } from '../auth/principal';
import { clientInfo } from '../common/request-context';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { SupportSessionsService } from '../support/support-sessions.service';
import { runAsTenant } from '../tenancy/tenant-context';
import { bookingSchema, brandingSchema, websiteSchema } from '../tenancy/tenant.controller';
import { TenantSettingsService } from '../tenancy/tenant-settings.service';
import { PlatformAccessService } from './platform-access.service';
import { PlatformSubscriptionsService } from './platform-subscriptions.service';
import { PlatformTenantsService } from './platform-tenants.service';
import {
  cancelSchema,
  createTenantSchema,
  featureOverrideSchema,
  limitKeySchema,
  limitOverrideSchema,
  moduleOverrideSchema,
  ownerSchema,
  paymentSchema,
  subscriptionChangeSchema,
  supportStartSchema,
  suspendSchema,
  tenantListQuerySchema,
  updateTenantSchema,
} from './platform.schemas';

const uuid = new ParseUUIDPipe();

/**
 * Super Admin: companies, their subscription, overrides and support sessions (06 §11, ADR-0014).
 * Every route needs a Super Admin with a completed 2-step login, and is unreachable on company sites (404).
 * Reading a company's data needs nothing more; CHANGING it needs an open support session (FR-SA-11).
 */
@ApiTags('platform: companies')
@ApiCookieAuth(COOKIES.adminAccess)
@PlatformAdminOnly()
@Controller('platform/tenants')
export class PlatformTenantsController {
  constructor(
    private readonly tenants: PlatformTenantsService,
    private readonly subscriptions: PlatformSubscriptionsService,
    private readonly access: PlatformAccessService,
    private readonly support: SupportSessionsService,
    private readonly settings: TenantSettingsService,
    private readonly audit: AuditQueryService,
  ) {}

  // ------------------------------------------------------------------ companies

  @Get()
  @ApiOperation({ summary: 'Companies, with status and subscription.' })
  async list(
    @Query(new ZodValidationPipe(tenantListQuerySchema))
    query: z.output<typeof tenantListQuerySchema>,
  ) {
    return { data: await this.tenants.list(query) };
  }

  @Post()
  @ApiOperation({
    summary: 'Create a company: subdomain, trial on a plan, and an invitation email to its Owner.',
  })
  @ApiZodBody(createTenantSchema)
  async create(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(createTenantSchema)) body: z.output<typeof createTenantSchema>,
  ) {
    return { data: await this.tenants.create(admin, body, clientInfo(request)) };
  }

  @Get(':id')
  @ApiOperation({ summary: 'One company.' })
  async detail(@Param('id', uuid) id: string) {
    return { data: await this.tenants.detail(id) };
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change the company name or legal name.' })
  @ApiZodBody(updateTenantSchema)
  async update(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(updateTenantSchema)) body: z.output<typeof updateTenantSchema>,
  ) {
    return { data: await this.tenants.update(admin, id, body, clientInfo(request)) };
  }

  @Post(':id/finish-setup')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Repeat the setup of a company whose creation did not complete.' })
  @ApiZodBody(ownerSchema)
  async finishSetup(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(ownerSchema)) body: z.output<typeof ownerSchema>,
  ) {
    const result = await this.tenants.finishSetup(admin, id, body, clientInfo(request));
    return { data: { ...(await this.tenants.detail(id)), ...result } };
  }

  @Post(':id/suspend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Suspend (reason required): website unavailable, staff cannot log in.' })
  @ApiZodBody(suspendSchema)
  async suspend(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(suspendSchema)) body: z.output<typeof suspendSchema>,
  ) {
    return { data: await this.tenants.suspend(admin, id, body.reason, clientInfo(request)) };
  }

  @Post(':id/reactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reactivate a suspended company.' })
  async reactivate(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
  ) {
    return { data: await this.tenants.reactivate(admin, id, clientInfo(request)) };
  }

  // ------------------------------------------------------------------ read-only views of company data

  @Get(':id/users')
  @ApiOperation({ summary: 'Read-only: the company’s staff (customers are only counted).' })
  async users(@Param('id', uuid) id: string) {
    return { data: await this.tenants.users(id) };
  }

  @Get(':id/settings')
  @ApiOperation({
    summary: 'Read-only: the company’s booking settings, branding and contact details.',
  })
  async companySettings(@Param('id', uuid) id: string) {
    const tenant = await this.tenants.requireTenant(id);
    return { data: await runAsTenant(tenant, () => this.settings.view()) };
  }

  @Get(':id/audit-logs')
  @ApiOperation({
    summary: 'Read-only: the company’s own audit log (support actions show the admin).',
  })
  async companyAudit(
    @Param('id', uuid) id: string,
    @Query(new ZodValidationPipe(auditQuerySchema)) query: z.output<typeof auditQuerySchema>,
  ) {
    const tenant = await this.tenants.requireTenant(id);
    return { data: await runAsTenant(tenant, () => this.audit.forCurrentTenant(query, true)) };
  }

  // ------------------------------------------------------------------ subscription and payments

  @Get(':id/subscription')
  @ApiOperation({ summary: 'Subscription, payments and the suggested next period.' })
  async subscription(@Param('id', uuid) id: string) {
    return { data: await this.subscriptions.detail(id) };
  }

  @Patch(':id/subscription')
  @ApiOperation({ summary: 'Change plan, billing cycle, grace days, or extend the trial.' })
  @ApiZodBody(subscriptionChangeSchema)
  async changeSubscription(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(subscriptionChangeSchema))
    body: z.output<typeof subscriptionChangeSchema>,
  ) {
    return { data: await this.subscriptions.change(admin, id, body, clientInfo(request)) };
  }

  @Post(':id/subscription/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel the subscription (no more reminders). Does NOT suspend the company.',
  })
  @ApiZodBody(cancelSchema)
  async cancelSubscription(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(cancelSchema)) body: z.output<typeof cancelSchema>,
  ) {
    return { data: await this.subscriptions.cancel(admin, id, body.reason, clientInfo(request)) };
  }

  @Post(':id/subscription/payments')
  @ApiOperation({
    summary:
      'Record a payment received by hand; with newPeriodEnd it also renews the subscription.',
  })
  @ApiZodBody(paymentSchema)
  async recordPayment(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(paymentSchema)) body: z.output<typeof paymentSchema>,
  ) {
    return { data: await this.subscriptions.recordPayment(admin, id, body, clientInfo(request)) };
  }

  // ------------------------------------------------------------------ modules, limits, features

  @Get(':id/access')
  @ApiOperation({ summary: 'Effective modules, limits and features, and the company’s overrides.' })
  async accessView(@Param('id', uuid) id: string) {
    await this.tenants.requireTenant(id);
    return { data: await this.access.view(id) };
  }

  @Put(':id/modules/:module')
  @ApiOperation({ summary: 'Add or remove one module for this company (core modules stay on).' })
  @ApiZodBody(moduleOverrideSchema)
  async setModule(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Param('module') moduleKey: string,
    @Body(new ZodValidationPipe(moduleOverrideSchema)) body: z.output<typeof moduleOverrideSchema>,
  ) {
    await this.tenants.requireTenant(id);
    return { data: await this.access.setModule(admin, id, moduleKey, body, clientInfo(request)) };
  }

  @Delete(':id/modules/:module')
  @ApiOperation({ summary: 'Remove the module override: the plan decides again.' })
  async removeModule(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Param('module') moduleKey: string,
  ) {
    await this.tenants.requireTenant(id);
    return { data: await this.access.removeModule(admin, id, moduleKey, clientInfo(request)) };
  }

  @Put(':id/limits/:limit')
  @ApiOperation({
    summary: 'A different VEHICLES / DRIVERS / STAFF limit for this company (null = none).',
  })
  @ApiZodBody(limitOverrideSchema)
  async setLimit(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Param('limit', new ZodValidationPipe(limitKeySchema)) limit: z.output<typeof limitKeySchema>,
    @Body(new ZodValidationPipe(limitOverrideSchema)) body: z.output<typeof limitOverrideSchema>,
  ) {
    await this.tenants.requireTenant(id);
    return { data: await this.access.setLimit(admin, id, limit, body, clientInfo(request)) };
  }

  @Delete(':id/limits/:limit')
  @ApiOperation({ summary: 'Remove the limit override: the plan decides again.' })
  async removeLimit(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Param('limit', new ZodValidationPipe(limitKeySchema)) limit: z.output<typeof limitKeySchema>,
  ) {
    await this.tenants.requireTenant(id);
    return { data: await this.access.removeLimit(admin, id, limit, clientInfo(request)) };
  }

  @Put(':id/features/:key')
  @ApiOperation({
    summary:
      'Switch a service off (or back on) for this company. Never turns on a platform-off service.',
  })
  @ApiZodBody(featureOverrideSchema)
  async setFeature(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Param('key') key: string,
    @Body(new ZodValidationPipe(featureOverrideSchema))
    body: z.output<typeof featureOverrideSchema>,
  ) {
    await this.tenants.requireTenant(id);
    return { data: await this.access.setFeature(admin, id, key, body, clientInfo(request)) };
  }

  @Delete(':id/features/:key')
  @ApiOperation({ summary: 'Remove the feature override: the platform switch decides again.' })
  async removeFeature(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Param('key') key: string,
  ) {
    await this.tenants.requireTenant(id);
    return { data: await this.access.removeFeature(admin, id, key, clientInfo(request)) };
  }

  // ------------------------------------------------------------------ support sessions (FR-SA-11)

  @Get(':id/support-sessions')
  @ApiOperation({ summary: 'Support sessions for this company (all admins).' })
  async supportSessions(@CurrentAdmin() admin: AdminPrincipal, @Param('id', uuid) id: string) {
    await this.tenants.requireTenant(id);
    return { data: await this.support.list(id, admin) };
  }

  @Post(':id/support-sessions')
  @ApiOperation({
    summary: 'Start a 60-minute support session (reason required, logged for the company).',
  })
  @ApiZodBody(supportStartSchema)
  async startSupport(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(supportStartSchema)) body: z.output<typeof supportStartSchema>,
  ) {
    const tenant = await this.tenants.requireTenant(id);
    return { data: await this.support.start(admin, tenant, body.reason, clientInfo(request)) };
  }

  @Post(':id/support-sessions/:sessionId/end')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'End your support session early.' })
  async endSupport(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Param('sessionId', uuid) sessionId: string,
  ) {
    const tenant = await this.tenants.requireTenant(id);
    return { data: await this.support.end(admin, tenant, sessionId, clientInfo(request)) };
  }

  @Patch(':id/support/settings')
  @ApiOperation({ summary: 'Support session only: change the company’s booking settings.' })
  @ApiZodBody(bookingSchema)
  async supportSettings(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(bookingSchema)) body: z.output<typeof bookingSchema>,
  ) {
    return {
      data: await this.asSupport(admin, id, (actor) =>
        this.settings.updateBooking(actor, body, clientInfo(request)),
      ),
    };
  }

  @Patch(':id/support/branding')
  @ApiOperation({ summary: 'Support session only: change the company’s colours and tagline.' })
  @ApiZodBody(brandingSchema)
  async supportBranding(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(brandingSchema)) body: z.output<typeof brandingSchema>,
  ) {
    return {
      data: await this.asSupport(admin, id, (actor) =>
        this.settings.updateBranding(actor, body, clientInfo(request)),
      ),
    };
  }

  @Patch(':id/support/website')
  @ApiOperation({ summary: 'Support session only: change the contact details on the website.' })
  @ApiZodBody(websiteSchema)
  async supportWebsite(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
    @Body(new ZodValidationPipe(websiteSchema)) body: z.output<typeof websiteSchema>,
  ) {
    return {
      data: await this.asSupport(admin, id, (actor) =>
        this.settings.updateWebsite(actor, body, clientInfo(request)),
      ),
    };
  }

  @Post(':id/support/resend-owner-invite')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Support session only: send the Owner invitation again (new link).' })
  async resendOwnerInvite(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Param('id', uuid) id: string,
  ) {
    await this.tenants.requireTenant(id);
    const session = await this.support.requireActive(admin, id);
    return {
      data: await this.tenants.resendOwnerInvite(admin, id, session.id, clientInfo(request)),
    };
  }

  /** Runs a change AS the company, only inside the admin's open support session (ADR-0014 §4). */
  private async asSupport<T>(
    admin: AdminPrincipal,
    tenantId: string,
    change: (actor: { kind: 'support'; adminId: string; supportSessionId: string }) => Promise<T>,
  ): Promise<T> {
    const tenant = await this.tenants.requireTenant(tenantId);
    const session = await this.support.requireActive(admin, tenantId);
    return runAsTenant(tenant, () =>
      change({ kind: 'support', adminId: admin.adminId, supportSessionId: session.id }),
    );
  }
}
