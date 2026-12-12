import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { loadConfig } from '../src/config/env';

/** Starts the real app (same HTTP setup as production) in memory, without opening a port. */
async function createApp(env: NodeJS.ProcessEnv): Promise<INestApplication<App>> {
  const config = loadConfig({ NODE_ENV: 'test', ...env });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register(config)],
  }).compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  configureApp(app, config);
  await app.init();
  return app;
}

describe('Health API (GET /api/v1/health)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createApp({ SWAGGER_ENABLED: 'true' });
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns status "ok" and a timestamp, nothing more', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(Object.keys(response.body as object).sort()).toEqual(['status', 'timestamp']);
    expect(response.body).toMatchObject({ status: 'ok' });
    expect(Number.isNaN(Date.parse((response.body as { timestamp: string }).timestamp))).toBe(
      false,
    );
  });

  it('sends security headers (helmet)', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('is only served under the versioned prefix', async () => {
    await request(app.getHttpServer()).get('/health').expect(404);
  });

  it('publishes the OpenAPI document listing the health endpoint', async () => {
    const response = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
    const paths = Object.keys((response.body as { paths: Record<string, unknown> }).paths);
    expect(paths).toContain('/api/v1/health');
  });
});

describe('API docs when SWAGGER_ENABLED=false', () => {
  it('are not served', async () => {
    const app = await createApp({ SWAGGER_ENABLED: 'false' });
    try {
      await request(app.getHttpServer()).get('/api/docs').expect(404);
    } finally {
      await app.close();
    }
  });
});
