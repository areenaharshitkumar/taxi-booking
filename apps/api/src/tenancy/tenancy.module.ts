import { Global, type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { FeatureFlagsService } from './feature-flags.service';
import { TenantController } from './tenant.controller';
import { TenantContextMiddleware } from './tenant-context.middleware';
import { TenantDb } from './tenant-db.service';
import { TenantResolverService } from './tenant-resolver.service';
import { TenantSettingsService } from './tenant-settings.service';

/**
 * Multi-tenant foundation (Phase 4, ADR-0013): tenant resolution for every request, the tenant context,
 * TenantDb (RLS-scoped database access), feature flags and the tenant's own settings API.
 */
@Global()
@Module({
  controllers: [TenantController],
  providers: [
    FeatureFlagsService,
    TenantContextMiddleware,
    TenantDb,
    TenantResolverService,
    TenantSettingsService,
  ],
  exports: [FeatureFlagsService, TenantDb, TenantResolverService],
})
export class TenancyModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Every API route. Body parsing happens before, guards after (06 §4 pipeline).
    consumer.apply(TenantContextMiddleware).forRoutes('{*splat}');
  }
}
