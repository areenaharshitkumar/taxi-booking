import { type DynamicModule, Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config/env';
import { MailModule } from '../mail/mail.module';
import { PrismaModule } from '../prisma/prisma.module';
import { RedisModule } from '../redis/redis.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { TenancyModule } from '../tenancy/tenancy.module';
import { PlatformQueueWorker } from './platform-queue';

/** Everything the worker process needs: databases, Redis, email, tenant context, audit, the jobs. No HTTP. */
@Module({})
export class WorkerModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: WorkerModule,
      global: true,
      imports: [
        PrismaModule,
        RedisModule,
        MailModule,
        TenancyModule,
        AuditModule,
        SubscriptionsModule,
      ],
      providers: [{ provide: APP_CONFIG, useValue: config }, PlatformQueueWorker],
      exports: [APP_CONFIG],
    };
  }
}
