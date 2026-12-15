import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { sha256 } from '../auth/crypto';
import { AppError } from '../common/app-error';
import { RedisService } from '../redis/redis.module';

export interface RateLimitRule {
  /** Name of the counter (endpoint group). */
  name: string;
  limit: number;
  windowSeconds: number;
  /** Count per client IP, and optionally also per email address in the request body. */
  by: readonly ('ip' | 'email')[];
}

/** Starting values from 06 §9 (tuned in Phase 13). */
export const RATE_LIMITS = {
  login: { name: 'login', limit: 5, windowSeconds: 60, by: ['ip'] },
  emailAction: { name: 'email-action', limit: 3, windowSeconds: 15 * 60, by: ['ip', 'email'] },
  tokenAction: { name: 'token-action', limit: 10, windowSeconds: 15 * 60, by: ['ip'] },
  refresh: { name: 'refresh', limit: 30, windowSeconds: 60, by: ['ip'] },
  twoStep: { name: 'two-step', limit: 5, windowSeconds: 60, by: ['ip'] },
  /** Logo uploads (Phase 6). */
  upload: { name: 'upload', limit: 20, windowSeconds: 10 * 60, by: ['ip'] },
  /** Staff invitations send emails (Phase 6); per IP, not per address (the inviter chooses the address). */
  invite: { name: 'invite', limit: 30, windowSeconds: 15 * 60, by: ['ip'] },
  default: { name: 'default', limit: 300, windowSeconds: 60, by: ['ip'] },
} satisfies Record<string, RateLimitRule>;

const RATE_LIMIT_RULE = 'taxi:rate-limit';
export const RateLimit = (rule: RateLimitRule): MethodDecorator =>
  SetMetadata(RATE_LIMIT_RULE, rule);

/** INCR + set the expiry on the first hit, atomically (works on Redis 6.2+). Returns [count, ttlMs]. */
const HIT_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return { count, redis.call('PTTL', KEYS[1]) }
`;

/**
 * Fixed-window rate limits kept in Redis, so they hold across several API processes (06 §9).
 * Every route gets the default limit; auth routes get stricter ones with @RateLimit.
 * If Redis is down the request fails (500) instead of silently running without limits.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const rule =
      this.reflector.get<RateLimitRule | undefined>(RATE_LIMIT_RULE, context.getHandler()) ??
      RATE_LIMITS.default;

    const keys: string[] = [];
    if (rule.by.includes('ip')) keys.push(`p:rl:${rule.name}:ip:${request.ip ?? 'unknown'}`);
    if (rule.by.includes('email')) {
      const email: unknown = (request.body as Record<string, unknown> | undefined)?.email;
      if (typeof email === 'string' && email.trim()) {
        keys.push(`p:rl:${rule.name}:email:${sha256(email.trim().toLowerCase())}`);
      }
    }

    let retryAfterMs = 0;
    for (const key of keys) {
      const [count, ttl] = (await this.redis.eval(
        HIT_SCRIPT,
        1,
        key,
        String(rule.windowSeconds * 1000),
      )) as [number, number];
      if (count > rule.limit) retryAfterMs = Math.max(retryAfterMs, ttl);
    }
    if (retryAfterMs > 0) {
      const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
      http.getResponse<Response>().setHeader('Retry-After', String(seconds));
      throw new AppError(
        HttpStatus.TOO_MANY_REQUESTS,
        'RATE_LIMITED',
        'Too many attempts. Please wait a little and try again.',
        { retryAfterSeconds: seconds },
      );
    }
    return true;
  }
}
