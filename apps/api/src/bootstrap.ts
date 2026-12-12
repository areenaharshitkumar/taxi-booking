import { type INestApplication, VersioningType } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { API_PREFIX, API_VERSION } from '@taxi/shared';
import helmet from 'helmet';
import type { AppConfig } from './config/env';

/** Path of the Swagger UI (development only): http://localhost:4000/api/docs */
export const SWAGGER_PATH = `${API_PREFIX}/docs`;

/**
 * Applies the HTTP-level setup shared by the real server and the API tests,
 * so tests exercise exactly what runs in production.
 */
export function configureApp(app: INestApplication, config: AppConfig): void {
  app.use(helmet());
  app.enableCors({ origin: config.WEB_ORIGIN, credentials: true });

  // Every route becomes /api/v1/...
  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: API_VERSION });
  app.enableShutdownHooks();

  if (config.SWAGGER_ENABLED) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle(`${config.APP_NAME} API`)
        .setDescription('REST API v1. Development documentation (disabled in production).')
        .setVersion(API_VERSION)
        .build(),
    );
    SwaggerModule.setup(SWAGGER_PATH, app, document);
  }
}
