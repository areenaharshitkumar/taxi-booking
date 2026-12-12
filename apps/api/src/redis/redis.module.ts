import { Global, Inject, Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { APP_CONFIG, type AppConfig } from '../config/env';

/**
 * Shared Redis connection (sessions cache, rate limits, login challenges).
 * Key prefixes (07 §3): "p:" for platform-wide data, "t:<tenantId>:" for tenant data.
 */
@Injectable()
export class RedisService extends Redis implements OnModuleDestroy {
  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    super(config.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableOfflineQueue: true,
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.status !== 'end') await this.quit();
  }
}

@Global()
@Module({ providers: [RedisService], exports: [RedisService] })
export class RedisModule {}
