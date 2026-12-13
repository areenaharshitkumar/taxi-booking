import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AppError } from '../common/app-error';
import { modulesNeededBy } from '../plans/access-rules';
import { PlanAccessService } from '../plans/plan-access.service';
import { TenantResolverService } from '../tenancy/tenant-resolver.service';
import { ACCESS_RULE, type AccessRule } from './access.decorators';
import { AccessTokenService } from './access-token.service';
import { COOKIES, readCookie } from './cookies';
import { RolesService } from './roles.service';
import { SessionService } from './session.service';

/**
 * The one place that decides whether a request may reach a route (06 §4 pipeline):
 *   no access rule → 403 (deny by default)
 *   token → valid signature and not expired → session still active
 *   tenant user: the tenant resolved from the host/X-Tenant (TenantContextMiddleware) must equal the tenant
 *     in the token (else 404, logged). The session and permission lookups then run in that tenant's
 *     RLS context, so even a forged match could not read another tenant's rows.
 *   Super Admin: never on a tenant host (404)
 *   plan: every module the route's permissions belong to must be in the company's plan
 *     (else 403 MODULE_NOT_IN_PLAN; core modules always pass; ADR-0014 §5)
 *   permissions: the user must have every permission the route requires (else 403)
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly logger = new Logger('AccessGuard');

  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: AccessTokenService,
    private readonly sessions: SessionService,
    private readonly tenants: TenantResolverService,
    private readonly roles: RolesService,
    private readonly plans: PlanAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const rule = this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_RULE, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!rule) {
      this.logger.error(`Route ${request.method} ${request.path} has no access rule; refused.`);
      throw AppError.forbidden();
    }
    if (rule.type === 'public') return true;

    if (rule.type === 'platform_admin') {
      if (request.tenancy?.hostKind === 'tenant') throw AppError.notFound();
      const token = readCookie(request.cookies, COOKIES.adminAccess);
      if (!token) throw AppError.unauthenticated();
      const claims = await this.tokens.verify('platform', token);
      const subject = { kind: 'platform_admin', adminId: claims.sub } as const;
      if (!(await this.sessions.isActive(claims.sid, subject))) throw AppError.unauthenticated();
      request.principal = { kind: 'platform_admin', adminId: claims.sub, sessionId: claims.sid };
      return true;
    }

    // Tenant user.
    const token = readCookie(request.cookies, COOKIES.access);
    if (!token) throw AppError.unauthenticated();
    const claims = await this.tokens.verify('tenant', token);
    const tenant = await this.tenants.requireActive(request);
    if (claims.tid !== tenant.id) {
      // A token from one taxi company used on another company's site: answer as if nothing is there.
      this.logger.warn(
        `Tenant mismatch: token tenant ${claims.tid} used on tenant ${tenant.id} [${request.requestId ?? '-'}]`,
      );
      throw AppError.notFound();
    }
    const subject = { kind: 'user', tenantId: tenant.id, userId: claims.sub } as const;
    if (!(await this.sessions.isActive(claims.sid, subject))) throw AppError.unauthenticated();

    if (rule.permissions.length > 0) {
      const needed = modulesNeededBy(rule.permissions);
      if (needed.length > 0) {
        const enabled = await this.plans.enabledModules();
        const missing = needed.find((module) => !enabled.has(module));
        if (missing) {
          throw new AppError(
            HttpStatus.FORBIDDEN,
            'MODULE_NOT_IN_PLAN',
            'This feature is not part of your plan.',
            { module: missing },
          );
        }
      }
      const granted = await this.roles.permissionsOf(tenant.id, claims.sub);
      if (!rule.permissions.every((permission) => granted.has(permission)))
        throw AppError.forbidden();
    }
    request.principal = {
      kind: 'user',
      userId: claims.sub,
      tenantId: tenant.id,
      sessionId: claims.sid,
    };
    return true;
  }
}
