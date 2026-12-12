import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { SKIP_CSRF } from '../auth/access.decorators';
import { COOKIES, readCookie } from '../auth/cookies';
import { safeEqual } from '../auth/crypto';
import { AppError } from '../common/app-error';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const CSRF_HEADER = 'x-csrf-token';

/**
 * Double-submit CSRF protection (06 §3, 07 §6): every state-changing request must send the header
 * X-CSRF-Token equal to the taxi_csrf cookie. Another website can make the browser send our cookies,
 * but it cannot read the cookie value to put it in the header. Applies to login too (login CSRF).
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE_METHODS.has(request.method)) return true;
    if (
      this.reflector.getAllAndOverride<boolean>(SKIP_CSRF, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return true;
    }
    const cookie = readCookie(request.cookies, COOKIES.csrf);
    const header = request.get(CSRF_HEADER);
    if (!cookie || !header || !safeEqual(cookie, header)) {
      throw new AppError(
        HttpStatus.FORBIDDEN,
        'CSRF_INVALID',
        'Your session form has expired. Please reload the page and try again.',
      );
    }
    return true;
  }
}
