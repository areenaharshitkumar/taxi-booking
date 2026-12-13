import { loadConfig } from '../../config/env';
import { AppError } from '../../common/app-error';
import { checkPasswordPolicy, PasswordService } from './password.service';

describe('password policy (NIST 800-63B style)', () => {
  it('accepts a long, uncommon password without forcing symbols', () => {
    expect(checkPasswordPolicy('correct horse battery staple')).toEqual([]);
    expect(checkPasswordPolicy('bareillytaxi4me')).toEqual([]);
  });

  it('requires 8 to 128 characters (counting characters, not bytes)', () => {
    expect(checkPasswordPolicy('Ab1!xyz')).toContain('TOO_SHORT');
    expect(checkPasswordPolicy('ñandú€€€')).not.toContain('TOO_SHORT'); // 8 characters
    expect(checkPasswordPolicy('a'.repeat(129))).toContain('TOO_LONG');
    expect(checkPasswordPolicy('a'.repeat(128))).not.toContain('TOO_LONG');
  });

  it('rejects common passwords from the offline list, ignoring case', () => {
    expect(checkPasswordPolicy('password')).toContain('TOO_COMMON');
    expect(checkPasswordPolicy('PassWord')).toContain('TOO_COMMON');
    expect(checkPasswordPolicy('12345678')).toContain('TOO_COMMON');
    expect(checkPasswordPolicy('qwertyuiop')).toContain('TOO_COMMON');
  });

  it("rejects passwords that are or contain the user's email name", () => {
    expect(
      checkPasswordPolicy('ramesh.kumar@example.test', { email: 'ramesh.kumar@example.test' }),
    ).toContain('CONTAINS_EMAIL');
    expect(
      checkPasswordPolicy('ramesh.kumar2027', { email: 'Ramesh.Kumar@example.test' }),
    ).toContain('CONTAINS_EMAIL');
    expect(
      checkPasswordPolicy('totally different', { email: 'ramesh.kumar@example.test' }),
    ).toEqual([]);
  });

  it('accepts the documented demo password (so the seed works)', () => {
    expect(
      checkPasswordPolicy('DevOnly-Taxi-2026!', { email: 'owner@demo-bareilly.test' }),
    ).toEqual([]);
  });
});

describe('PasswordService', () => {
  const service = new PasswordService(
    loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://u:p@127.0.0.1/db',
      PLATFORM_DATABASE_URL: 'postgresql://u:p@127.0.0.1/db',
      REDIS_URL: 'redis://127.0.0.1:6379/1',
      JWT_ACCESS_SECRET: 'x'.repeat(40),
      TOTP_ENCRYPTION_KEY: 'ab'.repeat(32),
    }),
  );

  it('hashes with argon2id, a different salt each time', async () => {
    const a = await service.hash('a fine password');
    const b = await service.hash('a fine password');
    expect(a).toMatch(/^\$argon2id\$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain('a fine password');
  });

  it('verifies the right password only, and never throws on a malformed hash', async () => {
    const hash = await service.hash('a fine password');
    await expect(service.verify(hash, 'a fine password')).resolves.toBe(true);
    await expect(service.verify(hash, 'a fine passworD')).resolves.toBe(false);
    await expect(service.verify('not-a-hash', 'anything')).resolves.toBe(false);
    await expect(service.verifyDummy('anything')).resolves.toBeUndefined();
  });

  it('throws PASSWORD_TOO_WEAK listing every problem', () => {
    try {
      service.assertAcceptable('password');
      throw new Error('expected an error');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const appError = error as AppError;
      expect(appError.code).toBe('PASSWORD_TOO_WEAK');
      expect(appError.getStatus()).toBe(400);
      expect(appError.details).toEqual({
        problems: [{ code: 'TOO_COMMON', message: expect.any(String) as string }],
      });
    }
  });
});
