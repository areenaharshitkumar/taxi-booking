import { Controller, Get, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { AuditQueryService, auditQuerySchema } from '../audit/audit-query.service';
import { RequirePermissions } from '../auth/access.decorators';
import { COOKIES } from '../auth/cookies';
import { ZodValidationPipe } from '../common/zod';
import { supportSessionSelect, toSupportSessionView } from '../support/support-view';
import { TENANT_HEADER } from '../tenancy/tenant-resolver.service';
import { TenantDb } from '../tenancy/tenant-db.service';
import { PlanAccessService } from './plan-access.service';

/**
 * The company's own view of its account with the platform (ADR-0014): its plan and payments, its audit
 * log (a plan module), and when the platform's support team accessed its data (every plan).
 * Everything is read through TenantDb: always the company of the request, read-only.
 */
@ApiTags('tenant')
@ApiHeader({
  name: TENANT_HEADER,
  required: false,
  description: 'Tenant slug when not using the tenant host, e.g. "bareilly"',
})
@Controller('tenant')
export class TenantAccountController {
  constructor(
    private readonly plans: PlanAccessService,
    private readonly audit: AuditQueryService,
    private readonly db: TenantDb,
  ) {}

  @Get('subscription')
  @RequirePermissions('subscription.read')
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({
    summary: 'This company’s plan, modules, limits, subscription dates and payments.',
  })
  async subscription() {
    return { data: await this.plans.view() };
  }

  @Get('audit-logs')
  @RequirePermissions('audit.read')
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({
    summary: 'This company’s audit log, newest first (plan module "Audit").',
  })
  @ApiQuery({ name: 'action', required: false, description: 'e.g. "auth.login.failed" or "auth."' })
  @ApiQuery({ name: 'from', required: false, description: 'YYYY-MM-DD (India time)' })
  @ApiQuery({ name: 'to', required: false, description: 'YYYY-MM-DD (India time)' })
  @ApiQuery({ name: 'before', required: false, description: 'nextBefore of the previous page' })
  @ApiQuery({ name: 'limit', required: false, description: '1–100, default 50' })
  async auditLogs(
    @Query(new ZodValidationPipe(auditQuerySchema)) query: z.output<typeof auditQuerySchema>,
  ) {
    return { data: await this.audit.forCurrentTenant(query) };
  }

  @Get('support-access')
  @RequirePermissions('company.read')
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({
    summary: 'When the platform support team opened a support session for this company, and why.',
  })
  async supportAccess() {
    const tenantId = this.db.tenantId();
    const rows = await this.db.transaction((tx) =>
      tx.supportSession.findMany({
        where: { tenantId },
        select: supportSessionSelect,
        orderBy: { startedAt: 'desc' },
        take: 100,
      }),
    );
    return { data: rows.map((row) => toSupportSessionView(row)) };
  }
}
