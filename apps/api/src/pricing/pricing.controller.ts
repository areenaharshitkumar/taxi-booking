import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { z } from 'zod';
import { CurrentUser, RequirePermissions } from '../auth/access.decorators';
import { COOKIES } from '../auth/cookies';
import type { UserPrincipal } from '../auth/principal';
import { clientInfo } from '../common/request-context';
import { ApiZodBody, ZodValidationPipe } from '../common/zod';
import { TENANT_HEADER } from '../tenancy/tenant-resolver.service';
import { PricingSettingsService, TaxConfigService } from './company-pricing.service';
import { PricingRulesService } from './pricing-rules.service';
import {
  calculateSchema,
  createRouteSchema,
  createRuleSchema,
  pricingSettingsSchema,
  routeListSchema,
  ruleUpdateSchema,
  ruleVersionSchema,
  taxConfigSchema,
  updateRouteSchema,
} from './pricing.schemas';
import { QuotesService } from './quotes.service';
import { RoutesService } from './routes.service';

const tenantHeader = ApiHeader({
  name: TENANT_HEADER,
  required: false,
  description: 'Tenant slug when not using the tenant host, e.g. "bareilly"',
});

/** Company-wide pricing settings (ADR-0017 §3). Every save is a new version. */
@ApiTags('pricing')
@tenantHeader
@ApiCookieAuth(COOKIES.access)
@Controller('pricing-settings')
export class PricingSettingsController {
  constructor(private readonly settings: PricingSettingsService) {}

  @Get()
  @RequirePermissions('pricing.read')
  @ApiOperation({ summary: 'Current company pricing settings and their history (newest first).' })
  async get() {
    return { data: await this.settings.overview() };
  }

  @Post('versions')
  @RequirePermissions('pricing.manage')
  @ApiOperation({
    summary:
      'Save the company pricing settings as a new version. Send basedOnVersionNo (409 STALE_UPDATE if outdated).',
  })
  @ApiZodBody(pricingSettingsSchema)
  async save(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(pricingSettingsSchema))
    body: z.output<typeof pricingSettingsSchema>,
  ) {
    return { data: await this.settings.addVersion(user, body, clientInfo(request)) };
  }
}

/** Prices per vehicle category and trip type (FR-PRC-01…03, ADR-0017 §4). Another company's id → 404. */
@ApiTags('pricing')
@tenantHeader
@ApiCookieAuth(COOKIES.access)
@Controller('pricing-rules')
export class PricingRulesController {
  constructor(private readonly rules: PricingRulesService) {}

  @Get()
  @RequirePermissions('pricing.read')
  @ApiOperation({ summary: 'Every vehicle category and every rule with its current rates.' })
  async list() {
    return { data: await this.rules.overview() };
  }

  @Get(':id')
  @RequirePermissions('pricing.read')
  @ApiOperation({ summary: 'One rule with all its versions (they never change).' })
  async get(@Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.rules.detail(id) };
  }

  @Post()
  @RequirePermissions('pricing.manage')
  @ApiOperation({
    summary:
      'Set prices for a category and trip type (version 1). Only the fields of the trip type; LOCAL needs packages.',
  })
  @ApiZodBody(createRuleSchema)
  async create(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(createRuleSchema)) body: z.output<typeof createRuleSchema>,
  ) {
    return { data: await this.rules.create(user, body, clientInfo(request)) };
  }

  @Post(':id/versions')
  @RequirePermissions('pricing.manage')
  @ApiOperation({
    summary:
      'Save new rates as the next version (applies to new quotes only). Send basedOnVersionNo (409 STALE_UPDATE).',
  })
  @ApiZodBody(ruleVersionSchema)
  async addVersion(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(ruleVersionSchema)) body: z.output<typeof ruleVersionSchema>,
  ) {
    return { data: await this.rules.addVersion(user, id, body, clientInfo(request)) };
  }

  @Patch(':id')
  @RequirePermissions('pricing.manage')
  @ApiOperation({
    summary: 'Switch a rule on or off (off: no quotes for that category and trip type).',
  })
  @ApiZodBody(ruleUpdateSchema)
  async update(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(ruleUpdateSchema)) body: z.output<typeof ruleUpdateSchema>,
  ) {
    return { data: await this.rules.setActive(user, id, body.isActive, clientInfo(request)) };
  }
}

