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
  Query,
  Req,
} from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { CurrentUser, RequirePermissions } from '../auth/access.decorators';
import { COOKIES } from '../auth/cookies';
import type { UserPrincipal } from '../auth/principal';
import { clientInfo } from '../common/request-context';
import { ApiZodBody, emailField, mobileField, personName, ZodValidationPipe } from '../common/zod';
import { TENANT_HEADER } from '../tenancy/tenant-resolver.service';
import { CustomersService } from './customers.service';

const notes = z.string().trim().min(1).max(1000);

const listSchema = z.strictObject({
  q: z.string().trim().min(2, 'type at least 2 characters').max(100).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const lookupSchema = z.strictObject({ mobile: mobileField });

const createSchema = z.strictObject({
  name: personName,
  mobile: mobileField,
  email: emailField.nullable().optional(),
  notes: notes.nullable().optional(),
});

const updateSchema = z
  .strictObject({
    name: personName,
    mobile: mobileField.nullable(),
    email: emailField.nullable(),
    notes: notes.nullable(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Send at least one field to change',
  });

const anonymiseSchema = z.strictObject({ reason: z.string().trim().min(5).max(500) });

/** Customers of the current company (06 §11.5, ADR-0015 §9). Another company's customer id → 404. */
@ApiTags('customers')
@ApiHeader({
  name: TENANT_HEADER,
  required: false,
  description: 'Tenant slug when not using the tenant host, e.g. "bareilly"',
})
@ApiCookieAuth(COOKIES.access)
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @RequirePermissions('customer.read')
  @ApiOperation({ summary: 'Customers, newest first. Search by name, email or mobile digits.' })
  @ApiQuery({ name: 'q', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false, description: '1–100, default 20' })
  async list(@Query(new ZodValidationPipe(listSchema)) query: z.output<typeof listSchema>) {
    return { data: await this.customers.list(query) };
  }

  @Get('lookup')
  @RequirePermissions('customer.read')
  @ApiOperation({ summary: 'Customers with this mobile number (duplicate warning).' })
  @ApiQuery({ name: 'mobile', required: true })
  async lookup(@Query(new ZodValidationPipe(lookupSchema)) query: z.output<typeof lookupSchema>) {
    return { data: await this.customers.lookup(query.mobile) };
  }

  @Get(':id')
  @RequirePermissions('customer.read')
  @ApiOperation({ summary: 'One customer.' })
  async get(@Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.customers.get(id) };
  }

  @Post()
  @RequirePermissions('customer.manage')
  @ApiOperation({ summary: 'Add a customer (e.g. a phone booking). Mobile is required.' })
  @ApiZodBody(createSchema)
  async create(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(createSchema)) body: z.output<typeof createSchema>,
  ) {
    return { data: await this.customers.create(user, body, clientInfo(request)) };
  }

  @Patch(':id')
  @RequirePermissions('customer.manage')
  @ApiOperation({ summary: 'Edit a customer (a registered customer’s email cannot be changed).' })
  @ApiZodBody(updateSchema)
  async update(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateSchema)) body: z.output<typeof updateSchema>,
  ) {
    return { data: await this.customers.update(user, id, body, clientInfo(request)) };
  }

  @Post(':id/anonymise')
  @RequirePermissions('customer.anonymise')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Owner only: remove the personal details on the customer’s request (cannot be undone).',
  })
  @ApiZodBody(anonymiseSchema)
  async anonymise(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(anonymiseSchema)) body: z.output<typeof anonymiseSchema>,
  ) {
    return { data: await this.customers.anonymise(user, id, body.reason, clientInfo(request)) };
  }
}
