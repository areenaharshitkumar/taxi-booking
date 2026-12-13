import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';
import { AppError } from '../common/app-error';
import { APP_CONFIG, type AppConfig } from '../config/env';
import { PlatformDb } from '../prisma/platform-db.service';
import { classifyHost, isValidTenantSlug, normalizeHost } from './host-rules';
import type { RequestTenancy, ResolvedTenant } from './tenant-context';

export type { RequestTenancy, ResolvedTenant } from './tenant-context';

/** Lower-case form of the X-Tenant header (Express lower-cases header names). */
export const TENANT_HEADER = 'x-tenant';

/** How long a host/slug lookup is remembered. Suspension clears the tenant's entries at once (invalidate). */
const CACHE_TTL_MS = 30_000;
/** Upper bound, so a flood of random host names cannot fill the memory. */
const CACHE_MAX_ENTRIES = 5_000;

type CacheEntry = { value: ResolvedTenant | null; expiresAt: number };

const notFound = (): AppError => AppError.notFound('This taxi company was not found.');

/**
 * Finds which taxi company a request is for (ADR-0003, ADR-0013). Runs once per request in
 * TenantContextMiddleware; the result is stored on the request and in the async context.
 *
 *   admin host (admin.localhost)     → platform, no tenant. X-Tenant is ignored.
 *   API host (localhost, 127.0.0.1)  → tenant from X-Tenant (slug), or none.
 *   tenant host (bareilly.localhost) → tenant from tenant_domains. An X-Tenant naming ANOTHER tenant → 404.
 *   anything else                    → 404 for every route.
 *
 * The tenant chosen here is never trusted alone: AccessGuard also requires it to equal the tenant in the
 * login token. Lookups use the platform database role; tenant data is never read here.
 */
@Injectable()
export class TenantResolverService {
  private readonly logger = new Logger('TenantResolver');
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly platformDb: PlatformDb,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async resolveRequest(request: Request): Promise<RequestTenancy> {
    const hostClass = classifyHost(request.hostname, this.config);
    const header = request.get(TENANT_HEADER);
    const slug = header === undefined ? undefined : header.trim().toLowerCase();

    switch (hostClass.kind) {
      case 'rejected':
        this.logger.warn(
          `Refused host "${normalizeHost(request.hostname).slice(0, 100)}" (${hostClass.reason}) [${request.requestId ?? '-'}]`,
        );
        throw notFound();

      case 'admin':
        return { hostKind: 'admin', tenant: null, source: null };

      case 'api': {
        if (slug === undefined || slug === '')
          return { hostKind: 'api', tenant: null, source: null };
        if (!isValidTenantSlug(slug)) throw notFound();
        const tenant = await this.bySlug(slug);
        return { hostKind: 'api', tenant, source: tenant ? 'header' : null };
      }

      case 'tenant': {
        const tenant = await this.byHost(hostClass.host);
        if (!tenant) throw notFound();
        if (slug !== undefined && slug !== '' && slug !== tenant.slug) {
          // A tenant site asked to act for a different tenant: answer as if nothing is there.
          this.logger.warn(
            `Tenant mismatch: X-Tenant "${slug.slice(0, 40)}" on the host of tenant ${tenant.id} [${request.requestId ?? '-'}]`,
          );
          throw notFound();
        }
        return { hostKind: 'tenant', tenant, source: 'host' };
      }
    }
  }

  /** The request's tenant, which must exist and be active. None → 404; suspended → 403. */
  requireActive(request: Request): Promise<ResolvedTenant> {
    const tenant = request.tenancy?.tenant;
    if (!tenant) return Promise.reject(notFound());
    if (tenant.status !== 'ACTIVE') {
      return Promise.reject(
        new AppError(
          HttpStatus.FORBIDDEN,
          'TENANT_SUSPENDED',
          'This service is temporarily unavailable.',
        ),
      );
    }
    return Promise.resolve(tenant);
  }

  /** Forget cached lookups: of one tenant (after suspension, domain change) or all. */
  invalidate(tenantId?: string): void {
    if (!tenantId) {
      this.cache.clear();
      return;
    }
    for (const [key, entry] of this.cache) {
      if (entry.value?.id === tenantId) this.cache.delete(key);
    }
  }

  /**
   * Forget cached answers for a company's addresses, including "not found" answers remembered before the
   * company existed or finished its setup (those entries carry no tenant id, so invalidate() cannot see them).
   */
  forgetAddresses(slug: string, hosts: readonly string[]): void {
    this.cache.delete(`slug:${slug}`);
    for (const host of hosts) this.cache.delete(`host:${normalizeHost(host)}`);
  }

  /**
   * For Super Admin code paths: a company by id, also while its setup is not complete. Never cached,
   * never used to resolve a request.
   */
  async forPlatform(id: string): Promise<(ResolvedTenant & { setupComplete: boolean }) | null> {
    const tenant = await this.platformDb.tenant.findUnique({
      where: { id },
      select: {
        id: true,
        slug: true,
        displayName: true,
        status: true,
        setupCompletedAt: true,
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
      setupComplete: tenant.setupCompletedAt !== null,
    };
  }

  // ------------------------------------------------------------------ lookups (platform role)

  private byHost(host: string): Promise<ResolvedTenant | null> {
    return this.cached(`host:${host}`, async () => {
      const domain = await this.platformDb.tenantDomain.findUnique({
        where: { host },
        select: { tenantId: true, type: true, verifiedAt: true },
      });
      // Custom domains count only after their ownership was verified (Phase 5+).
      if (!domain || (domain.type === 'CUSTOM' && !domain.verifiedAt)) return null;
      return this.loadTenant({ id: domain.tenantId });
    });
  }

  private bySlug(slug: string): Promise<ResolvedTenant | null> {
    return this.cached(`slug:${slug}`, () => this.loadTenant({ slug }));
  }

  private async loadTenant(
    where: { id: string } | { slug: string },
  ): Promise<ResolvedTenant | null> {
    const tenant = await this.platformDb.tenant.findUnique({
      where,
      select: {
        id: true,
        slug: true,
        displayName: true,
        status: true,
        setupCompletedAt: true,
        domains: { where: { isPrimary: true }, select: { host: true }, take: 1 },
      },
    });
    // A company still being set up (ADR-0014 §3) is not reachable yet.
    if (!tenant?.setupCompletedAt) return null;
    return {
      id: tenant.id,
      slug: tenant.slug,
      displayName: tenant.displayName,
      status: tenant.status,
      primaryHost: tenant.domains[0]?.host ?? `${tenant.slug}.${this.config.TENANT_BASE_DOMAIN}`,
    };
  }

  private async cached(
    key: string,
    load: () => Promise<ResolvedTenant | null>,
  ): Promise<ResolvedTenant | null> {
    const now = Date.now();
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > now) return hit.value;
    const value = await load();
    if (this.cache.size >= CACHE_MAX_ENTRIES) this.cache.clear();
    this.cache.set(key, { value, expiresAt: now + CACHE_TTL_MS });
    return value;
  }
}
