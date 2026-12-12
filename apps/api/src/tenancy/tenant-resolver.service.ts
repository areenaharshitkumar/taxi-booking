import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AppError } from '../common/app-error';
import { APP_CONFIG, type AppConfig } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

export interface ResolvedTenant {
  id: string;
  slug: string;
  displayName: string;
  status: 'ACTIVE' | 'SUSPENDED';
  /** Host of the tenant's website, used in email links. */
  primaryHost: string;
}

export const TENANT_HEADER = 'x-tenant';

const resolvedCache = new WeakMap<Request, ResolvedTenant | null>();

/**
 * Finds which taxi company a request is for (ADR-0003):
 *   1. the Host header, looked up in tenant_domains (e.g. bareilly.localhost), else
 *   2. the X-Tenant header with the tenant slug (API clients, Swagger, tests).
 * The tenant chosen this way is never trusted alone: AccessGuard also requires it to equal the tenant
 * inside the login token.
 *
 * Phase 3 version. Phase 4 adds caching, strict host allow-listing, "*.localhost" for every tenant and
 * the database-level isolation (RLS).
 */
@Injectable()
export class TenantResolverService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async resolve(request: Request): Promise<ResolvedTenant | null> {
    if (resolvedCache.has(request)) return resolvedCache.get(request) ?? null;
    const tenant = await this.lookup(request);
    resolvedCache.set(request, tenant);
    return tenant;
  }

  /** The request's tenant, which must exist and be active. Unknown → 404; suspended → 403. */
  async requireActive(request: Request): Promise<ResolvedTenant> {
    const tenant = await this.resolve(request);
    if (!tenant) throw AppError.notFound('This taxi company was not found.');
    if (tenant.status !== 'ACTIVE') {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        'TENANT_SUSPENDED',
        'This service is temporarily unavailable.',
      );
    }
    return tenant;
  }

  private async lookup(request: Request): Promise<ResolvedTenant | null> {
    const host = (request.hostname || '').toLowerCase();
    if (host && host !== this.config.PLATFORM_ADMIN_HOST) {
      const domain = await this.prisma.tenantDomain.findUnique({
        where: { host },
        select: { tenantId: true },
      });
      if (domain) return this.byWhere({ id: domain.tenantId });
    }
    const slug = request.get(TENANT_HEADER)?.trim().toLowerCase();
    if (slug && /^[a-z0-9-]{3,30}$/.test(slug)) return this.byWhere({ slug });
    return null;
  }

  private async byWhere(where: { id: string } | { slug: string }): Promise<ResolvedTenant | null> {
    const tenant = await this.prisma.tenant.findUnique({
      where,
      select: {
        id: true,
        slug: true,
        displayName: true,
        status: true,
        domains: { where: { isPrimary: true }, select: { host: true }, take: 1 },
      },
    });
    if (!tenant) return null;
    return {
      id: tenant.id,
      slug: tenant.slug,
      displayName: tenant.displayName,
      status: tenant.status,
      primaryHost: tenant.domains[0]?.host ?? `${tenant.slug}.${this.config.TENANT_BASE_DOMAIN}`,
    };
  }
}
