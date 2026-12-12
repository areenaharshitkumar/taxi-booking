import type { Principal } from '../auth/principal';

declare global {
  namespace Express {
    interface Request {
      /** Set by requestIdMiddleware for every request. */
      requestId?: string;
      /** Set by AccessGuard when the route needs a logged-in user or Super Admin. */
      principal?: Principal;
    }
  }
}

export {};
