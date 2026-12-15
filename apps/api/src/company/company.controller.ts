import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { PAGE_SLUGS, type PageSlugKey } from '@taxi/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import { CurrentUser, RequirePermissions } from '../auth/access.decorators';
import { COOKIES } from '../auth/cookies';
import type { UserPrincipal } from '../auth/principal';
import { AppError } from '../common/app-error';
import { clientInfo } from '../common/request-context';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { RATE_LIMITS, RateLimit } from '../security/rate-limit';
import { TENANT_HEADER } from '../tenancy/tenant-resolver.service';
import { pageSchema, paymentDetailsSchema, profileSchema, reviewedSchema } from './company.schemas';
import { CompanyService } from './company.service';
import { type UploadedImage, LogoUploadInterceptor } from './logo-upload.interceptor';
import { PagesService } from './pages.service';

/** "terms" → "TERMS"; anything else → 404. */
export function parsePageSlug(raw: string): PageSlugKey {
  const slug = raw.toUpperCase();
  if (!(PAGE_SLUGS as readonly string[]).includes(slug)) throw AppError.notFound();
  return slug as PageSlugKey;
}

/**
 * The company's own back office (Phase 6, ADR-0015): profile, logo, payment details, policy pages, setup
 * checklist and dashboard. Always the company of the request (host / X-Tenant, checked against the login).
 */
@ApiTags('company')
@ApiHeader({
  name: TENANT_HEADER,
  required: false,
  description: 'Tenant slug when not using the tenant host, e.g. "bareilly"',
})
@ApiCookieAuth(COOKIES.access)
@Controller('tenant')
export class CompanyController {
  constructor(
    private readonly company: CompanyService,
    private readonly pages: PagesService,
  ) {}

  @Get('profile')
  @RequirePermissions('company.read')
  @ApiOperation({ summary: 'Company names, GSTIN and web address.' })
  async profile() {
    return { data: await this.company.profile() };
  }

  @Patch('profile')
  @RequirePermissions('company.update')
  @ApiOperation({ summary: 'Change the display name, legal name or GSTIN.' })
  @ApiZodBody(profileSchema)
  async updateProfile(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(profileSchema)) body: z.output<typeof profileSchema>,
  ) {
    return { data: await this.company.updateProfile(user, body, clientInfo(request)) };
  }

  @Post('logo')
  @RequirePermissions('branding.update')
  @RateLimit(RATE_LIMITS.upload)
  @UseInterceptors(LogoUploadInterceptor)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
      required: ['file'],
    },
  })
  @ApiOperation({
    summary: 'Upload the company logo: PNG, JPG or WebP, at most 2 MB and 4000 × 4000 px.',
  })
  async uploadLogo(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @UploadedFile() file: UploadedImage | undefined,
  ) {
    if (!file?.buffer?.length) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'VALIDATION_FAILED',
        'Please choose an image file.',
        {
          fields: [{ field: 'file', code: 'REQUIRED', message: 'Please choose an image file.' }],
        },
      );
    }
    return { data: await this.company.setLogo(user, file.buffer, clientInfo(request)) };
  }

  @Delete('logo')
  @RequirePermissions('branding.update')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove the company logo.' })
  async removeLogo(@Req() request: Request, @CurrentUser() user: UserPrincipal): Promise<void> {
    await this.company.removeLogo(user, clientInfo(request));
  }

  @Get('payment-details')
  @RequirePermissions('company.read')
  @ApiOperation({ summary: 'UPI / bank details customers pay to (null = not set yet).' })
  async paymentDetails() {
    return { data: await this.company.paymentDetails() };
  }

  @Put('payment-details')
  @RequirePermissions('payment_details.manage')
  @ApiOperation({
    summary:
      'Owner only: set the UPI ID, bank details and what customers see. Audited; every Owner gets an email.',
  })
  @ApiZodBody(paymentDetailsSchema)
  async updatePaymentDetails(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(paymentDetailsSchema)) body: z.output<typeof paymentDetailsSchema>,
  ) {
    return { data: await this.company.updatePaymentDetails(user, body, clientInfo(request)) };
  }

  @Delete('payment-details')
  @RequirePermissions('payment_details.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Owner only: remove the payment details.' })
  async removePaymentDetails(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
  ): Promise<void> {
    await this.company.removePaymentDetails(user, clientInfo(request));
  }

  @Get('pages')
  @RequirePermissions('pages.manage')
  @ApiOperation({
    summary: 'Terms, Privacy, Cancellation and About pages (templates until saved).',
  })
  async listPages() {
    return { data: await this.pages.list() };
  }

  @Put('pages/:slug')
  @RequirePermissions('pages.manage')
  @ApiOperation({ summary: 'Save a page. Changing the text removes the "reviewed" mark.' })
  @ApiZodBody(pageSchema)
  async savePage(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(pageSchema)) body: z.output<typeof pageSchema>,
  ) {
    return {
      data: await this.pages.save(user, parsePageSlug(slug), body, clientInfo(request)),
    };
  }

  @Post('pages/:slug/reset')
  @RequirePermissions('pages.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Go back to the template text.' })
  async resetPage(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('slug') slug: string,
  ) {
    return { data: await this.pages.reset(user, parsePageSlug(slug), clientInfo(request)) };
  }

  @Post('pages/:slug/reviewed')
  @RequirePermissions('pages.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark (or unmark) the page as reviewed by a lawyer.' })
  @ApiZodBody(reviewedSchema)
  async reviewedPage(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('slug') slug: string,
    @Body(new ZodValidationPipe(reviewedSchema)) body: z.output<typeof reviewedSchema>,
  ) {
    return {
      data: await this.pages.setReviewed(
        user,
        parsePageSlug(slug),
        body.reviewed,
        clientInfo(request),
      ),
    };
  }

  @Get('setup-checklist')
  @RequirePermissions('company.read')
  @ApiOperation({ summary: 'First steps for a new company and which are done.' })
  async checklist() {
    return { data: await this.company.checklist() };
  }

  @Get('dashboard')
  @RequirePermissions('dashboard.read')
  @ApiOperation({ summary: 'Dashboard tiles (each one only if the user may see it).' })
  async dashboard(@CurrentUser() user: UserPrincipal) {
    return { data: await this.company.dashboard(user) };
  }
}
