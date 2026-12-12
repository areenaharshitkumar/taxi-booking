import { HttpStatus, type PipeTransform } from '@nestjs/common';
import { ApiBody } from '@nestjs/swagger';
import { z } from 'zod';
import { AppError } from './app-error';

/**
 * Validates a request body with a zod schema. Unknown fields are rejected (schemas use z.strictObject),
 * and every problem is listed per field: details.fields = [{ field, code, message }].
 */
export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    const result = this.schema.safeParse(value ?? {});
    if (result.success) return result.data;
    throw new AppError(
      HttpStatus.BAD_REQUEST,
      'VALIDATION_FAILED',
      'Please check the highlighted fields.',
      {
        fields: result.error.issues.map((issue) => ({
          field: issue.path.join('.') || '(body)',
          code: issue.code.toUpperCase(),
          message: issue.message,
        })),
      },
    );
  }
}

/** Documents a zod schema as the request body in Swagger. */
export function ApiZodBody(schema: z.ZodType): MethodDecorator {
  const jsonSchema = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  delete (jsonSchema as { $schema?: string }).$schema;
  return ApiBody({ schema: jsonSchema as Record<string, unknown> });
}

// ---- Reusable field rules ----

/** Emails are trimmed and stored lowercase (05 §1). */
export const emailField = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** Length only: the full password policy runs in PasswordService (it needs the common-password list). */
export const passwordField = z.string().min(1).max(128);

export const personName = z.string().trim().min(1).max(100);

/**
 * Mobile numbers are stored in E.164 (05 §1). A plain 10-digit Indian mobile (starting 6–9) gets +91;
 * other numbers must already start with + and the country code.
 */
export const mobileField = z
  .string()
  .trim()
  .transform((value) => value.replace(/[\s()-]/g, ''))
  .transform((value) => (/^[6-9]\d{9}$/.test(value) ? `+91${value}` : value))
  .pipe(
    z
      .string()
      .regex(/^\+[1-9]\d{7,14}$/, 'must be a mobile number like 98765 43210 or +91 98765 43210'),
  );

/** Opaque tokens from email links: URL-safe base64, 43 characters for 32 bytes. */
export const tokenField = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{20,128}$/, 'is not a valid link token');

/** A 6-digit authenticator code (spaces allowed, they are removed). */
export const totpCodeField = z
  .string()
  .transform((value) => value.replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'must be 6 digits'));
