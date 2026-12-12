import {
  base32Decode,
  base32Encode,
  decryptSecret,
  encryptSecret,
  generateRecoveryCode,
  generateTotpSecret,
  hotp,
  normalizeRecoveryCode,
  otpauthUrl,
  totpAt,
  totpStep,
  verifyTotp,
} from './totp';

const KEY = 'ab'.repeat(32);

describe('TOTP (RFC 6238)', () => {
  // RFC 6238 Appendix B test vectors for SHA-1, secret "12345678901234567890", 8 digits.
  const rfcSecret = Buffer.from('12345678901234567890', 'ascii');
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('matches the RFC test vector at %i seconds', (seconds, expected) => {
    expect(hotp(rfcSecret, totpStep(seconds * 1000), 8)).toBe(expected);
  });

  it('round-trips base32 (RFC 4648 example "foobar")', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar');
    expect(base32Decode('mzxw 6ytb oi======').toString()).toBe('foobar');
    expect(() => base32Decode('not-base32!')).toThrow();
  });

  it('generates 160-bit secrets that differ every time', () => {
    const a = generateTotpSecret();
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(a)).toHaveLength(20);
    expect(generateTotpSecret()).not.toBe(a);
  });

  it('accepts the current, previous and next 30-second code, and nothing further', () => {
    const secret = generateTotpSecret();
    const now = 1_800_000_000_000;
    expect(verifyTotp(secret, totpAt(secret, now), now)).toBe(totpStep(now));
    expect(verifyTotp(secret, totpAt(secret, now - 30_000), now)).toBe(totpStep(now) - 1n);
    expect(verifyTotp(secret, totpAt(secret, now + 30_000), now)).toBe(totpStep(now) + 1n);
    expect(verifyTotp(secret, totpAt(secret, now - 90_000), now)).toBeNull();
    expect(verifyTotp(secret, totpAt(secret, now + 90_000), now)).toBeNull();
  });

  it('rejects malformed codes', () => {
    const secret = generateTotpSecret();
    for (const bad of ['', '12345', '1234567', 'abcdef', '12 345']) {
      expect(verifyTotp(secret, bad, Date.now())).toBeNull();
    }
  });

  it('builds an otpauth:// link for authenticator apps', () => {
    const url = otpauthUrl('JBSWY3DPEHPK3PXP', 'admin@example.test', 'TaxiPlatform');
    expect(url).toBe(
      'otpauth://totp/TaxiPlatform%3Aadmin%40example.test?secret=JBSWY3DPEHPK3PXP&issuer=TaxiPlatform&algorithm=SHA1&digits=6&period=30',
    );
  });
});

describe('TOTP secret encryption (AES-256-GCM)', () => {
  it('decrypts what it encrypted, with a new IV every time', () => {
    const a = encryptSecret('JBSWY3DPEHPK3PXP', KEY);
    const b = encryptSecret('JBSWY3DPEHPK3PXP', KEY);
    expect(a).not.toBe(b);
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(decryptSecret(a, KEY)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('refuses a changed ciphertext or a wrong key', () => {
    const stored = encryptSecret('JBSWY3DPEHPK3PXP', KEY);
    const parts = stored.split(':');
    const data = Buffer.from(parts[3]!, 'base64');
    data[0] = data[0]! ^ 1;
    parts[3] = data.toString('base64');
    expect(() => decryptSecret(parts.join(':'), KEY)).toThrow();
    expect(() => decryptSecret(stored, 'cd'.repeat(32))).toThrow();
    expect(() => decryptSecret('v0:x:y:z', KEY)).toThrow(/unknown secret format/);
  });
});

describe('recovery codes', () => {
  it('look like "xxxxx-xxxxx" without ambiguous characters', () => {
    const codes = Array.from({ length: 50 }, generateRecoveryCode);
    for (const code of codes) expect(code).toMatch(/^[a-hjkmnp-z2-9]{5}-[a-hjkmnp-z2-9]{5}$/);
    expect(new Set(codes).size).toBe(50);
  });

  it('are accepted with or without dash, in any case', () => {
    expect(normalizeRecoveryCode(' ABCDE-fghjk ')).toBe('abcdefghjk');
    expect(normalizeRecoveryCode('abcde fghjk')).toBe('abcdefghjk');
  });
});
