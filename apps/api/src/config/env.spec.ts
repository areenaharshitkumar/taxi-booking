import { InvalidConfigError, loadConfig } from './env';

describe('loadConfig (startup configuration validation)', () => {
  it('uses safe local defaults when nothing is set', () => {
    const config = loadConfig({});
    expect(config).toMatchObject({
      NODE_ENV: 'development',
      APP_NAME: 'TaxiPlatform',
      API_HOST: '127.0.0.1',
      API_PORT: 4000,
      WEB_ORIGIN: 'http://localhost:3000',
      SWAGGER_ENABLED: false,
    });
  });

  it('parses numbers and booleans from strings', () => {
    const config = loadConfig({ API_PORT: '4100', SWAGGER_ENABLED: 'true' });
    expect(config.API_PORT).toBe(4100);
    expect(config.SWAGGER_ENABLED).toBe(true);
  });

  it('rejects an invalid port and names the variable', () => {
    expect(() => loadConfig({ API_PORT: '99999' })).toThrow(InvalidConfigError);
    expect(() => loadConfig({ API_PORT: '99999' })).toThrow(/API_PORT/);
  });

  it('rejects ambiguous booleans such as "yes"', () => {
    expect(() => loadConfig({ SWAGGER_ENABLED: 'yes' })).toThrow(/SWAGGER_ENABLED/);
  });

  it('refuses public API docs in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', SWAGGER_ENABLED: 'true' })).toThrow(
      /SWAGGER_ENABLED: must be false in production/,
    );
  });

  it('never prints secret values in error messages', () => {
    const secret = 'super-secret-password';
    try {
      loadConfig({ DATABASE_URL: `mysql://user:${secret}@127.0.0.1/db` });
      throw new Error('expected loadConfig to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidConfigError);
      expect((error as Error).message).toContain('DATABASE_URL');
      expect((error as Error).message).not.toContain(secret);
    }
  });
});
