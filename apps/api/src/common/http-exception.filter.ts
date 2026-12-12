import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ApiErrorBody, ErrorCode } from '@taxi/shared';
import type { Request, Response } from 'express';
import { AppError } from './app-error';

/** Codes for framework errors that were not raised as AppError (e.g. unknown route, bad JSON). */
const CODE_BY_STATUS: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_FAILED',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHENTICATED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'VALIDATION_FAILED',
  [HttpStatus.TOO_MANY_REQUESTS]: 'RATE_LIMITED',
};

const SAFE_MESSAGE_BY_STATUS: Partial<Record<number, string>> = {
  [HttpStatus.BAD_REQUEST]: 'The request is not valid.',
  [HttpStatus.NOT_FOUND]: 'Not found.',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'The request is too large.',
};

/**
 * Turns every error into the documented shape { error: { code, message, details?, requestId } }.
 * Stack traces and SQL never reach the client; unexpected errors are logged with the request id.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpError');

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const requestId = request.requestId;

    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: ApiErrorBody['error'];

    if (exception instanceof AppError) {
      status = exception.getStatus();
      body = { code: exception.code, message: exception.message, details: exception.details };
    } else if (exception instanceof HttpException && exception.getStatus() < 500) {
      status = exception.getStatus();
      body = {
        code: CODE_BY_STATUS[status] ?? 'VALIDATION_FAILED',
        message: SAFE_MESSAGE_BY_STATUS[status] ?? 'The request could not be processed.',
      };
    } else {
      this.logger.error(
        `Unexpected error on ${request.method} ${request.path} [${requestId ?? '-'}]`,
        exception instanceof Error ? exception.stack : String(exception),
      );
      body = { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' };
    }

    if (body.details === undefined) delete body.details;
    response.status(status).json({ error: { ...body, requestId } } satisfies ApiErrorBody);
  }
}
