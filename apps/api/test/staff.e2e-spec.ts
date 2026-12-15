import type { RoleView, StaffListView, StaffMemberView } from '@taxi/shared';
import { DEMO_PASSWORD, demoEmail } from '../src/seed/demo-data';
import {
  Browser,
  clearRateLimits,
  createTestApp,
  loginAs,
  resetData,
  tenantHost,
  type TestContext,
} from './helpers/test-app';

type DataBody<T> = { data: T };
type ErrorBody = { error: { code: string; details?: Record<string, unknown> } };
const data = <T>(response: { body: unknown }) => (response.body as DataBody<T>).data;
const errorOf = (response: { body: unknown }) => (response.body as ErrorBody).error;

/** Phase 6: staff, the plan's staff limit, deactivation and role permissions (ADR-0015 §4–5). */
describe('Staff and roles (Phase 6)', () => {
  let ctx: TestContext;
  let owner: Browser;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
    await clearRateLimits(ctx.redis);
    owner = await loginAs(ctx, 'bareilly', 'owner');
  });

  afterAll(async () => {
    await ctx.close();
  });

  const list = async (browser: Browser = owner) =>
    data<StaffListView>(await browser.get('/api/v1/staff').expect(200));
  const roleId = async (key: string) =>
    data<RoleView[]>(await owner.get('/api/v1/roles').expect(200)).find((r) => r.key === key)!.id;
  const setRolePermissions = async (key: string, permissions: string[]) =>
    owner.put(`/api/v1/roles/${await roleId(key)}/permissions`, { permissions }).expect(200);
  const users = () => ctx.seed.tenants.bareilly.users;

  describe('list and invite (FR-OWN-04, Q-P6-1)', () => {
    it('lists Owner and staff with the staff limit; the Owner row and my own row cannot be acted on', async () => {
      const view = await list();
      expect(view.limit).toEqual({ max: 15, used: 3 });
      expect(view.staff.map((m) => m.role).sort()).toEqual(
        ['accountant', 'booking_staff', 'manager', 'owner'].sort(),
      );
      const me = view.staff.find((m) => m.isMe)!;
      expect(me).toEqual(expect.objectContaining({ role: 'owner', manageable: false }));
      expect(view.staff.find((m) => m.role === 'manager')!.manageable).toBe(true);
    });

    it('an invited person gets an email, counts towards the limit and can log in after accepting', async () => {
      const invited = await owner
        .post('/api/v1/staff', {
          name: 'Pooja Verma',
          email: 'Pooja@Demo-Bareilly.test',
          mobile: '98765 43210',
          role: 'booking_staff',
        })
        .expect(201);
      const member = data<{ member: StaffMemberView; emailSent: boolean }>(invited);
      expect(member.emailSent).toBe(true);
      expect(member.member).toEqual(
        expect.objectContaining({
          email: 'pooja@demo-bareilly.test',
          mobile: '+919876543210',
          status: 'INVITED',
          role: 'booking_staff',
        }),
      );
      expect((await list()).limit.used).toBe(4);
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      await browser
        .post('/api/v1/auth/accept-invite', {
          token: ctx.mail.tokenFor('pooja@demo-bareilly.test'),
          password: 'Desk-Cab-Secure-2026!',
        })
        .expect(200);
      await browser
        .post('/api/v1/auth/login', {
          email: 'pooja@demo-bareilly.test',
          password: 'Desk-Cab-Secure-2026!',
        })
        .expect(200);
    });

    it('refuses an email that already has an account here (staff or customer) and Owner invites', async () => {
      for (const local of ['manager', 'customer']) {
        const answer = await owner
          .post('/api/v1/staff', {
            name: 'Again',
            email: demoEmail('bareilly', local),
            role: 'manager',
          })
          .expect(409);
        expect(errorOf(answer).code).toBe('ALREADY_EXISTS');
      }
      await owner
        .post('/api/v1/staff', {
          name: 'Second Owner',
          email: 'x@demo-bareilly.test',
          role: 'owner',
        })
        .expect(400);
    });

    it('PLAN_LIMIT_REACHED when the limit is full (demo2 is on Lite: 1 staff, already 3)', async () => {
      const demo2 = await loginAs(ctx, 'demo2', 'owner');
      const refused = await demo2
        .post('/api/v1/staff', {
          name: 'One More',
          email: 'more@demo-two.test',
          role: 'accountant',
        })
        .expect(403);
      expect(errorOf(refused)).toEqual(
        expect.objectContaining({
          code: 'PLAN_LIMIT_REACHED',
          details: { limit: 'STAFF', max: 1, used: 3 },
        }),
      );
      // The Super Admin raises the limit for this company: it works at once.
      await ctx.db.tenantLimitOverride.create({
        data: {
          tenantId: ctx.seed.tenants.demo2.id,
          limitKey: 'STAFF',
          maxValue: 4,
          reason: 'test override',
        },
      });
      await demo2
        .post('/api/v1/staff', {
          name: 'One More',
          email: 'more@demo-two.test',
          role: 'accountant',
        })
        .expect(201);
    });

    it('two invitations at the same moment cannot pass the limit', async () => {
      await ctx.db.tenantLimitOverride.create({
        data: {
          tenantId: ctx.seed.tenants.bareilly.id,
          limitKey: 'STAFF',
          maxValue: 4,
          reason: 'test override',
        },
      });
      const answers = await Promise.all(
        ['a', 'b', 'c'].map((n) =>
          owner.post('/api/v1/staff', {
            name: `Parallel ${n}`,
            email: `parallel-${n}@demo-bareilly.test`,
            role: 'booking_staff',
          }),
        ),
      );
      expect(answers.map((a) => a.status).sort()).toEqual([201, 403, 403]);
      expect((await list()).limit).toEqual({ max: 4, used: 4 });
    });
  });

  describe('deactivate, reactivate, force logout (FR-OWN-04, FR-AUTH-08)', () => {
    it('deactivation logs the person out at once and they cannot log in; reactivation brings them back', async () => {
      const staff = await loginAs(ctx, 'bareilly', 'staff');
      await staff.get('/api/v1/auth/me').expect(200);
      const off = data<StaffMemberView>(
        await owner.post(`/api/v1/staff/${users().booking_staff}/deactivate`).expect(200),
      );
      expect(off.status).toBe('DISABLED');
      await staff.get('/api/v1/auth/me').expect(401);
      await clearRateLimits(ctx.redis);
      const again = await Browser.open(ctx, tenantHost('bareilly'));
      await again
        .post('/api/v1/auth/login', {
          email: demoEmail('bareilly', 'staff'),
          password: DEMO_PASSWORD,
        })
        .expect(401);
      expect((await list()).limit.used).toBe(2);
      expect(
        await ctx.db.auditLog.count({
          where: { action: 'staff.deactivated', entityId: users().booking_staff },
        }),
      ).toBe(1);

      const back = data<{ member: StaffMemberView; emailSent: boolean | null }>(
        await owner.post(`/api/v1/staff/${users().booking_staff}/reactivate`).expect(200),
      );
      expect(back).toEqual({
        member: expect.objectContaining({ status: 'ACTIVE' }) as unknown,
        emailSent: null,
      });
      await again
        .post('/api/v1/auth/login', {
          email: demoEmail('bareilly', 'staff'),
          password: DEMO_PASSWORD,
        })
        .expect(200);
    });

    it('a deactivated invitee gets a fresh invitation on reactivation; old links stop working', async () => {
      const invited = data<{ member: StaffMemberView }>(
        await owner
          .post('/api/v1/staff', {
            name: 'Ravi',
            email: 'ravi@demo-bareilly.test',
            role: 'accountant',
          })
          .expect(201),
      ).member;
      const oldToken = ctx.mail.tokenFor('ravi@demo-bareilly.test');
      await owner.post(`/api/v1/staff/${invited.id}/deactivate`).expect(200);
      const back = data<{ member: StaffMemberView; emailSent: boolean | null }>(
        await owner.post(`/api/v1/staff/${invited.id}/reactivate`).expect(200),
      );
      expect(back).toEqual({
        member: expect.objectContaining({ status: 'INVITED' }) as unknown,
        emailSent: true,
      });
      const newToken = ctx.mail.tokenFor('ravi@demo-bareilly.test');
      expect(newToken).not.toBe(oldToken);
      const browser = await Browser.open(ctx, tenantHost('bareilly'));
      await browser
        .post('/api/v1/auth/accept-invite', {
          token: oldToken,
          password: 'Night-Shift-Secure-2026!',
        })
        .expect(400);
      await owner.post(`/api/v1/staff/${invited.id}/resend-invite`).expect(200);
      await browser
        .post('/api/v1/auth/accept-invite', {
          token: ctx.mail.tokenFor('ravi@demo-bareilly.test'),
          password: 'Night-Shift-Secure-2026!',
        })
        .expect(200);
    });

    it('reactivation respects the staff limit', async () => {
      await owner.post(`/api/v1/staff/${users().accountant}/deactivate`).expect(200);
      await ctx.db.tenantLimitOverride.create({
        data: {
          tenantId: ctx.seed.tenants.bareilly.id,
          limitKey: 'STAFF',
          maxValue: 2,
          reason: 'test',
        },
      });
      const refused = await owner
        .post(`/api/v1/staff/${users().accountant}/reactivate`)
        .expect(403);
      expect(errorOf(refused).code).toBe('PLAN_LIMIT_REACHED');
    });

    it('force logout ends every session of the person', async () => {
      const staff = await loginAs(ctx, 'bareilly', 'staff');
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      const answer = data<{ sessionsEnded: number }>(
        await manager.post(`/api/v1/staff/${users().booking_staff}/force-logout`).expect(200),
      );
      expect(answer.sessionsEnded).toBe(1);
      await staff.get('/api/v1/auth/me').expect(401);
      expect(await ctx.db.auditLog.count({ where: { action: 'staff.force_logout' } })).toBe(1);
    });
  });

  describe('no one can raise their own power (FR-AUTH-11)', () => {
    it('nobody acts on themselves or on an Owner', async () => {
      await owner.post(`/api/v1/staff/${users().owner}/deactivate`).expect(403);
      await owner.patch(`/api/v1/staff/${users().owner}`, { role: 'manager' }).expect(403);
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      await manager.post(`/api/v1/staff/${users().owner}/deactivate`).expect(403);
      await manager.post(`/api/v1/staff/${users().owner}/force-logout`).expect(403);
      await manager.patch(`/api/v1/staff/${users().manager}`, { name: 'Me Myself' }).expect(403);
    });

    it('a booking staff member given staff.manage cannot create or touch someone with more rights', async () => {
      await setRolePermissions('booking_staff', [
        'staff.read',
        'staff.manage',
        'customer.read',
        'dashboard.read',
      ]);
      const staff = await loginAs(ctx, 'bareilly', 'staff');
      const refused = await staff
        .post('/api/v1/staff', {
          name: 'New Boss',
          email: 'boss@demo-bareilly.test',
          role: 'manager',
        })
        .expect(403);
      expect(errorOf(refused).code).toBe('FORBIDDEN');
      await staff.patch(`/api/v1/staff/${users().booking_staff}`, { role: 'manager' }).expect(403);
      await staff.post(`/api/v1/staff/${users().manager}/deactivate`).expect(403);
      // Same or fewer rights: allowed.
      await staff
        .post('/api/v1/staff', {
          name: 'Helper',
          email: 'helper@demo-bareilly.test',
          role: 'booking_staff',
        })
        .expect(201);
    });

    it('role change replaces the staff role and is audited; another company’s staff id is 404', async () => {
      const changed = data<StaffMemberView>(
        await owner
          .patch(`/api/v1/staff/${users().accountant}`, {
            role: 'manager',
            name: 'Promoted Accountant',
          })
          .expect(200),
      );
      expect(changed).toEqual(
        expect.objectContaining({ role: 'manager', name: 'Promoted Accountant' }),
      );
      const roles = await ctx.db.userRole.findMany({
        where: { userId: users().accountant },
        select: { role: { select: { key: true } } },
      });
      expect(roles.map((r) => r.role.key)).toEqual(['manager']);
      const entry = await ctx.db.auditLog.findFirstOrThrow({ where: { action: 'staff.updated' } });
      expect(entry.changes).toEqual({
        name: { from: 'Demo Accountant', to: 'Promoted Accountant' },
        role: { from: 'accountant', to: 'manager' },
      });
      const foreign = ctx.seed.tenants.demo2.users.manager;
      await owner.patch(`/api/v1/staff/${foreign}`, { name: 'Hijack' }).expect(404);
      await owner.post(`/api/v1/staff/${foreign}/deactivate`).expect(404);
      await owner.post(`/api/v1/staff/${users().customer}/deactivate`).expect(404);
    });
  });

  describe('role permissions (Q-P6-2)', () => {
    it('lists roles; only staff roles are editable; Owner-only permissions can never be granted', async () => {
      const roles = data<RoleView[]>(await owner.get('/api/v1/roles').expect(200));
      expect(roles.map((r) => [r.key, r.editable])).toEqual([
        ['owner', false],
        ['manager', true],
        ['booking_staff', true],
        ['accountant', true],
      ]);
      const manager = roles.find((r) => r.key === 'manager')!;
      for (const key of [
        'roles.manage',
        'payment_details.manage',
        'tax.manage',
        'customer.anonymise',
      ]) {
        expect(manager.permissions.find((p) => p.key === key)!.canGrant).toBe(false);
      }
      const ownerRole = roles.find((r) => r.key === 'owner')!;
      await owner.put(`/api/v1/roles/${ownerRole.id}/permissions`, { permissions: [] }).expect(403);
      await owner
        .put(`/api/v1/roles/${manager.id}/permissions`, { permissions: ['roles.manage'] })
        .expect(403);
      const managerUser = await loginAs(ctx, 'bareilly', 'manager');
      await managerUser
        .put(`/api/v1/roles/${manager.id}/permissions`, { permissions: [] })
        .expect(403);
    });

    it('a change works on the very next request, both ways', async () => {
      const staff = await loginAs(ctx, 'bareilly', 'staff');
      await staff.get('/api/v1/tenant/audit-logs').expect(403);
      const role = data<RoleView[]>(await owner.get('/api/v1/roles').expect(200)).find(
        (r) => r.key === 'booking_staff',
      )!;
      const current = role.permissions.filter((p) => p.granted).map((p) => p.key);
      await owner
        .put(`/api/v1/roles/${role.id}/permissions`, { permissions: [...current, 'audit.read'] })
        .expect(200);
      await staff.get('/api/v1/tenant/audit-logs').expect(200);
      await owner
        .put(`/api/v1/roles/${role.id}/permissions`, {
          permissions: current.filter((p) => p !== 'customer.read'),
        })
        .expect(200);
      await staff.get('/api/v1/tenant/audit-logs').expect(403);
      await staff.get('/api/v1/customers').expect(403);
      const entries = await ctx.db.auditLog.findMany({
        where: { action: 'role.permissions.updated' },
        orderBy: { createdAt: 'asc' },
      });
      expect(entries.map((e) => e.changes)).toEqual([
        { role: 'booking_staff', added: ['audit.read'], removed: [] },
        { role: 'booking_staff', added: [], removed: ['audit.read', 'customer.read'] },
      ]);
    });

    it('never beyond the plan: demo2 (Lite, no audit module) cannot switch on audit.read', async () => {
      const demo2 = await loginAs(ctx, 'demo2', 'owner');
      const roles = data<RoleView[]>(await demo2.get('/api/v1/roles').expect(200));
      const staffRole = roles.find((r) => r.key === 'booking_staff')!;
      const audit = staffRole.permissions.find((p) => p.key === 'audit.read')!;
      expect(audit).toEqual(expect.objectContaining({ inPlan: false, canGrant: false }));
      const current = staffRole.permissions.filter((p) => p.granted).map((p) => p.key);
      const refused = await demo2
        .put(`/api/v1/roles/${staffRole.id}/permissions`, {
          permissions: [...current, 'audit.read'],
        })
        .expect(403);
      expect(errorOf(refused)).toEqual(
        expect.objectContaining({
          code: 'MODULE_NOT_IN_PLAN',
          details: { permissions: ['audit.read'] },
        }),
      );
      // Another company's role id is invisible.
      const bareillyRole = await roleId('booking_staff');
      await demo2.put(`/api/v1/roles/${bareillyRole}/permissions`, { permissions: [] }).expect(404);
    });
  });
});
