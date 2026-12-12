import { type DynamicModule, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from './config/env';
import { HealthModule } from './health/health.module';

@Module({})
export class AppModule {
  /** Builds the root module with an already-validated configuration (injectable via APP_CONFIG). */
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      global: true,
      imports: [HealthModule],
      providers: [{ provide: APP_CONFIG, useValue: config }],
      exports: [APP_CONFIG],
    };
  }
}
