import { type INestApplication, VersioningType } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { API_PREFIX, API_VERSION } from '@taxi/shared';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { COOKIES } from './auth/cookies';
import { requestIdMiddleware } from './common/request-context';
import type { AppConfig } from './config/env';
import { TENANT_HEADER } from './tenancy/tenant-resolver.service';

/** Path of the Swagger UI (development only): http://localhost:4000/api/docs */
export const SWAGGER_PATH = `${API_PREFIX}/docs`;

/**
 * Applies the HTTP-level setup shared by the real server and the API tests,
 * so tests exercise exactly what runs in production.
 */
export function configureApp(app: INestApplication, config: AppConfig): void {
  app.use(requestIdMiddleware);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: config.WEB_ORIGIN,
    credentials: true,
    allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'X-Tenant'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
  });

  // Every route becomes /api/v1/...
  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: API_VERSION });
  app.enableShutdownHooks();

  if (config.SWAGGER_ENABLED) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle(`${config.APP_NAME} API`)
        .setDescription(
          'REST API v1. Development documentation (disabled in production).\n\n' +
            'To try tenant login here: call GET /api/v1/auth/csrf, then click "Authorize" and enter the ' +
            'token as X-CSRF-Token and the tenant slug (e.g. bareilly) as X-Tenant.',
        )
        .setVersion(API_VERSION)
        .addApiKey({ type: 'apiKey', in: 'header', name: 'X-CSRF-Token' }, 'csrf')
        .addApiKey({ type: 'apiKey', in: 'header', name: TENANT_HEADER }, 'tenant')
        .addCookieAuth(COOKIES.access)
        .addCookieAuth(COOKIES.adminAccess)
        .addSecurityRequirements('csrf')
        .addSecurityRequirements('tenant')
        .build(),
    );
    SwaggerModule.setup(SWAGGER_PATH, app, document, {
      swaggerOptions: { persistAuthorization: true, withCredentials: true },
    });
  }
}
