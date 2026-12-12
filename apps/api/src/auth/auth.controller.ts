import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppError } from '../common/app-error';
import { clientInfo } from '../common/request-context';
import {
  ApiZodBody,
  emailField,
  mobileField,
  passwordField,
  personName,
  tokenField,
  ZodValidationPipe,
} from '../common/zod';
import { APP_CONFIG, type AppConfig } from '../config/env';
import { RATE_LIMITS, RateLimit } from '../security/rate-limit';
import { TENANT_HEADER, TenantResolverService } from '../tenancy/tenant-resolver.service';
import { Authenticated, CurrentUser, Public } from './access.decorators';
import { AuthService, type LoginResult } from './auth.service';
import {
  clearSessionCookies,
  COOKIES,
  readCookie,
  setCsrfCookie,
  setSessionCookies,
} from './cookies';
import { generateToken } from './crypto';
import type { UserPrincipal } from './principal';

const loginSchema = z.strictObject({ email: emailField, password: passwordField });
const registerSchema = z.strictObject({
  name: personName,
  email: emailField,
  mobile: mobileField.optional(),
  password: passwordField,
});
const emailSchema = z.strictObject({ email: emailField });
const tokenSchema = z.strictObject({ token: tokenField });
const tokenPasswordSchema = z.strictObject({ token: tokenField, password: passwordField });

const ACCEPTED_MESSAGE =
  'If this email can be used, we have sent a message to it. Please check your inbox.';

/**
 * Login and account endpoints for tenant users (06 §11.2). The tenant comes from the host
 * (bareilly.localhost) or the X-Tenant header; tokens are only ever sent as httpOnly cookies.
 */
