import { HttpException, HttpStatus } from '@nestjs/common';
import type { ErrorCode } from '@taxi/shared';

/**
 * The only way the API reports an expected problem to a client.
 * The message must be safe to show to an end user (no internals, no hints that help an attacker).
 */
export class AppError extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super({ code, message, details }, status);
  }

  static unauthenticated(message = 'Please log in.'): AppError {
    return new AppError(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', message);
  }

  static forbidden(message = 'You do not have permission to do this.'): AppError {
    return new AppError(HttpStatus.FORBIDDEN, 'FORBIDDEN', message);
  }

  /** Also used when a record belongs to another tenant: never reveal which of the two it is. */
  static notFound(message = 'Not found.'): AppError {
    return new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND', message);
  }
}
