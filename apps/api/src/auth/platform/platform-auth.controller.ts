import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppError } from '../../common/app-error';
import { clientInfo } from '../../common/request-context';
import {
  ApiZodBody,
  emailField,
  passwordField,
  totpCodeField,
  ZodValidationPipe,
} from '../../common/zod';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import { RATE_LIMITS, RateLimit } from '../../security/rate-limit';
import { CurrentAdmin, PlatformAdminOnly, Public } from '../access.decorators';
import { clearSessionCookies, COOKIES, readCookie, setSessionCookies } from '../cookies';
import type { AdminPrincipal } from '../principal';
import { type AdminLoginResult, PlatformAuthService } from './platform-auth.service';

const loginSchema = z.strictObject({ email: emailField, password: passwordField });
const challengeSchema = z.strictObject({ challengeId: z.uuid() });
const confirmSchema = z.strictObject({ challengeId: z.uuid(), code: totpCodeField });
const verifySchema = z
  .strictObject({
    challengeId: z.uuid(),
    code: totpCodeField.optional(),
    recoveryCode: z.string().trim().min(10).max(20).optional(),
  })
  .refine((v) => Boolean(v.code) !== Boolean(v.recoveryCode), {
    message: 'Send either the 6-digit code or a recovery code',
    path: ['code'],
  });
const passwordCodeSchema = z.strictObject({ password: passwordField, code: totpCodeField });

/** Super Admin login (06 §11, "platform"). Separate cookies and sessions from tenant users. */
@ApiTags('platform auth')
@ApiHeader({
  name: 'X-CSRF-Token',
  required: false,
  description: 'Required on POST: value from GET /auth/csrf',
})
@Controller('platform/auth')
export class PlatformAuthController {
  constructor(
    private readonly auth: PlatformAuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit(RATE_LIMITS.login)
  @ApiOperation({ summary: 'Step 1: email + password. Returns a challenge; no session yet.' })
  @ApiZodBody(loginSchema)
  async login(
    @Req() request: Request,
    @Body(new ZodValidationPipe(loginSchema)) body: z.output<typeof loginSchema>,
  ) {
    return { data: await this.auth.login(body.email, body.password, clientInfo(request)) };
  }

  @Post('totp/setup')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit(RATE_LIMITS.twoStep)
  @ApiOperation({ summary: 'First login only: get the authenticator secret and QR code.' })
  @ApiZodBody(challengeSchema)
  async setup(
    @Body(new ZodValidationPipe(challengeSchema)) body: z.output<typeof challengeSchema>,
  ) {
    return { data: await this.auth.startTotpSetup(body.challengeId) };
  }

  @Post('totp/confirm')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit(RATE_LIMITS.twoStep)
  @ApiOperation({
    summary: 'First login only: confirm with a code. Logs in and shows the recovery codes ONCE.',
  })
  @ApiZodBody(confirmSchema)
  async confirm(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body(new ZodValidationPipe(confirmSchema)) body: z.output<typeof confirmSchema>,
  ) {
    const result = await this.auth.confirmTotpSetup(
      body.challengeId,
      body.code,
      clientInfo(request),
    );
    this.setCookies(response, result);
    return {
      data: { admin: await this.auth.profile(result.adminId), recoveryCodes: result.recoveryCodes },
    };
  }

  @Post('totp/verify')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit(RATE_LIMITS.twoStep)
  @ApiOperation({
    summary: 'Step 2: the 6-digit code (or one recovery code). Creates the session.',
  })
  @ApiZodBody(verifySchema)
  async verify(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body(new ZodValidationPipe(verifySchema)) body: z.output<typeof verifySchema>,
  ) {
    const result = await this.auth.verifySecondStep(body.challengeId, body, clientInfo(request));
    this.setCookies(response, result);
    return {
      data: {
        admin: await this.auth.profile(result.adminId),
        recoveryCodesLeft: result.recoveryCodesLeft,
      },
    };
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit(RATE_LIMITS.refresh)
  @ApiOperation({
    summary: 'New session cookies from the refresh cookie (sessions end after 8 hours anyway).',
  })
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const token = readCookie(request.cookies, COOKIES.adminRefresh);
    if (!token) throw AppError.unauthenticated('Your session has ended. Please log in again.');
    try {
      this.setCookies(response, await this.auth.refresh(token, clientInfo(request)));
      return { data: { refreshed: true } };
    } catch (error) {
      clearSessionCookies(response, this.config, 'platform');
      throw error;
    }
  }

  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Log out.' })
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(readCookie(request.cookies, COOKIES.adminRefresh), clientInfo(request));
    clearSessionCookies(response, this.config, 'platform');
  }

  @Get('me')
  @PlatformAdminOnly()
  @ApiCookieAuth(COOKIES.adminAccess)
  @ApiOperation({ summary: 'The logged-in Super Admin.' })
  async me(@CurrentAdmin() admin: AdminPrincipal) {
    return { data: await this.auth.profile(admin.adminId) };
  }

  @Post('recovery-codes/regenerate')
  @PlatformAdminOnly()
  @HttpCode(HttpStatus.OK)
  @RateLimit(RATE_LIMITS.twoStep)
  @ApiCookieAuth(COOKIES.adminAccess)
  @ApiOperation({
    summary: 'New recovery codes (old ones stop working). Needs password + current code.',
  })
  @ApiZodBody(passwordCodeSchema)
  async regenerate(
    @Req() request: Request,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(passwordCodeSchema)) body: z.output<typeof passwordCodeSchema>,
  ) {
    const codes = await this.auth.regenerateRecoveryCodes(
      admin.adminId,
      body.password,
      body.code,
      clientInfo(request),
    );
    return { data: { recoveryCodes: codes } };
  }

  @Post('totp/reset')
  @PlatformAdminOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  @RateLimit(RATE_LIMITS.twoStep)
  @ApiCookieAuth(COOKIES.adminAccess)
  @ApiOperation({
    summary: 'Move 2-step login to a new phone: turns it off and logs out everywhere.',
  })
  @ApiZodBody(passwordCodeSchema)
  async resetTotp(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @CurrentAdmin() admin: AdminPrincipal,
    @Body(new ZodValidationPipe(passwordCodeSchema)) body: z.output<typeof passwordCodeSchema>,
  ): Promise<void> {
    await this.auth.resetTotp(admin.adminId, body.password, body.code, clientInfo(request));
    clearSessionCookies(response, this.config, 'platform');
  }

  private setCookies(response: Response, result: AdminLoginResult): void {
    setSessionCookies(response, this.config, 'platform', {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      refreshExpiresAt: result.refreshExpiresAt,
    });
  }
}
