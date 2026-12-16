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
import { CategoriesService } from './categories.service';
import {
  createCategorySchema,
  createDocumentSchema,
  createVehicleSchema,
  expiringSchema,
  updateCategorySchema,
  updateDocumentSchema,
  updateVehicleSchema,
  vehicleListSchema,
} from './fleet.schemas';
import { VehiclesService } from './vehicles.service';

const tenantHeader = ApiHeader({
  name: TENANT_HEADER,
  required: false,
  description: 'Tenant slug when not using the tenant host, e.g. "bareilly"',
});

/** Vehicle categories of the current company (FR-FLT-01, ADR-0016 §3). Another company's id → 404. */
@ApiTags('fleet')
@tenantHeader
@ApiCookieAuth(COOKIES.access)
@Controller('vehicle-categories')
export class VehicleCategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @RequirePermissions('fleet.read')
  @ApiOperation({ summary: 'Vehicle categories (not deleted), in display order.' })
  async list() {
    return { data: await this.categories.list() };
  }

  @Post()
  @RequirePermissions('fleet.manage')
  @ApiOperation({ summary: 'Add a vehicle category. Names are unique ignoring upper/lower case.' })
  @ApiZodBody(createCategorySchema)
  async create(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(createCategorySchema)) body: z.output<typeof createCategorySchema>,
  ) {
    return { data: await this.categories.create(user, body, clientInfo(request)) };
  }

  @Post('examples')
  @RequirePermissions('fleet.manage')
  @ApiOperation({
    summary:
      'Add four editable examples (Sedan, SUV, Innova, Tempo Traveller). Only while there are no categories.',
  })
  async examples(@Req() request: Request, @CurrentUser() user: UserPrincipal) {
    return { data: await this.categories.addExamples(user, clientInfo(request)) };
  }

  @Patch(':id')
  @RequirePermissions('fleet.manage')
  @ApiOperation({ summary: 'Edit a vehicle category.' })
  @ApiZodBody(updateCategorySchema)
  async update(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateCategorySchema)) body: z.output<typeof updateCategorySchema>,
  ) {
    return { data: await this.categories.update(user, id, body, clientInfo(request)) };
  }

  @Delete(':id')
  @RequirePermissions('fleet.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a category (409 while vehicles use it).' })
  async remove(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.categories.remove(user, id, clientInfo(request));
  }
}

/** Vehicles of the current company and their documents (FR-FLT-02…05, ADR-0016 §4–5). */
@ApiTags('fleet')
@tenantHeader
@ApiCookieAuth(COOKIES.access)
@Controller('vehicles')
export class VehiclesController {
  constructor(private readonly vehicles: VehiclesService) {}

  @Get()
  @RequirePermissions('fleet.read')
  @ApiOperation({ summary: 'Vehicles (not deleted) with the plan’s vehicle limit.' })
  @ApiQuery({ name: 'status', required: false, enum: ['ACTIVE', 'MAINTENANCE', 'INACTIVE'] })
  @ApiQuery({ name: 'categoryId', required: false })
  @ApiQuery({ name: 'q', required: false, description: 'Registration number or model' })
  async list(
    @Query(new ZodValidationPipe(vehicleListSchema)) query: z.output<typeof vehicleListSchema>,
  ) {
    return { data: await this.vehicles.list(query) };
  }

  @Get(':id')
  @RequirePermissions('fleet.read')
  @ApiOperation({ summary: 'One vehicle.' })
  async get(@Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.vehicles.get(id) };
  }

  @Post()
  @RequirePermissions('fleet.manage')
  @ApiOperation({
    summary: 'Add a vehicle. ACTIVE and MAINTENANCE vehicles count towards the plan’s limit.',
  })
  @ApiZodBody(createVehicleSchema)
  async create(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(createVehicleSchema)) body: z.output<typeof createVehicleSchema>,
  ) {
    return { data: await this.vehicles.create(user, body, clientInfo(request)) };
  }

  @Patch(':id')
  @RequirePermissions('fleet.manage')
  @ApiOperation({
    summary:
      'Edit a vehicle or change its status. Send `version` (its updatedAt) to avoid lost updates.',
  })
  @ApiZodBody(updateVehicleSchema)
  async update(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateVehicleSchema)) body: z.output<typeof updateVehicleSchema>,
  ) {
    return { data: await this.vehicles.update(user, id, body, clientInfo(request)) };
  }

  @Delete(':id')
  @RequirePermissions('fleet.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a vehicle (hidden; its registration number becomes free).' })
  async remove(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.vehicles.remove(user, id, clientInfo(request));
  }

  @Get(':id/documents')
  @RequirePermissions('fleet.read')
  @ApiOperation({ summary: 'Documents of a vehicle with their expiry state.' })
  async documents(@Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.vehicles.documents(id) };
  }

  @Post(':id/documents')
  @RequirePermissions('fleet.manage')
  @ApiOperation({
    summary: 'Add a document (RC, insurance, permit, fitness, PUC): one of each type.',
  })
  @ApiZodBody(createDocumentSchema)
  async addDocument(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(createDocumentSchema)) body: z.output<typeof createDocumentSchema>,
  ) {
    return { data: await this.vehicles.addDocument(user, id, body, clientInfo(request)) };
  }
}

/** One vehicle document by its own id (06 §11.5). */
@ApiTags('fleet')
@tenantHeader
@ApiCookieAuth(COOKIES.access)
@Controller('vehicle-documents')
export class VehicleDocumentsController {
  constructor(private readonly vehicles: VehiclesService) {}

  @Patch(':id')
  @RequirePermissions('fleet.manage')
  @ApiOperation({ summary: 'Edit a document, e.g. a renewal with a new expiry date.' })
  @ApiZodBody(updateDocumentSchema)
  async update(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateDocumentSchema)) body: z.output<typeof updateDocumentSchema>,
  ) {
    return { data: await this.vehicles.updateDocument(user, id, body, clientInfo(request)) };
  }

  @Delete(':id')
  @RequirePermissions('fleet.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a document (the audit log keeps the record).' })
  async remove(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.vehicles.removeDocument(user, id, clientInfo(request));
  }
}

/** The "expiring soon" list (FR-FLT-04, FR-DRV-02). */
@ApiTags('fleet')
@tenantHeader
@ApiCookieAuth(COOKIES.access)
@Controller('fleet')
export class FleetController {
  constructor(private readonly vehicles: VehiclesService) {}

  @Get('expiring')
  @RequirePermissions('fleet.read')
  @ApiOperation({
    summary:
      'Expired and soon-expiring vehicle documents (and driver licences with driver.read), oldest first.',
  })
  @ApiQuery({ name: 'days', required: false, description: '1–90, default 30' })
  async expiring(
    @CurrentUser() user: UserPrincipal,
    @Query(new ZodValidationPipe(expiringSchema)) query: z.output<typeof expiringSchema>,
  ) {
    return { data: await this.vehicles.expiring(user, query.days) };
  }
}