@ApiTags('auth')
@ApiHeader({
  name: TENANT_HEADER,
  required: false,
  description: 'Tenant slug when not using the tenant host, e.g. "bareilly"',
})
@ApiHeader({
  name: 'X-CSRF-Token',
  required: false,
  description: 'Required on POST/DELETE: value from GET /auth/csrf',
})
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tenants: TenantResolverService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('csrf')
  @Public()
  @ApiOperation({
    summary: 'Get a CSRF token (also set as the taxi_csrf cookie). Send it as X-CSRF-Token.',
  })
  csrf(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const token = readCookie(request.cookies, COOKIES.csrf) ?? generateToken();
    setCsrfCookie(response, this.config, token);
    return { data: { csrfToken: token } };
  }

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit(RATE_LIMITS.login)
  @ApiOperation({ summary: 'Log in with email and password. Sets the session cookies.' })
  @ApiZodBody(loginSchema)
  async login(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body(new ZodValidationPipe(loginSchema)) body: z.output<typeof loginSchema>,
  ) {
    const tenant = await this.tenants.requireActive(request);
    const result = await this.auth.login(tenant, body.email, body.password, clientInfo(request));
    this.setCookies(response, result);
    return { data: await this.auth.profile(tenant, result.userId) };
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit(RATE_LIMITS.refresh)
  @ApiOperation({
    summary:
      'Exchange the refresh cookie for new session cookies (the old refresh token stops working).',
  })
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const tenant = await this.tenants.requireActive(request);
    const token = readCookie(request.cookies, COOKIES.refresh);
    if (!token) throw AppError.unauthenticated('Your session has ended. Please log in again.');
    try {
      const result = await this.auth.refresh(tenant, token, clientInfo(request));
      this.setCookies(response, result);
      return { data: { refreshed: true } };
    } catch (error) {
      clearSessionCookies(response, this.config, 'tenant');
      throw error;
    }
  }

  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Log out on this device.' })
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const tenant = await this.tenants.requireActive(request);
    await this.auth.logout(
      tenant,
      readCookie(request.cookies, COOKIES.refresh),
      clientInfo(request),
    );
    clearSessionCookies(response, this.config, 'tenant');
  }

  @Post('logout-all')
  @Authenticated()
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({ summary: 'Log out on every device.' })
  async logoutAll(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @CurrentUser() user: UserPrincipal,
  ) {
    const count = await this.auth.logoutAll(user, clientInfo(request));
    clearSessionCookies(response, this.config, 'tenant');
    return { data: { sessionsEnded: count } };
  }

  @Get('me')
  @Authenticated()
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({ summary: 'The logged-in user, their roles and permissions.' })
  async me(@Req() request: Request, @CurrentUser() user: UserPrincipal) {
    const tenant = await this.tenants.requireActive(request);
    return { data: await this.auth.profile(tenant, user.userId) };
  }

  @Get('sessions')
  @Authenticated()
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({ summary: 'Devices where I am logged in.' })
  async sessions(@CurrentUser() user: UserPrincipal) {
    return { data: await this.auth.listSessions(user) };
  }

  @Delete('sessions/:id')
  @Authenticated()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({ summary: 'Log out one of my devices.' })
  async revokeSession(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<void> {
    await this.auth.revokeOwnSession(user, id, clientInfo(request));
  }

  @Post('register')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimit(RATE_LIMITS.emailAction)
  @ApiOperation({ summary: 'Customer self-registration. Sends an email verification link.' })
  @ApiZodBody(registerSchema)
  async register(
    @Req() request: Request,
    @Body(new ZodValidationPipe(registerSchema)) body: z.output<typeof registerSchema>,
  ) {
    const tenant = await this.tenants.requireActive(request);
    await this.auth.register(tenant, body, clientInfo(request));
    return { data: { message: ACCEPTED_MESSAGE } };
  }

  @Post('verify-email')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit(RATE_LIMITS.tokenAction)
  @ApiOperation({ summary: 'Confirm an email address with the token from the email link.' })
  @ApiZodBody(tokenSchema)
  async verifyEmail(
    @Req() request: Request,
    @Body(new ZodValidationPipe(tokenSchema)) body: z.output<typeof tokenSchema>,
  ) {
    const tenant = await this.tenants.requireActive(request);
    await this.auth.verifyEmail(tenant, body.token, clientInfo(request));
    return { data: { verified: true } };
  }

  @Post('resend-verification')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimit(RATE_LIMITS.emailAction)
  @ApiOperation({ summary: 'Send the email verification link again.' })
  @ApiZodBody(emailSchema)
  async resendVerification(
    @Req() request: Request,
    @Body(new ZodValidationPipe(emailSchema)) body: z.output<typeof emailSchema>,
  ) {
    const tenant = await this.tenants.requireActive(request);
    await this.auth.resendVerification(tenant, body.email, clientInfo(request));
    return { data: { message: ACCEPTED_MESSAGE } };
  }

  @Post('forgot-password')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @RateLimit(RATE_LIMITS.emailAction)
  @ApiOperation({
    summary: 'Email a password reset link (same answer whether or not the account exists).',
  })
  @ApiZodBody(emailSchema)
  async forgotPassword(
    @Req() request: Request,
    @Body(new ZodValidationPipe(emailSchema)) body: z.output<typeof emailSchema>,
  ) {
    const tenant = await this.tenants.requireActive(request);
    await this.auth.forgotPassword(tenant, body.email, clientInfo(request));
    return { data: { message: ACCEPTED_MESSAGE } };
  }

  @Post('reset-password')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit(RATE_LIMITS.tokenAction)
  @ApiOperation({
    summary: 'Set a new password with the token from the reset email. Logs out all devices.',
  })
  @ApiZodBody(tokenPasswordSchema)
  async resetPassword(
    @Req() request: Request,
    @Body(new ZodValidationPipe(tokenPasswordSchema)) body: z.output<typeof tokenPasswordSchema>,
  ) {
    const tenant = await this.tenants.requireActive(request);
    await this.auth.resetPassword(tenant, body.token, body.password, clientInfo(request));
    return { data: { passwordChanged: true } };
  }

  @Post('accept-invite')
  @Public()
  @HttpCode(HttpStatus.OK)
  @RateLimit(RATE_LIMITS.tokenAction)
  @ApiOperation({ summary: 'Invited staff/driver/owner chooses a password.' })
  @ApiZodBody(tokenPasswordSchema)
  async acceptInvite(
    @Req() request: Request,
    @Body(new ZodValidationPipe(tokenPasswordSchema)) body: z.output<typeof tokenPasswordSchema>,
  ) {
    const tenant = await this.tenants.requireActive(request);
    await this.auth.acceptInvite(tenant, body.token, body.password, clientInfo(request));
    return { data: { accountActivated: true } };
  }

  @Post('otp/request')
  @Public()
  @ApiOperation({ summary: 'Mobile OTP login: Coming soon (returns 501 NOT_ENABLED).' })
  otpRequest(): never {
    throw new AppError(
      HttpStatus.NOT_IMPLEMENTED,
      'NOT_ENABLED',
      'Login with a mobile OTP is coming soon. Please log in with your email and password.',
    );
  }

  private setCookies(response: Response, result: LoginResult): void {
    setSessionCookies(response, this.config, 'tenant', {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      refreshExpiresAt: result.refreshExpiresAt,
    });
  }
}
