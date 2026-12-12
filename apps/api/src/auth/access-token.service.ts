import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { JwtService, TokenExpiredError } from '@nestjs/jwt';
import { AppError } from '../common/app-error';
import { APP_CONFIG, type AppConfig } from '../config/env';
import { ACCESS_TOKEN_TTL_SECONDS, type Audience } from './cookies';

const ISSUER = 'taxi-api';

export interface AccessClaims {
  /** user id or platform admin id */
  sub: string;
  /** session id: checked on every request, so logout works immediately */
  sid: string;
  /** tenant id (tenant users only) */
  tid?: string;
}

/** Short-lived (15 min) signed access tokens, HS256 with JWT_ACCESS_SECRET (ADR-0006). */
@Injectable()
export class AccessTokenService {
  private readonly jwt: JwtService;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.jwt = new JwtService({
      secret: config.JWT_ACCESS_SECRET,
      signOptions: { algorithm: 'HS256', issuer: ISSUER, expiresIn: ACCESS_TOKEN_TTL_SECONDS },
      verifyOptions: { algorithms: ['HS256'], issuer: ISSUER },
    });
  }

  sign(audience: Audience, claims: AccessClaims): Promise<string> {
    return this.jwt.signAsync({ ...claims }, { audience });
  }

  /** 401 TOKEN_EXPIRED (the web app then refreshes) or 401 UNAUTHENTICATED for anything else. */
  async verify(audience: Audience, token: string): Promise<AccessClaims> {
    try {
      const claims = await this.jwt.verifyAsync<AccessClaims & { aud: string }>(token, {
        audience,
      });
      if (typeof claims.sub !== 'string' || typeof claims.sid !== 'string')
        throw new Error('bad claims');
      if (audience === 'tenant' && typeof claims.tid !== 'string')
        throw new Error('missing tenant');
      return { sub: claims.sub, sid: claims.sid, tid: claims.tid };
    } catch (error) {
      if (error instanceof TokenExpiredError) {
        throw new AppError(
          HttpStatus.UNAUTHORIZED,
          'TOKEN_EXPIRED',
          'Your session needs refreshing.',
        );
      }
      throw AppError.unauthenticated();
    }
  }
}
