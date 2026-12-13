import { AsyncLocalStorage } from 'node:async_hooks';

/** A tenant as resolved on the server from the host or the X-Tenant header (never from the body). */
export interface ResolvedTenant {
  id: string;
  slug: string;
  displayName: string;
  status: 'ACTIVE' | 'SUSPENDED';
  /** Host of the tenant's website, used in email links. */
  primaryHost: string;
}

/** Where the current request's tenant came from. */
export interface RequestTenancy {
  hostKind: 'admin' | 'api' | 'tenant';
  /** null on the admin host, and on API hosts without (or with an unknown) X-Tenant header. */
  tenant: ResolvedTenant | null;
  source: 'host' | 'header' | null;
}

const storage = new AsyncLocalStorage<RequestTenancy>();

/**
 * Runs `fn` with the given tenancy as the current context. Everything `fn` starts (awaits, callbacks)
 * sees the same context; other requests running at the same time do not.
 * Used by the request middleware, and by jobs/CLI code that work for one tenant at a time (07 §3.2).
 */
export function runWithTenancy<T>(tenancy: RequestTenancy, fn: () => T): T {
  return storage.run(tenancy, fn);
}

/** Shortcut for jobs, scripts and tests: run `fn` as the given tenant. */
export function runAsTenant<T>(tenant: ResolvedTenant, fn: () => T): T {
  return storage.run({ hostKind: 'tenant', tenant, source: 'host' }, fn);
}

/** The current context, or undefined outside a request/job. */
export function currentTenancy(): RequestTenancy | undefined {
  return storage.getStore();
}

/** The current tenant, or undefined. */
export function currentTenant(): ResolvedTenant | undefined {
  return storage.getStore()?.tenant ?? undefined;
}
