import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { PermissionKey } from '@taxi/shared';
import type { Request } from 'express';
import { AppError } from '../common/app-error';
import type { AdminPrincipal, UserPrincipal } from './principal';

/**
 * Every route must declare who may call it. A route without one of these decorators is refused
 * (deny by default), and a test fails if any route forgets it.
 */
export type AccessRule =
  | { type: 'public' }
  | { type: 'user'; permissions: readonly PermissionKey[] }
  | { type: 'platform_admin' };

export const ACCESS_RULE = 'taxi:access-rule';

/** Anyone, no login (login page, health check, public website). */
export const Public = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ACCESS_RULE, { type: 'public' } satisfies AccessRule);

/** Any logged-in user of the current tenant, whatever their role (e.g. "my profile"). */
export const Authenticated = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ACCESS_RULE, { type: 'user', permissions: [] } satisfies AccessRule);

/** A logged-in user of the current tenant who has ALL the listed permissions. */
export const RequirePermissions = (
  ...permissions: [PermissionKey, ...PermissionKey[]]
): MethodDecorator & ClassDecorator =>
  SetMetadata(ACCESS_RULE, { type: 'user', permissions } satisfies AccessRule);

/** A Super Admin with a completed 2-step login. Tenant permissions never grant this. */
export const PlatformAdminOnly = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ACCESS_RULE, { type: 'platform_admin' } satisfies AccessRule);

export const SKIP_CSRF = 'taxi:skip-csrf';
/** For requests that do not come from a browser (signed webhooks, later). Never for cookie-authenticated routes. */
export const SkipCsrf = (): MethodDecorator => SetMetadata(SKIP_CSRF, true);

/** The logged-in tenant user (only on routes marked @Authenticated / @RequirePermissions). */
export const CurrentUser = createParamDecorator(
  (_: unknown, context: ExecutionContext): UserPrincipal => {
    const principal = context.switchToHttp().getRequest<Request>().principal;
    if (principal?.kind !== 'user') throw AppError.unauthenticated();
    return principal;
  },
);

/** The logged-in Super Admin (only on routes marked @PlatformAdminOnly). */
export const CurrentAdmin = createParamDecorator(
  (_: unknown, context: ExecutionContext): AdminPrincipal => {
    const principal = context.switchToHttp().getRequest<Request>().principal;
    if (principal?.kind !== 'platform_admin') throw AppError.unauthenticated();
    return principal;
  },
);
