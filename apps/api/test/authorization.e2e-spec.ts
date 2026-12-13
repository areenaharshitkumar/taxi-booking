import { Controller, Get } from '@nestjs/common';
import request from 'supertest';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import { PATH_METADATA } from '@nestjs/common/constants';
import {
  ALL_PERMISSION_KEYS,
  DEFAULT_ROLE_PERMISSIONS,
  type PermissionKey,
  SYSTEM_ROLE_KEYS,
  type SystemRoleKey,
} from '@taxi/shared';
import {
  ACCESS_RULE,
  Authenticated,
  PlatformAdminOnly,
  RequirePermissions,
} from '../src/auth/access.decorators';
import { DEMO_USERS } from '../src/seed/demo-data';
import {
  type Browser,
  clearRateLimits,
  createTestApp,
  loginAs,
  type TestContext,
} from './helpers/test-app';

const probePath = (permission: PermissionKey): string => `/api/v1/test-probe/${permission}`;

/**
 * TEST-ONLY controller: one GET route per permission, protected with @RequirePermissions(permission),
 * plus routes for "any logged-in user", "Super Admin only" and a route that forgot its access rule.
 * Real endpoints arrive in later phases; this proves the guard itself for every permission today.
 */
function buildProbeController(): new () => object {
  class ProbeController {
    @Get('authenticated-only')
    @Authenticated()
    authenticatedOnly() {
      return { ok: true };
    }

    @Get('platform-only')
    @PlatformAdminOnly()
    platformOnly() {
      return { ok: true };
    }

    /** Deliberately has NO access decorator: must be refused (deny by default). */
    @Get('forgot-to-protect')
    forgotToProtect() {
      return { leaked: true };
    }
  }
  for (const permission of ALL_PERMISSION_KEYS) {
    const name = `probe_${permission.replace(/\W/g, '_')}`;
    Object.defineProperty(ProbeController.prototype, name, {
      value: () => ({ ok: true, permission }),
      writable: true,
      configurable: true,
    });
    const descriptor = Object.getOwnPropertyDescriptor(ProbeController.prototype, name)!;
    Get(permission)(ProbeController.prototype, name, descriptor);
    RequirePermissions(permission)(ProbeController.prototype, name, descriptor);
  }
  Controller('test-probe')(ProbeController);
  return ProbeController;
}

const ProbeController = buildProbeController();

describe('Authorization (roles × permissions, deny by default)', () => {
  let ctx: TestContext;
  const browsers = {} as Record<SystemRoleKey, Browser>;

  beforeAll(async () => {
    ctx = await createTestApp({ controllers: [ProbeController] });
    for (const user of DEMO_USERS) browsers[user.role] = await loginAs(ctx, 'bareilly', user.local);
  });

  // ~300 requests come from one test address: reset the per-IP default limit (300/min) between tests.
  beforeEach(async () => {
    await clearRateLimits(ctx.redis);
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('every application route declares who may call it (except the test probe left open on purpose)', () => {
    const modules = ctx.app.get(ModulesContainer);
    const scanner = new MetadataScanner();
    const reflector = ctx.app.get(Reflector);
    const unprotected: string[] = [];
    const controllers = [...modules.values()].flatMap((module) => [...module.controllers.values()]);
    expect(controllers.length).toBeGreaterThanOrEqual(3);
    for (const wrapper of controllers) {
      const instance = wrapper.instance as object | undefined;
      if (!instance || wrapper.metatype === ProbeController) continue;
      const prototype = Object.getPrototypeOf(instance) as Record<string, unknown>;
      for (const method of scanner.getAllMethodNames(prototype)) {
        const handler = prototype[method] as () => unknown;
        if (Reflect.getMetadata(PATH_METADATA, handler) === undefined) continue; // not a route
        const rule = reflector.getAllAndOverride<unknown>(ACCESS_RULE, [
          handler,
          wrapper.metatype as () => unknown,
        ]);
        if (!rule) unprotected.push(`${wrapper.name}.${method}`);
      }
    }
    expect(unprotected).toEqual([]);
  });

  it('a route without an access rule is refused for everybody, even the Owner', async () => {
    const response = await browsers.owner.get('/api/v1/test-probe/forgot-to-protect').expect(403);
    expect(response.body).not.toHaveProperty('leaked');
  });

  describe.each(SYSTEM_ROLE_KEYS.map((role) => [role]))('role %s', (role) => {
    it.each(ALL_PERMISSION_KEYS.map((permission) => [permission]))(
      'permission %s',
      async (permission) => {
        const allowed = DEFAULT_ROLE_PERMISSIONS[role].includes(permission);
        await browsers[role].get(probePath(permission)).expect(allowed ? 200 : 403);
      },
    );
  });

  it('every role can reach "any logged-in user" routes; nobody logged out can', async () => {
    for (const role of SYSTEM_ROLE_KEYS) {
      await browsers[role].get('/api/v1/test-probe/authenticated-only').expect(200);
    }
    const anonymous = await loginAs(ctx, 'bareilly', 'owner');
    await anonymous.post('/api/v1/auth/logout').expect(204);
    await anonymous.get('/api/v1/test-probe/authenticated-only').expect(401);
    await anonymous.get(probePath('booking.read')).expect(401);
  });

  it('tenant users, even the Owner, can never reach Super Admin routes', async () => {
    // On a tenant host the Super Admin area does not exist at all (Phase 4: 404, not 401).
    await browsers.owner.get('/api/v1/test-probe/platform-only').expect(404);
    await browsers.owner.get('/api/v1/platform/auth/me').expect(404);
    // On the admin host a tenant cookie is simply not a Super Admin login.
    const ownerToken = browsers.owner.cookie('taxi_at', '/api/v1/x');
    expect(ownerToken).toBeDefined();
    await request(ctx.app.getHttpServer())
      .get('/api/v1/platform/auth/me')
      .set('Host', 'admin.localhost')
      .set('Cookie', `taxi_at=${ownerToken}`)
      .expect(401);
  });

  it('the Owner of company A has no permissions on company B (404, nothing revealed)', async () => {
    const owner = await loginAs(ctx, 'bareilly', 'owner');
    owner.host = 'demo2.localhost';
    await owner.get(probePath('booking.read')).expect(404);
  });

  it('a permission removed from a role takes effect on the very next request', async () => {
    const staff = await loginAs(ctx, 'bareilly', 'staff');
    await staff.get(probePath('booking.create')).expect(200);
    const role = await ctx.db.role.findUniqueOrThrow({
      where: { tenantId_key: { tenantId: ctx.seed.tenants.bareilly.id, key: 'booking_staff' } },
    });
    await ctx.db.rolePermission.delete({
      where: { roleId_permissionKey: { roleId: role.id, permissionKey: 'booking.create' } },
    });
    try {
      await staff.get(probePath('booking.create')).expect(403);
    } finally {
      await ctx.db.rolePermission.create({
        data: { tenantId: role.tenantId, roleId: role.id, permissionKey: 'booking.create' },
      });
    }
  });

  it('customers and drivers have only their self-service permission', () => {
    expect(DEFAULT_ROLE_PERMISSIONS.customer).toEqual(['customer_portal.access']);
    expect(DEFAULT_ROLE_PERMISSIONS.driver).toEqual(['driver_portal.access']);
    expect(DEFAULT_ROLE_PERMISSIONS.owner).not.toContain('customer_portal.access');
  });
});
