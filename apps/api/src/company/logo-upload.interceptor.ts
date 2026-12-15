import {
  type CallHandler,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  type NestInterceptor,
  PayloadTooLargeException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { LOGO_MAX_BYTES } from '@taxi/shared';
import type { Observable } from 'rxjs';
import { AppError } from '../common/app-error';

/** The one uploaded file as multer gives it (kept in memory: at most 2 MB). */
export interface UploadedImage {
  buffer: Buffer;
  size: number;
}

/**
 * Reads one file from the multipart field "file", stopping at 2 MB while it is still uploading (07 §8).
 * Runs AFTER the guards, so only a logged-in user with the right permission can send a body at all.
 * Multer comes with @nestjs/platform-express (no new dependency).
 */
@Injectable()
export class LogoUploadInterceptor implements NestInterceptor {
  private readonly inner = new (FileInterceptor('file', {
    limits: { fileSize: LOGO_MAX_BYTES, files: 1, fields: 0, parts: 1 },
  }))();

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.inner.intercept(context, next);
    } catch (error) {
      if (error instanceof PayloadTooLargeException) {
        throw new AppError(
          HttpStatus.PAYLOAD_TOO_LARGE,
          'FILE_TOO_LARGE',
          'The file is larger than 2 MB. Please choose a smaller image.',
        );
      }
      throw error;
    }
  }
}
