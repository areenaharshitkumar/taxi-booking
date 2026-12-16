import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CUSTOMER_CONTACTS_FOR_DRIVER,
  DRIVER_CONTACT_MODES,
  DRIVER_CONTACT_VISIBILITIES,
  ROUNDING_MODES,
} from '@taxi/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { CurrentUser, Public, RequirePermissions } from '../auth/access.decorators';
import { COOKIES } from '../auth/cookies';
import type { UserPrincipal } from '../auth/principal';
import { Prisma } from '../generated/prisma/client';
import { clientInfo } from '../common/request-context';
import { ApiZodBody, emailField, mobileField, ZodValidationPipe } from '../common/zod';
import { TENANT_HEADER, TenantResolverService } from './tenant-resolver.service';
import { type SettingsActor, TenantSettingsService } from './tenant-settings.service';

const atLeastOne = (value: object) => Object.keys(value).length > 0;

const asActor = (user: UserPrincipal): SettingsActor & { kind: 'user' } => ({
  kind: 'user',
  userId: user.userId,
  tenantId: user.tenantId,
});
const NOTHING_TO_CHANGE = { message: 'Send at least one field to change' };

/** "20", "20.5", "20.50": up to 3 digits and 2 decimals, at most 100. Checked as a decimal, never a float. */
const percentField = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'must be a number like 20 or 20.50')
  .refine((value) => new Prisma.Decimal(value).lte(100), 'must be between 0 and 100');

const colourField = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'must be a colour like #1a73e8')
  .transform((value) => value.toLowerCase());

/** One line of text (no line breaks), trimmed. */
export const singleLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/[\r\n]/.test(value), 'must be a single line');

export const bookingSchema = z
  .strictObject({
    advancePercent: percentField,
    payLaterEnabled: z.boolean(),
    quoteValidityHours: z.number().int().min(1).max(720),
    minLeadTimeMinutes: z.number().int().min(0).max(10080),
    assignmentBufferMinutes: z.number().int().min(0).max(1440),
    roundingMode: z.enum(ROUNDING_MODES),
    driverContactVisibility: z.enum(DRIVER_CONTACT_VISIBILITIES),
    driverContactMode: z.enum(DRIVER_CONTACT_MODES),
    customerContactForDriver: z.enum(CUSTOMER_CONTACTS_FOR_DRIVER),
  })
  .partial()
  .refine(atLeastOne, NOTHING_TO_CHANGE);

export const brandingSchema = z
  .strictObject({
    primaryColor: colourField.nullable(),
    accentColor: colourField.nullable(),
    tagline: singleLine(120).nullable(),
  })
  .partial()
  .refine(atLeastOne, NOTHING_TO_CHANGE);

export const websiteSchema = z
  .strictObject({
    contactPhone: mobileField.nullable(),
    contactEmail: emailField.nullable(),
    contactAddress: z.string().trim().min(1).max(300).nullable(),
    heroHeading: singleLine(80).nullable(),
    heroSubtext: singleLine(200).nullable(),
  })
  .partial()
  .refine(atLeastOne, NOTHING_TO_CHANGE);

/**
 * The current tenant's own company settings (ADR-0013). The tenant is ALWAYS the one of the request
 * (host or X-Tenant, checked against the login token). Request bodies are strict: a "tenantId" field is
 * rejected, and query parameters are ignored.
 */
@ApiTags('tenant')
@ApiHeader({
  name: TENANT_HEADER,
  required: false,
  description: 'Tenant slug when not using the tenant host, e.g. "bareilly"',
})
@Controller('tenant')
export class TenantController {
  constructor(
    private readonly settings: TenantSettingsService,
    private readonly tenants: TenantResolverService,
  ) {}

  @Get('public-profile')
  @Public()
  @ApiOperation({ summary: 'Public branding, contact details and features of this taxi company.' })
  async publicProfile(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const tenant = await this.tenants.requireActive(request);
    // Shared caches must keep one copy per tenant (07 §3.3, T15).
    response.setHeader('Cache-Control', 'public, max-age=60');
    response.setHeader('Vary', 'Host, X-Tenant');
    return { data: await this.settings.publicProfile(tenant) };
  }

  @Get('settings')
  @RequirePermissions('settings.read')
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({ summary: 'Booking settings, branding, contact details and features.' })
  async view() {
    return { data: await this.settings.view() };
  }

  @Patch('settings')
  @RequirePermissions('settings.update')
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({
    summary: 'Change booking settings (advance %, pay later, quote validity, driver contact, ...).',
  })
  @ApiZodBody(bookingSchema)
  async updateBooking(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(bookingSchema)) body: z.output<typeof bookingSchema>,
  ) {
    return { data: await this.settings.updateBooking(asActor(user), body, clientInfo(request)) };
  }

  @Post('settings/confirm')
  @RequirePermissions('settings.update')
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({
    summary: 'Confirm the booking settings as they are (setup checklist step "booking settings").',
  })
  async confirmBooking(@Req() request: Request, @CurrentUser() user: UserPrincipal) {
    return { data: await this.settings.confirmBooking(asActor(user), clientInfo(request)) };
  }

  @Patch('branding')
  @RequirePermissions('branding.update')
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({ summary: 'Change brand colours and tagline (logo: POST /tenant/logo).' })
  @ApiZodBody(brandingSchema)
  async updateBranding(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(brandingSchema)) body: z.output<typeof brandingSchema>,
  ) {
    return { data: await this.settings.updateBranding(asActor(user), body, clientInfo(request)) };
  }

  @Patch('website')
  @RequirePermissions('website.update')
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({ summary: 'Change the contact details and hero text shown on the website.' })
  @ApiZodBody(websiteSchema)
  async updateWebsite(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(websiteSchema)) body: z.output<typeof websiteSchema>,
  ) {
    return { data: await this.settings.updateWebsite(asActor(user), body, clientInfo(request)) };
  }

  @Get('domains')
  @RequirePermissions('company.read')
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({ summary: 'Web addresses of this taxi company.' })
  async domains() {
    return { data: await this.settings.listDomains() };
  }

  @Get('domains/:id')
  @RequirePermissions('company.read')
  @ApiCookieAuth(COOKIES.access)
  @ApiOperation({
    summary: 'One web address of this taxi company (another company’s id gives 404).',
  })
  async domain(@Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.settings.getDomain(id) };
  }
}
