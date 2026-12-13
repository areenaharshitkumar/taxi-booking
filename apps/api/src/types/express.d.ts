import type { Principal } from '../auth/principal';
import type { RequestTenancy } from '../tenancy/tenant-context';

declare global {
  namespace Express {
    interface Request {
      /** Set by requestIdMiddleware for every request. */
      requestId?: string;
      /** Set by TenantContextMiddleware for every API request: which tenant (if any) it is for. */
      tenancy?: RequestTenancy;
      /** Set by AccessGuard when the route needs a logged-in user or Super Admin. */
      principal?: Principal;
    }
  }
}

export {};
