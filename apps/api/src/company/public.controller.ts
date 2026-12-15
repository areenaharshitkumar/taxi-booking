import { Controller, Get, Param, Req, Res, StreamableFile } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../auth/access.decorators';
import { TENANT_HEADER, TenantResolverService } from '../tenancy/tenant-resolver.service';
import { parsePageSlug } from './company.controller';
import { CompanyService } from './company.service';
import { PagesService } from './pages.service';

/**
 * Public parts of a company's website that need no login: its logo and its policy pages (06 §11.1).
 * The company is always the one of the host; a suspended company answers 403 TENANT_SUSPENDED.
 */
@ApiTags('public')
@ApiHeader({
  name: TENANT_HEADER,
  required: false,
  description: 'Tenant slug when not using the tenant host, e.g. "bareilly"',
})
@Controller('public')
export class PublicController {
  constructor(
    private readonly tenants: TenantResolverService,
    private readonly company: CompanyService,
    private readonly pages: PagesService,
  ) {}

  @Get('logo/:file')
  @Public()
  @ApiOperation({
    summary: 'The company logo. Only the current logo of THIS company; any other name → 404.',
  })
  async logo(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('file') file: string,
  ): Promise<StreamableFile> {
    await this.tenants.requireActive(request);
    const logo = await this.company.openLogo(file);
    // 07 §8: exact type, no sniffing, shown inline, and no scripts even if opened directly.
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    // Each upload gets a new random name, so the file behind a name never changes.
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    response.setHeader('Vary', 'Host, X-Tenant');
    return new StreamableFile(logo.stream, {
      type: logo.contentType,
      length: logo.size,
      disposition: `inline; filename="logo.${logo.extension}"`,
    });
  }

  @Get('pages/:slug')
  @Public()
  @ApiOperation({ summary: 'A website page: terms, privacy, cancellation or about.' })
  async page(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('slug') slug: string,
  ) {
    await this.tenants.requireActive(request);
    response.setHeader('Cache-Control', 'public, max-age=60');
    response.setHeader('Vary', 'Host, X-Tenant');
    return { data: await this.pages.publicPage(parsePageSlug(slug)) };
  }
}
