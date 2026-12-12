import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { loadConfig } from '../src/config/env';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types';
import { createTestApp, type TestContext } from './helpers/test-app';

describe('Health API', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('GET /health returns status "ok" and a timestamp, nothing more', async () => {
    const response = await request(ctx.app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(Object.keys(response.body as object).sort()).toEqual(['status', 'timestamp']);
    expect(response.body).toMatchObject({ status: 'ok' });
    expect(Number.isNaN(Date.parse((response.body as { timestamp: string }).timestamp))).toBe(
      false,
    );
  });

  it('GET /health/ready checks the database and Redis', async () => {
    const response = await request(ctx.app.getHttpServer()).get('/api/v1/health/ready').expect(200);
    expect(response.body).toMatchObject({ status: 'ok' });
  });

  it('sends security headers (helmet) and a request id', async () => {
    const response = await request(ctx.app.getHttpServer()).get('/api/v1/health').expect(200);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-request-id']).toMatch(/^req_[0-9a-f]{32}$/);
  });

  it('ignores a request id sent by the client', async () => {
    const response = await request(ctx.app.getHttpServer())
      .get('/api/v1/health')
      .set('X-Request-Id', 'forged')
      .expect(200);
    expect(response.headers['x-request-id']).not.toBe('forged');
  });

  it('is only served under the versioned prefix; unknown API routes use the documented error shape', async () => {
    await request(ctx.app.getHttpServer()).get('/health').expect(404);
    const response = await request(ctx.app.getHttpServer())
      .get('/api/v1/no-such-route')
      .expect(404);
    expect(response.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Not found.',
        requestId: expect.stringMatching(/^req_/) as string,
      },
    });
  });

  it('publishes the OpenAPI document listing health and auth endpoints', async () => {
    const response = await request(ctx.app.getHttpServer()).get('/api/docs-json').expect(200);
    const paths = Object.keys((response.body as { paths: Record<string, unknown> }).paths);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/api/v1/health',
        '/api/v1/auth/login',
        '/api/v1/auth/refresh',
        '/api/v1/platform/auth/login',
        '/api/v1/platform/auth/totp/verify',
      ]),
    );
  });
});

describe('API docs when SWAGGER_ENABLED=false', () => {
  it('are not served', async () => {
    const config = loadConfig({ ...process.env, SWAGGER_ENABLED: 'false' });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(config)],
    }).compile();
    const app = moduleRef.createNestApplication<INestApplication<App>>({ logger: false });
    configureApp(app, config);
    await app.init();
    try {
      await request(app.getHttpServer()).get('/api/docs').expect(404);
    } finally {
      await app.close();
    }
  });
});
