import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AuditModule } from './audit/audit.service';
import { AccessGuard } from './auth/access.guard';
import { AuthModule } from './auth/auth.module';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { CompanyModule } from './company/company.module';
import { CustomersModule } from './customers/customers.module';
import { FleetModule } from './fleet/fleet.module';
import { APP_CONFIG, type AppConfig } from './config/env';
import { HealthModule } from './health/health.module';
import { MailModule } from './mail/mail.module';
import { PlansModule } from './plans/plans.module';
import { PlatformModule } from './platform/platform.module';
import { PricingModule } from './pricing/pricing.module';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { StaffModule } from './staff/staff.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { TenancyModule } from './tenancy/tenancy.module';
import { CsrfGuard } from './security/csrf.guard';
import { RateLimitGuard } from './security/rate-limit';

@Module({})
export class AppModule {
  /** Builds the root module with an already-validated configuration (injectable via APP_CONFIG). */
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [
        PrismaModule,
        RedisModule,
        MailModule,
        TenancyModule,
        AuditModule,
        PlansModule,
        AuthModule,
        PlatformModule,
        SubscriptionsModule,
        CompanyModule,
        StaffModule,
        CustomersModule,
        FleetModule,
        PricingModule,
        HealthModule,
      ],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        { provide: APP_FILTER, useClass: HttpExceptionFilter },
        // Before the guards, TenantContextMiddleware resolves the tenant of every request (ADR-0013).
        // Global guards run in this order for every route (06 §4):
        // rate limit → CSRF → access (deny by default, login, tenant match, permissions).
        { provide: APP_GUARD, useClass: RateLimitGuard },
        { provide: APP_GUARD, useClass: CsrfGuard },
        { provide: APP_GUARD, useExisting: AccessGuard },
      ],
      exports: [APP_CONFIG],
    };
  }
}
