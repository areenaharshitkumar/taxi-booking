import { InvalidConfigError, loadConfig, webUrlForHost } from './env';

/** The variables that have no default. Values are fake and only valid inside this test. */
const required = {
  DATABASE_URL: 'postgresql://taxi_app:test-only@127.0.0.1:5432/taxi_test',
  PLATFORM_DATABASE_URL: 'postgresql://taxi_platform:test-only@127.0.0.1:5432/taxi_test',
  REDIS_URL: 'redis://:test-only@127.0.0.1:6379/1',
  JWT_ACCESS_SECRET: 'x'.repeat(40),
  TOTP_ENCRYPTION_KEY: 'ab'.repeat(32),
};

describe('loadConfig (startup configuration validation)', () => {
  it('uses safe local defaults for everything that is not a connection or a secret', () => {
    const config = loadConfig(required);
    expect(config).toMatchObject({
      NODE_ENV: 'development',
      APP_NAME: 'TaxiPlatform',
      API_HOST: '127.0.0.1',
      API_PORT: 4000,
      WEB_ORIGIN: 'http://localhost:3000',
      SWAGGER_ENABLED: false,
      COOKIE_SECURE: true,
      TENANT_BASE_DOMAIN: 'localhost',
      PLATFORM_ADMIN_HOST: 'admin.localhost',
      API_HOSTS: ['localhost', '127.0.0.1'],
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: 1025,
    });
  });

  it('refuses to start without the database, Redis and secrets, naming each one', () => {
    expect(() => loadConfig({})).toThrow(InvalidConfigError);
    try {
      loadConfig({});
    } catch (error) {
      const message = (error as Error).message;
      for (const name of Object.keys(required)) expect(message).toContain(`${name}: is missing`);
    }
  });

  it('parses numbers and booleans from strings', () => {
    const config = loadConfig({ ...required, API_PORT: '4100', SWAGGER_ENABLED: 'true' });
    expect(config.API_PORT).toBe(4100);
    expect(config.SWAGGER_ENABLED).toBe(true);
  });

  it('rejects an invalid port and names the variable', () => {
    expect(() => loadConfig({ ...required, API_PORT: '99999' })).toThrow(InvalidConfigError);
    expect(() => loadConfig({ ...required, API_PORT: '99999' })).toThrow(/API_PORT/);
  });

  it('reads API_HOSTS as a lowercase list and refuses tenant or admin hosts in it', () => {
    expect(
      loadConfig({ ...required, API_HOSTS: ' API.Example.com , localhost ' }).API_HOSTS,
    ).toEqual(['api.example.com', 'localhost']);
    expect(() => loadConfig({ ...required, API_HOSTS: 'bareilly.localhost' })).toThrow(
      /API_HOSTS: "bareilly.localhost" cannot be an API host/,
    );
    expect(() => loadConfig({ ...required, API_HOSTS: 'admin.localhost' })).toThrow(/API_HOSTS/);
    expect(() => loadConfig({ ...required, API_HOSTS: 'bad host!' })).toThrow(/API_HOSTS/);
  });

  it('rejects ambiguous booleans such as "yes"', () => {
    expect(() => loadConfig({ ...required, SWAGGER_ENABLED: 'yes' })).toThrow(/SWAGGER_ENABLED/);
  });

  it('refuses public API docs and insecure cookies in production', () => {
    expect(() =>
      loadConfig({ ...required, NODE_ENV: 'production', SWAGGER_ENABLED: 'true' }),
    ).toThrow(/SWAGGER_ENABLED: must be false in production/);
    expect(() =>
      loadConfig({ ...required, NODE_ENV: 'production', COOKIE_SECURE: 'false' }),
    ).toThrow(/COOKIE_SECURE: must be true in production/);
  });

  it('rejects a short JWT secret, a placeholder, and a malformed TOTP key', () => {
    expect(() => loadConfig({ ...required, JWT_ACCESS_SECRET: 'short' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
    expect(() =>
      loadConfig({ ...required, JWT_ACCESS_SECRET: `CHANGE_ME${'x'.repeat(40)}` }),
    ).toThrow(/CHANGE_ME placeholder/);
    expect(() => loadConfig({ ...required, TOTP_ENCRYPTION_KEY: 'zz'.repeat(32) })).toThrow(
      /TOTP_ENCRYPTION_KEY/,
    );
  });

  it('never prints secret values in error messages', () => {
    const secret = 'super-secret-password';
    try {
      loadConfig({ ...required, DATABASE_URL: `mysql://user:${secret}@127.0.0.1/db` });
      throw new Error('expected loadConfig to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidConfigError);
      expect((error as Error).message).toContain('DATABASE_URL');
      expect((error as Error).message).not.toContain(secret);
    }
  });

  it('builds website links for a tenant host with the scheme and port of WEB_ORIGIN', () => {
    const config = loadConfig({ ...required, WEB_ORIGIN: 'http://localhost:3000' });
    expect(webUrlForHost(config, 'bareilly.localhost')).toBe('http://bareilly.localhost:3000');
  });
});
