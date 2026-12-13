import { RESERVED_SUBDOMAINS } from '@taxi/shared';
import { classifyHost, isValidTenantSlug, normalizeHost } from './host-rules';

const config = {
  PLATFORM_ADMIN_HOST: 'admin.localhost',
  API_HOSTS: ['localhost', '127.0.0.1'],
  TENANT_BASE_DOMAIN: 'localhost',
};

describe('host rules (which addresses are allowed, ADR-0013)', () => {
  it('normalizes case and a trailing dot', () => {
    expect(normalizeHost(' Bareilly.LOCALHOST. ')).toBe('bareilly.localhost');
    expect(normalizeHost(undefined)).toBe('');
  });

  it('recognizes the admin host and the API hosts exactly', () => {
    expect(classifyHost('admin.localhost', config)).toEqual({ kind: 'admin' });
    expect(classifyHost('ADMIN.localhost', config)).toEqual({ kind: 'admin' });
    expect(classifyHost('localhost', config)).toEqual({ kind: 'api' });
    expect(classifyHost('127.0.0.1', config)).toEqual({ kind: 'api' });
  });

  it('accepts one valid slug under the base domain as a tenant host', () => {
    expect(classifyHost('bareilly.localhost', config)).toEqual({
      kind: 'tenant',
      host: 'bareilly.localhost',
    });
    expect(classifyHost('demo-2.localhost', config)).toEqual({
      kind: 'tenant',
      host: 'demo-2.localhost',
    });
  });

  it('rejects reserved, nested, malformed and empty hosts', () => {
    for (const name of RESERVED_SUBDOMAINS) {
      if (name === 'admin') continue; // admin.localhost is the admin host itself
      expect(classifyHost(`${name}.localhost`, config).kind).toBe('rejected');
    }
    for (const host of [
      '',
      'a.b.localhost', // nested subdomain
      'ab.localhost', // too short for a slug
      '-bad.localhost',
      'bad-.localhost',
      'bad_slug.localhost',
      'bare illy.localhost',
      'bareilly.localhost:3000', // ports never reach here; a colon means something odd
      '[::1]',
      '..',
      'x'.repeat(64) + '.com',
    ]) {
      expect(classifyHost(host, config).kind).toBe('rejected');
    }
  });

  it('treats other well-formed hosts as possible custom domains (looked up, must be verified)', () => {
    expect(classifyHost('www.bareilly-cabs.example', config)).toEqual({
      kind: 'tenant',
      host: 'www.bareilly-cabs.example',
    });
  });

  it('works for a production-like base domain', () => {
    const prod = {
      PLATFORM_ADMIN_HOST: 'admin.taxiplatform.example',
      API_HOSTS: ['api.taxiplatform.example'],
      TENANT_BASE_DOMAIN: 'taxiplatform.example',
    };
    expect(classifyHost('bareilly.taxiplatform.example', prod).kind).toBe('tenant');
    expect(classifyHost('api.taxiplatform.example', prod).kind).toBe('api');
    expect(classifyHost('www.taxiplatform.example', prod).kind).toBe('rejected');
    expect(classifyHost('taxiplatform.example', prod).kind).toBe('rejected');
    expect(classifyHost('localhost', prod).kind).toBe('tenant'); // unknown → lookup → 404
  });

  it('slug rules match the database CHECK constraints', () => {
    expect(isValidTenantSlug('bareilly')).toBe(true);
    expect(isValidTenantSlug('www')).toBe(false);
    expect(isValidTenantSlug('a'.repeat(31))).toBe(false);
    expect(isValidTenantSlug('a'.repeat(30))).toBe(true);
  });
});
