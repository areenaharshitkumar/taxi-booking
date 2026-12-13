import { RESERVED_SUBDOMAINS, TENANT_SLUG_PATTERN } from '@taxi/shared';

/** What kind of address a request was sent to (ADR-0013 host allow-list). */
export type HostClass =
  /** The Super Admin panel host (admin.localhost). Platform context, never a tenant. */
  | { kind: 'admin' }
  /** A host serving the API without a tenant in the address (localhost). The tenant comes from X-Tenant. */
  | { kind: 'api' }
  /** <slug>.<base domain> or a custom domain: the tenant is looked up in tenant_domains. */
  | { kind: 'tenant'; host: string }
  /** Anything else: refused for every route. */
  | { kind: 'rejected'; reason: string };

export interface HostRulesConfig {
  PLATFORM_ADMIN_HOST: string;
  API_HOSTS: readonly string[];
  TENANT_BASE_DOMAIN: string;
}

const RESERVED = new Set<string>(RESERVED_SUBDOMAINS);
/** A DNS host name: labels of letters, digits and inner dashes, separated by dots. */
const HOST_NAME =
  /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** Lowercase, without a trailing dot. Ports are already removed by Express (`request.hostname`). */
export function normalizeHost(raw: string | undefined): string {
  return (raw ?? '').trim().toLowerCase().replace(/\.$/, '');
}

export function isValidTenantSlug(value: string): boolean {
  return TENANT_SLUG_PATTERN.test(value) && !RESERVED.has(value);
}

/**
 * Sorts a host into admin / API / tenant / rejected. Pure function, so every rule is unit-tested.
 *   - exact admin host → admin; exact API host → api
 *   - <label>.<base domain> → tenant, only if the label is ONE valid, non-reserved slug
 *     ("www.localhost", "a.b.localhost", "Bad_Slug.localhost" are rejected)
 *   - any other well-formed host → tenant (a custom domain; it must exist in tenant_domains and be verified)
 */
export function classifyHost(rawHost: string | undefined, config: HostRulesConfig): HostClass {
  const host = normalizeHost(rawHost);
  if (!host) return { kind: 'rejected', reason: 'no host' };
  if (host === config.PLATFORM_ADMIN_HOST) return { kind: 'admin' };
  if (config.API_HOSTS.includes(host)) return { kind: 'api' };
  if (!HOST_NAME.test(host)) return { kind: 'rejected', reason: 'malformed host' };

  const suffix = `.${config.TENANT_BASE_DOMAIN}`;
  if (host.endsWith(suffix)) {
    const label = host.slice(0, -suffix.length);
    if (!isValidTenantSlug(label)) return { kind: 'rejected', reason: 'not a tenant subdomain' };
    return { kind: 'tenant', host };
  }
  if (host === config.TENANT_BASE_DOMAIN) return { kind: 'rejected', reason: 'bare base domain' };
  return { kind: 'tenant', host };
}
