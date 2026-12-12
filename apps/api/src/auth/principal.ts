/** The logged-in subject of a request, set by AccessGuard after the token and session were checked. */
export type Principal =
  | { kind: 'user'; userId: string; tenantId: string; sessionId: string }
  | { kind: 'platform_admin'; adminId: string; sessionId: string };

export type UserPrincipal = Extract<Principal, { kind: 'user' }>;
export type AdminPrincipal = Extract<Principal, { kind: 'platform_admin' }>;
