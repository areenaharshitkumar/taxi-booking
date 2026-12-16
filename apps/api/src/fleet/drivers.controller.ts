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
import { DriverPortalService } from './driver-portal.service';
import { DriversService } from './drivers.service';
import {
  createDriverSchema,
  driverListSchema,
  driverTripsSchema,
  inviteLoginSchema,
  leaveSchema,
  updateDriverSchema,
} from './fleet.schemas';

const tenantHeader = ApiHeader({
  name: TENANT_HEADER,
  required: false,
  description: 'Tenant slug when not using the tenant host, e.g. "bareilly"',
});

/** Drivers of the current company (FR-DRV-01…03, ADR-0016 §6–7). Another company's id → 404. */
@ApiTags('drivers')
@tenantHeader
@ApiCookieAuth(COOKIES.access)
@Controller('drivers')
export class DriversController {
  constructor(private readonly drivers: DriversService) {}

  @Get()
  @RequirePermissions('driver.read')
  @ApiOperation({ summary: 'Drivers (not deleted) with the plan’s driver limit.' })
  @ApiQuery({ name: 'status', required: false, enum: ['ACTIVE', 'ON_LEAVE', 'INACTIVE'] })
  @ApiQuery({ name: 'q', required: false, description: 'Name, mobile digits or licence number' })
  async list(
    @Query(new ZodValidationPipe(driverListSchema)) query: z.output<typeof driverListSchema>,
  ) {
    return { data: await this.drivers.list(query) };
  }

  @Get(':id')
  @RequirePermissions('driver.read')
  @ApiOperation({ summary: 'One driver.' })
  async get(@Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.drivers.get(id) };
  }

  @Post()
  @RequirePermissions('driver.manage')
  @ApiOperation({
    summary: 'Add a driver. ACTIVE and ON_LEAVE drivers count towards the plan’s limit.',
  })
  @ApiZodBody(createDriverSchema)
  async create(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(createDriverSchema)) body: z.output<typeof createDriverSchema>,
  ) {
    return { data: await this.drivers.create(user, body, clientInfo(request)) };
  }

  @Patch(':id')
  @RequirePermissions('driver.manage')
  @ApiOperation({
    summary:
      'Edit a driver or change the status (INACTIVE disables the login at once). Send `version` (updatedAt).',
  })
  @ApiZodBody(updateDriverSchema)
  async update(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateDriverSchema)) body: z.output<typeof updateDriverSchema>,
  ) {
    return { data: await this.drivers.update(user, id, body, clientInfo(request)) };
  }

  @Delete(':id')
  @RequirePermissions('driver.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a driver (hidden; a login is removed and logged out).' })
  async remove(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.drivers.remove(user, id, clientInfo(request));
  }

  @Post(':id/invite-login')
  @RequirePermissions('driver.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Invite the driver to log in by email (or send a pending invitation again). Needs the driver area in the plan.',
  })
  @ApiZodBody(inviteLoginSchema)
  async inviteLogin(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(inviteLoginSchema)) body: z.output<typeof inviteLoginSchema>,
  ) {
    return { data: await this.drivers.inviteLogin(user, id, body.email, clientInfo(request)) };
  }

  @Post(':id/remove-login')
  @RequirePermissions('driver.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'End the driver’s login (logged out at once; the email is free again).',
  })
  async removeLogin(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.drivers.removeLogin(user, id, clientInfo(request)) };
  }

  @Get(':id/unavailability')
  @RequirePermissions('driver.read')
  @ApiOperation({ summary: 'Leave entries of a driver, newest first.' })
  async leave(@Param('id', new ParseUUIDPipe()) id: string) {
    return { data: await this.drivers.leave(id) };
  }

  @Post(':id/unavailability')
  @RequirePermissions('driver.manage')
  @ApiOperation({
    summary: 'Add leave (whole days, both included). Overlapping leave of the same driver → 409.',
  })
  @ApiZodBody(leaveSchema)
  async addLeave(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(leaveSchema)) body: z.output<typeof leaveSchema>,
  ) {
    return { data: await this.drivers.addLeave(user, id, body, clientInfo(request)) };
  }
}

/** One leave entry by its own id (06 §11.5). */
@ApiTags('drivers')
@tenantHeader
@ApiCookieAuth(COOKIES.access)
@Controller('driver-unavailability')
export class DriverUnavailabilityController {
  constructor(private readonly drivers: DriversService) {}

  @Delete(':id')
  @RequirePermissions('driver.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a leave entry (the audit log keeps the dates).' })
  async remove(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    await this.drivers.removeLeave(user, id, clientInfo(request));
  }
}

/** The driver area (06 §11.4): the logged-in driver's own profile and trips only. */
@ApiTags('driver area')
@tenantHeader
@ApiCookieAuth(COOKIES.access)
@Controller('driver')
export class DriverPortalController {
  constructor(private readonly portal: DriverPortalService) {}

  @Get('me')
  @RequirePermissions('driver_portal.access')
  @ApiOperation({ summary: 'My driver profile and upcoming leave.' })
  async me(@CurrentUser() user: UserPrincipal) {
    return { data: await this.portal.me(user) };
  }

  @Get('trips')
  @RequirePermissions('driver_portal.access')
  @ApiOperation({ summary: 'My trips (empty until bookings exist, Phase 9).' })
  @ApiQuery({ name: 'scope', required: false, enum: ['upcoming', 'history'] })
  async trips(
    @CurrentUser() user: UserPrincipal,
    @Query(new ZodValidationPipe(driverTripsSchema)) query: z.output<typeof driverTripsSchema>,
  ) {
    return { data: await this.portal.trips(user, query.scope) };
  }
}
