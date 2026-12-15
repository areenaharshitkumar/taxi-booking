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
  Put,
  Req,
} from '@nestjs/common';
import { ApiCookieAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ALL_PERMISSION_KEYS, STAFF_ROLE_KEYS } from '@taxi/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { CurrentUser, RequirePermissions } from '../auth/access.decorators';
import { COOKIES } from '../auth/cookies';
import type { UserPrincipal } from '../auth/principal';
import { clientInfo } from '../common/request-context';
import { ApiZodBody, emailField, mobileField, personName, ZodValidationPipe } from '../common/zod';
import { RATE_LIMITS, RateLimit } from '../security/rate-limit';
import { TENANT_HEADER } from '../tenancy/tenant-resolver.service';
import { RolePermissionsService } from './role-permissions.service';
import { StaffService } from './staff.service';

const inviteSchema = z.strictObject({
  name: personName,
  email: emailField,
  mobile: mobileField.nullable().optional(),
  role: z.enum(STAFF_ROLE_KEYS),
});

const updateSchema = z
  .strictObject({
    name: personName,
    mobile: mobileField.nullable(),
    role: z.enum(STAFF_ROLE_KEYS),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Send at least one field to change',
  });

const permissionsSchema = z.strictObject({
  permissions: z
    .array(z.enum(ALL_PERMISSION_KEYS as [string, ...string[]]))
    .max(ALL_PERMISSION_KEYS.length)
    .transform((list) => [...new Set(list)]),
});

/**
 * Staff and role permissions of the current company (06 §11.5, ADR-0015 §4–5). Owners and people with more
 * rights than the caller are never changed here; Owner-only permissions are never given to other roles.
 */
@ApiTags('staff')
@ApiHeader({
  name: TENANT_HEADER,
  required: false,
  description: 'Tenant slug when not using the tenant host, e.g. "bareilly"',
})
@ApiCookieAuth(COOKIES.access)
@Controller()
export class StaffController {
  constructor(
    private readonly staff: StaffService,
    private readonly roles: RolePermissionsService,
  ) {}

  @Get('staff')
  @RequirePermissions('staff.read')
  @ApiOperation({ summary: 'Owner and staff of this company, and the plan’s staff limit.' })
  async list(@CurrentUser() user: UserPrincipal) {
    return { data: await this.staff.list(user) };
  }

  @Post('staff')
  @RequirePermissions('staff.manage')
  @RateLimit(RATE_LIMITS.invite)
  @ApiOperation({
    summary: 'Invite a Manager, Booking staff or Accountant (within the plan’s staff limit).',
  })
  @ApiZodBody(inviteSchema)
  async invite(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Body(new ZodValidationPipe(inviteSchema)) body: z.output<typeof inviteSchema>,
  ) {
    return { data: await this.staff.invite(user, body, clientInfo(request)) };
  }

  @Patch('staff/:id')
  @RequirePermissions('staff.manage')
  @ApiOperation({ summary: 'Change name, mobile or role of a staff member.' })
  @ApiZodBody(updateSchema)
  async update(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(updateSchema)) body: z.output<typeof updateSchema>,
  ) {
    return { data: await this.staff.update(user, id, body, clientInfo(request)) };
  }

  @Post('staff/:id/deactivate')
  @RequirePermissions('staff.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deactivate (never delete): logged out everywhere at once.' })
  async deactivate(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.staff.deactivate(user, id, clientInfo(request)) };
  }

  @Post('staff/:id/reactivate')
  @RequirePermissions('staff.manage')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reactivate a deactivated staff member (within the staff limit).' })
  async reactivate(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.staff.reactivate(user, id, clientInfo(request)) };
  }

  @Post('staff/:id/resend-invite')
  @RequirePermissions('staff.manage')
  @RateLimit(RATE_LIMITS.invite)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send the invitation email again (new link).' })
  async resendInvite(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.staff.resendInvite(user, id, clientInfo(request)) };
  }

  @Post('staff/:id/force-logout')
  @RequirePermissions('sessions.force_logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Log a staff member out on every device.' })
  async forceLogout(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.staff.forceLogout(user, id, clientInfo(request)) };
  }

  @Get('roles')
  @RequirePermissions('staff.read')
  @ApiOperation({ summary: 'Roles and their permissions (what can be switched on or off).' })
  async roleList() {
    return { data: await this.roles.list() };
  }

  @Put('roles/:id/permissions')
  @RequirePermissions('roles.manage')
  @ApiOperation({
    summary: 'Owner only: set the permissions of Manager, Booking staff or Accountant.',
  })
  @ApiZodBody(permissionsSchema)
  async setPermissions(
    @Req() request: Request,
    @CurrentUser() user: UserPrincipal,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(permissionsSchema)) body: z.output<typeof permissionsSchema>,
  ) {
    return {
      data: await this.roles.update(
        user,
        id,
        body.permissions as (typeof ALL_PERMISSION_KEYS)[number][],
        clientInfo(request),
      ),
    };
  }
}
