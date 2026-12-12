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

  it('accepts only well-formed link tokens and 6-digit codes', () => {
    expect(tokenField.safeParse('a'.repeat(43)).success).toBe(true);
    expect(tokenField.safeParse('../../etc/passwd').success).toBe(false);
    expect(totpCodeField.parse('123 456')).toBe('123456');
    expect(totpCodeField.safeParse('12345').success).toBe(false);
  });
});