/** GST settings (ADR-0017 §6): Owner only. A CA must verify them before GST is charged. */
@ApiTags('pricing')
@tenantHeader
@ApiCookieAuth(COOKIES.access)
@Controller('tax-config')
export class TaxConfigController {
  constructor(private readonly tax: TaxConfigService) {}

  @Get()
  @RequirePermissions('pricing.read')
  @ApiOperation({ summary: 'Current GST settings, their history and the company GSTIN.' })
  async get() {
    return { data: await this.tax.overview() };
  }

  @Post('versions')
  @RequirePermissions('tax.manage')
  @ApiOperation({
    summary:
      'Save GST settings as a new version (Owner only). Switching GST on needs the GSTIN in the company profile.',
  })
  @ApiZodBody(taxConfigSchema)
  async save(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(taxConfigSchema)) body: z.output<typeof taxConfigSchema>,
  ) {
    return { data: await this.tax.addVersion(user, body, clientInfo(request)) };
  }
}

/** The route table (FR-QTE-02, ADR-0017 §5). */
@ApiTags('pricing')
@tenantHeader
@ApiCookieAuth(COOKIES.access)
@Controller('routes')
export class RoutesController {
  constructor(private readonly routes: RoutesService) {}

  @Get()
  @RequirePermissions('route.read')
  @ApiOperation({ summary: 'Routes (not deleted), A–Z by "from" city. At most 1 000.' })
  @ApiQuery({ name: 'q', required: false, description: 'Part of a city name' })
  async list(
    @Query(new ZodValidationPipe(routeListSchema)) query: z.output<typeof routeListSchema>,
  ) {
    return { data: await this.routes.list(query.q) };
  }

  @Get(':id')
  @RequirePermissions('route.read')
  @ApiOperation({ summary: 'One route.' })
  async get(@Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.routes.get(id) };
  }

  @Post()
  @RequirePermissions('route.manage')
  @ApiOperation({
    summary:
      'Add a route (km, driving time, optional toll for ONE direction and parking per trip, empty-return override).',
  })
  @ApiZodBody(createRouteSchema)
  async create(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(createRouteSchema)) body: z.output<typeof createRouteSchema>,
  ) {
    return { data: await this.routes.create(user, body, clientInfo(request)) };
  }

  @Patch(':id')
  @RequirePermissions('route.manage')
  @ApiOperation({ summary: 'Edit a route. Send `version` (its updatedAt) to avoid lost updates.' })
  @ApiZodBody(updateRouteSchema)
  async update(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateRouteSchema)) body: z.output<typeof updateRouteSchema>,
  ) {
    return { data: await this.routes.update(user, id, body, clientInfo(request)) };
  }

  @Delete(':id')
  @RequirePermissions('route.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a route (hidden; quotes already made keep their snapshot).' })
  async remove(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.routes.remove(user, id, clientInfo(request));
  }
}

/** The staff fare calculator (ADR-0017 §9). Saving quotes comes in Phase 9. */
@ApiTags('quotes')
@tenantHeader
@ApiCookieAuth(COOKIES.access)
@Controller('quotes')
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @Post('calculate')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('quote.create', 'pricing.read')
  @ApiOperation({
    summary:
      'Preview an itemised fare (nothing is saved). Unknown route or missing prices → outcome QUOTE_ON_REQUEST.',
  })
  @ApiZodBody(calculateSchema)
  async calculate(
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(calculateSchema)) body: z.output<typeof calculateSchema>,
  ) {
    return { data: await this.quotes.calculate(user, body) };
  }
}
