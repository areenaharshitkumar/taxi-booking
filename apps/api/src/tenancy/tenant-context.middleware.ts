import { Injectable, Logger, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../common/app-error';
import { runWithTenancy } from './tenant-context';
import { TenantResolverService } from './tenant-resolver.service';

const PLATFORM_PATH = /^\/api\/v\d+\/platform(\/|$)/;

/** Decoded URL path; a malformed escape (e.g. "%E0%A4") is checked in its raw form instead of crashing. */
function safeDecode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/**
 * Runs before every API route (after body parsing, before guards):
 *   1. resolves the tenant from the host / X-Tenant header (unknown or refused host → 404),
 *   2. keeps the Super Admin area off tenant sites (/api/v1/platform/* on a tenant host → 404),
 *   3. stores the result on the request and runs the rest of the request inside that tenant context,
 *      so TenantDb can scope every database transaction to it.
 */
@Injectable()
export class TenantContextMiddleware implements NestMiddleware {
  private readonly logger = new Logger('TenantContext');

  constructor(private readonly resolver: TenantResolverService) {}

  async use(request: Request, _response: Response, next: NextFunction): Promise<void> {
    const tenancy = await this.resolver.resolveRequest(request);
    // originalUrl, not path: inside a mounted middleware `path` is relative to the mount point.
    const fullPath = safeDecode((request.originalUrl ?? '').split('?')[0] ?? '');
    if (tenancy.hostKind === 'tenant' && PLATFORM_PATH.test(fullPath.toLowerCase())) {
      this.logger.warn(
        `Super Admin route requested on a tenant host (tenant ${tenancy.tenant?.id ?? '-'}) [${request.requestId ?? '-'}]`,
      );
      throw AppError.notFound();
    }
    request.tenancy = tenancy;
    runWithTenancy(tenancy, () => next());
  }
}
