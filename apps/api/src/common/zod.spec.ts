import { z } from 'zod';
import { AppError } from './app-error';
import { emailField, mobileField, tokenField, totpCodeField, ZodValidationPipe } from './zod';

describe('request validation', () => {
  const pipe = new ZodValidationPipe(
    z.strictObject({ email: emailField, mobile: mobileField.optional() }),
  );

  it('normalises emails to lowercase and mobiles to E.164', () => {
    expect(pipe.transform({ email: '  Ramesh@Example.TEST ', mobile: '98765 43210' })).toEqual({
      email: 'ramesh@example.test',
      mobile: '+919876543210',
    });
    expect(pipe.transform({ email: 'a@b.test', mobile: '+44 7700 900123' })).toEqual({
      email: 'a@b.test',
      mobile: '+447700900123',
    });
  });

  it('rejects unknown fields and lists every problem per field', () => {
    try {
      pipe.transform({ email: 'not-an-email', mobile: '12', role: 'owner' });
      throw new Error('expected an error');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const details = (error as AppError).details as { fields: { field: string }[] };
      expect((error as AppError).code).toBe('VALIDATION_FAILED');
      expect(details.fields.map((f) => f.field).sort()).toEqual(['(body)', 'email', 'mobile']);
    }
  });

  describe('Indian mobile rule: 10 digits, first digit 6, 7, 8 or 9', () => {
    it.each([
      ['9876543210', '+919876543210'],
      ['8123456789', '+918123456789'],
      ['7012345678', '+917012345678'],
      ['6000000000', '+916000000000'],
      ['98765 43210', '+919876543210'],
      ['98765-43210', '+919876543210'],
      ['+91 98765 43210', '+919876543210'],
      ['+916123456789', '+916123456789'],
    ])('accepts %s → %s', (input, stored) => {
      expect(mobileField.parse(input)).toBe(stored);
    });

    it.each([
      ['5123456789', 'starts with 5'],
      ['0123456789', 'starts with 0'],
      ['1234567890', 'starts with 1'],
      ['4987654321', 'starts with 4'],
      ['987654321', 'only 9 digits'],
      ['98765432101', '11 digits'],
      ['+91 51234 56789', '+91 but starts with 5'],
      ['+91 987654321', '+91 with 9 digits'],
      ['+9198765432101', '+91 with 11 digits'],
      ['98765abcde', 'letters'],
      ['', 'empty'],
    ])('rejects %s (%s) with a clear message', (input) => {
      const result = mobileField.safeParse(input);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toMatch(/start with 6, 7, 8 or 9/);
    });

    it('still accepts foreign numbers written with + and country code', () => {
      expect(mobileField.parse('+44 7700 900123')).toBe('+447700900123');
      expect(mobileField.safeParse('+0 12345678').success).toBe(false);
    });
  });

  it('accepts only well-formed link tokens and 6-digit codes', () => {
    expect(tokenField.safeParse('a'.repeat(43)).success).toBe(true);
    expect(tokenField.safeParse('../../etc/passwd').success).toBe(false);
    expect(totpCodeField.parse('123 456')).toBe('123456');
    expect(totpCodeField.safeParse('12345').success).toBe(false);
  });
});
