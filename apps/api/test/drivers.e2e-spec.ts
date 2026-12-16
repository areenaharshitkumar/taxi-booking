import type {
  DriverLeaveView,
  DriverListView,
  DriverPortalProfile,
  DriverTripsView,
  DriverView,
  ExpiringView,
} from '@taxi/shared';
import { addDays, todayIn } from '../src/common/dates';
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
type ErrorBody = { error: { code: string; message: string; details?: Record<string, unknown> } };
const data = <T>(response: { body: unknown }) => (response.body as DataBody<T>).data;
const errorOf = (response: { body: unknown }) => (response.body as ErrorBody).error;

/** Phase 7: drivers, leave, the optional driver login and the driver area (ADR-0016 §2, §6–7, §10). */
describe('Drivers (Phase 7)', () => {
  let ctx: TestContext;
  let owner: Browser;
  const today = () => todayIn('Asia/Kolkata');

  const driverBody = (extra: Record<string, unknown> = {}) => ({
    name: 'Ramesh Kumar',
    mobile: '98765 00001',
    licenceNo: 'UP25 20190012345',
    licenceExpiry: '2030-06-30',
    ...extra,
  });

  const addDriver = async (browser: Browser, extra: Record<string, unknown> = {}) =>
    data<DriverView>(await browser.post('/api/v1/drivers', driverBody(extra)).expect(201));

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
    // Start without the demo drivers (their logins stay: the seed's "Demo Driver" account is used below).
    await ctx.db.driverUnavailability.deleteMany({});
    await ctx.db.driver.deleteMany({});
    await clearRateLimits(ctx.redis);
    owner = await loginAs(ctx, 'bareilly', 'owner');
  });

  afterAll(async () => {
    await ctx.close();
  });

  describe('drivers', () => {
    it('numbers are normalised; the licence number is unique per company; personal values never reach the audit log', async () => {
      const driver = await addDriver(owner, {
        altMobile: '+44 7700 900123',
        address: '12 Civil Lines, Bareilly',
        joiningDate: '2024-04-01',
      });
      expect(driver).toEqual(
        expect.objectContaining({
          mobile: '+919876500001',
          altMobile: '+447700900123',
          licenceNo: 'UP2520190012345',
          licenceState: 'OK',
          status: 'ACTIVE',
          login: null,
          onLeaveToday: false,
        }),
      );
      const duplicate = await owner
        .post('/api/v1/drivers', driverBody({ name: 'Other', licenceNo: 'up-25-2019-0012345' }))
        .expect(409);
      expect(errorOf(duplicate).details).toEqual({
        fields: [expect.objectContaining({ field: 'licenceNo' })],
      });
      await owner.post('/api/v1/drivers', driverBody({ mobile: '12345' })).expect(400);
      await owner.post('/api/v1/drivers', driverBody({ licenceExpiry: '30/06/2030' })).expect(400);

      await owner
        .patch(`/api/v1/drivers/${driver.id}`, {
          address: '14 Civil Lines, Bareilly',
          licenceExpiry: '2031-06-30',
          status: 'ON_LEAVE',
        })
        .expect(200);
      const entry = await ctx.db.auditLog.findFirstOrThrow({
        where: { action: 'driver.updated', entityId: driver.id },
      });
      expect(entry.changes).toEqual({
        fields: ['address', 'licenceExpiry'],
        status: { from: 'ACTIVE', to: 'ON_LEAVE' },
      });
      const everything = JSON.stringify(
        await ctx.db.auditLog.findMany({ where: { entityId: driver.id } }),
      );
      for (const secret of ['Civil Lines', 'UP2520190012345', '9876500001', '2031-06-30']) {
        expect(everything).not.toContain(secret);
      }
    });

    it('list with search and filters, a stale edit, and delete', async () => {
      const ramesh = await addDriver(owner);
      await addDriver(owner, {
        name: 'Suresh Yadav',
        mobile: '9876500002',
        licenceNo: 'UP2520200000002',
        status: 'INACTIVE',
      });
      const list = async (query = '') =>
        data<DriverListView>(await owner.get(`/api/v1/drivers${query}`).expect(200));
      expect((await list()).drivers.map((d) => d.name)).toEqual(['Ramesh Kumar', 'Suresh Yadav']);
      expect((await list()).limit).toEqual({ max: 40, used: 1 });
      expect((await list('?q=suresh')).drivers).toHaveLength(1);
      expect((await list('?q=00001')).drivers.map((d) => d.name)).toEqual(['Ramesh Kumar']);
      expect((await list('?q=UP25 2020')).drivers.map((d) => d.name)).toEqual(['Suresh Yadav']);
      expect((await list('?status=INACTIVE')).drivers).toHaveLength(1);

      await owner
        .patch(`/api/v1/drivers/${ramesh.id}`, { name: 'Ramesh K.', version: ramesh.updatedAt })
        .expect(200);
      const stale = await owner
        .patch(`/api/v1/drivers/${ramesh.id}`, { name: 'Ramesh', version: ramesh.updatedAt })
        .expect(409);
      expect(errorOf(stale).code).toBe('STALE_UPDATE');

      await owner.delete(`/api/v1/drivers/${ramesh.id}`).expect(204);
      await owner.get(`/api/v1/drivers/${ramesh.id}`).expect(404);
      // The licence number is free again.
      await addDriver(owner);
    });

    it('plan limit (Q-P7-1): ACTIVE and ON_LEAVE count, INACTIVE does not; reactivating is checked', async () => {
      // demo2 is on the "Lite" test plan: 3 drivers.
      const lite = await loginAs(ctx, 'demo2', 'owner');
      await addDriver(lite, { licenceNo: 'DL0000000001' });
      await addDriver(lite, { licenceNo: 'DL0000000002', status: 'ON_LEAVE' });
      await addDriver(lite, { licenceNo: 'DL0000000003' });
      const refused = await lite
        .post('/api/v1/drivers', driverBody({ licenceNo: 'DL0000000004' }))
        .expect(403);
      expect(errorOf(refused)).toEqual(
        expect.objectContaining({
          code: 'PLAN_LIMIT_REACHED',
          details: { limit: 'DRIVERS', max: 3, used: 3 },
        }),
      );
      const spare = await addDriver(lite, { licenceNo: 'DL0000000004', status: 'INACTIVE' });
      await lite.patch(`/api/v1/drivers/${spare.id}`, { status: 'ON_LEAVE' }).expect(403);
    });
  });

  describe('leave (FR-DRV-03)', () => {
    it('whole days; overlaps refused with the clashing dates; touching days fine; removed with an audit entry', async () => {
      const driver = await addDriver(owner);
      const add = (body: Record<string, unknown>) =>
        owner.post(`/api/v1/drivers/${driver.id}/unavailability`, body);
      const leave = data<DriverLeaveView>(
        await add({
          fromDate: today(),
          toDate: addDays(today(), 2),
          reason: 'Family wedding',
        }).expect(201),
      );
      expect(leave).toEqual(
        expect.objectContaining({ fromDate: today(), toDate: addDays(today(), 2) }),
      );
      const clash = await add({
        fromDate: addDays(today(), 2),
        toDate: addDays(today(), 4),
      }).expect(409);
      expect(errorOf(clash).message).toContain(`${today()} to ${addDays(today(), 2)}`);
      await add({ fromDate: addDays(today(), 3), toDate: addDays(today(), 3) }).expect(201);
      await add({ fromDate: addDays(today(), 9), toDate: addDays(today(), 8) }).expect(400);
      await add({ fromDate: '2027-01-01', toDate: '2028-01-02' }).expect(400);

      const view = data<DriverView>(await owner.get(`/api/v1/drivers/${driver.id}`).expect(200));
      expect(view.onLeaveToday).toBe(true);
      const entries = data<DriverLeaveView[]>(
        await owner.get(`/api/v1/drivers/${driver.id}/unavailability`).expect(200),
      );
      expect(entries.map((e) => e.fromDate)).toEqual([addDays(today(), 3), today()]);

      await owner.delete(`/api/v1/driver-unavailability/${leave.id}`).expect(204);
      await owner.delete(`/api/v1/driver-unavailability/${leave.id}`).expect(404);
      const logged = await ctx.db.auditLog.findMany({
        where: { entityId: driver.id, action: { startsWith: 'driver.leave.' } },
        orderBy: { createdAt: 'asc' },
      });
      expect(logged.map((e) => e.action)).toEqual([
        'driver.leave.added',
        'driver.leave.added',
        'driver.leave.removed',
      ]);
      // Dates are logged, the reason never.
      expect(JSON.stringify(logged)).not.toContain('wedding');
    });

    it('two overlapping leave entries saved at the same moment: exactly one is stored', async () => {
      const driver = await addDriver(owner);
      const responses = await Promise.all(
        [
          [addDays(today(), 10), addDays(today(), 12)],
          [addDays(today(), 11), addDays(today(), 13)],
        ].map(([fromDate, toDate]) =>
          owner.post(`/api/v1/drivers/${driver.id}/unavailability`, { fromDate, toDate }),
        ),
      );
      expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await ctx.db.driverUnavailability.count({ where: { driverId: driver.id } })).toBe(1);
    });
  });

  describe('driver login (Q-P7-2) and the driver area', () => {
    const driverEmail = 'ramesh.driver@example.test';

    async function inviteAndAccept(): Promise<{ driver: DriverView; browser: Browser }> {
      const driver = await addDriver(owner);
      const invited = data<{ driver: DriverView; emailSent: boolean }>(
        await owner
          .post(`/api/v1/drivers/${driver.id}/invite-login`, {
            email: 'Ramesh.Driver@Example.test',
          })
          .expect(200),
      );
      expect(invited.emailSent).toBe(true);
      expect(invited.driver.login).toEqual(
        expect.objectContaining({ email: driverEmail, status: 'INVITED' }),
      );
      const visitor = await Browser.open(ctx, tenantHost('bareilly'));
      await visitor
        .post('/api/v1/auth/accept-invite', {
          token: ctx.mail.tokenFor(driverEmail),
          password: 'Steering-Wheel-2026!',
        })
        .expect(200);
      await visitor
        .post('/api/v1/auth/login', { email: driverEmail, password: 'Steering-Wheel-2026!' })
        .expect(200);
      return { driver, browser: visitor };
    }

    it('invite → accept → the driver sees only their own profile and (empty) trips, never staff screens', async () => {
      const { driver, browser } = await inviteAndAccept();
      const me = data<DriverPortalProfile>(await browser.get('/api/v1/driver/me').expect(200));
      expect(me).toEqual(
        expect.objectContaining({
          name: 'Ramesh Kumar',
          licenceExpiry: '2030-06-30',
          status: 'ACTIVE',
          company: 'Demo Taxi Co.',
          upcomingLeave: [],
        }),
      );
      const trips = data<DriverTripsView>(
        await browser.get('/api/v1/driver/trips?scope=history').expect(200),
      );
      expect(trips).toEqual({ scope: 'history', trips: [], availableFromPhase: 9 });
      // T10 (part): no staff endpoint is open to a driver.
      for (const path of ['/api/v1/drivers', `/api/v1/drivers/${driver.id}`, '/api/v1/vehicles']) {
        await browser.get(path).expect(403);
      }
      // Staff have no driver area.
      await owner.get('/api/v1/driver/me').expect(403);
      expect(data<DriverView>(await owner.get(`/api/v1/drivers/${driver.id}`)).login).toEqual(
        expect.objectContaining({ status: 'ACTIVE', email: driverEmail }),
      );
    });

    it('a pending invitation can be sent again; an active login or an inactive driver cannot be invited', async () => {
      const driver = await addDriver(owner);
      await owner.post(`/api/v1/drivers/${driver.id}/invite-login`, {}).expect(400);
      await owner
        .post(`/api/v1/drivers/${driver.id}/invite-login`, { email: driverEmail })
        .expect(200);
      ctx.mail.clear();
      await owner.post(`/api/v1/drivers/${driver.id}/invite-login`, {}).expect(200);
      expect(ctx.mail.to(driverEmail)).toHaveLength(1);
      await owner
        .post(`/api/v1/drivers/${driver.id}/invite-login`, { email: 'other@example.test' })
        .expect(409);
      // An email that already belongs to someone in the company.
      const other = await addDriver(owner, { licenceNo: 'UP2520200000002' });
      const taken = await owner
        .post(`/api/v1/drivers/${other.id}/invite-login`, {
          email: demoEmail('bareilly', 'staff'),
        })
        .expect(409);
      expect(errorOf(taken).code).toBe('ALREADY_EXISTS');
      await owner.patch(`/api/v1/drivers/${other.id}`, { status: 'INACTIVE' }).expect(200);
      await owner
        .post(`/api/v1/drivers/${other.id}/invite-login`, { email: 'x@example.test' })
        .expect(409);
    });

    it('deactivating the driver logs them out at once; reactivating lets them back in', async () => {
      const { driver, browser } = await inviteAndAccept();
      await owner.patch(`/api/v1/drivers/${driver.id}`, { status: 'INACTIVE' }).expect(200);
      await browser.get('/api/v1/driver/me').expect(401);
      const again = await Browser.open(ctx, tenantHost('bareilly'));
      await again
        .post('/api/v1/auth/login', { email: driverEmail, password: 'Steering-Wheel-2026!' })
        .expect(401);
      await owner.patch(`/api/v1/drivers/${driver.id}`, { status: 'ACTIVE' }).expect(200);
      await again
        .post('/api/v1/auth/login', { email: driverEmail, password: 'Steering-Wheel-2026!' })
        .expect(200);
      await again.get('/api/v1/driver/me').expect(200);
    });

    it('remove login: logged out, the email is free for a new invitation; deleting a driver removes the login too', async () => {
      const { driver, browser } = await inviteAndAccept();
      const removed = data<DriverView>(
        await owner.post(`/api/v1/drivers/${driver.id}/remove-login`).expect(200),
      );
      expect(removed.login).toBeNull();
      await browser.get('/api/v1/driver/me').expect(401);
      await owner.post(`/api/v1/drivers/${driver.id}/remove-login`).expect(409);
      // The same email can be invited again.
      await owner
        .post(`/api/v1/drivers/${driver.id}/invite-login`, { email: driverEmail })
        .expect(200);
      await owner.delete(`/api/v1/drivers/${driver.id}`).expect(204);
      const login = await ctx.db.user.findFirstOrThrow({
        where: { email: driverEmail, tenantId: ctx.seed.tenants.bareilly.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(login).toEqual(expect.objectContaining({ status: 'DISABLED' }));
      expect(login.deletedAt).not.toBeNull();
    });

    it('a driver login with no driver record (the demo account before linking) gets 404 in the driver area', async () => {
      const demoDriver = await loginAs(ctx, 'bareilly', 'driver');
      await demoDriver.get('/api/v1/driver/me').expect(404);
      await demoDriver.get('/api/v1/driver/trips').expect(404);
    });

    it('the driver area and driver logins need the plan module "portals" (demo2 is on Lite)', async () => {
      const lite = await loginAs(ctx, 'demo2', 'owner');
      const driver = await addDriver(lite, { licenceNo: 'DL0000000001' });
      const refused = await lite
        .post(`/api/v1/drivers/${driver.id}/invite-login`, { email: 'x@example.test' })
        .expect(403);
      expect(errorOf(refused)).toEqual(
        expect.objectContaining({ code: 'MODULE_NOT_IN_PLAN', details: { module: 'portals' } }),
      );
      const demoDriver = await loginAs(ctx, 'demo2', 'driver');
      expect(errorOf(await demoDriver.get('/api/v1/driver/me').expect(403)).code).toBe(
        'MODULE_NOT_IN_PLAN',
      );
    });
  });

  describe('expiry, roles and isolation', () => {
    it('licences appear in the expiry list only for users who may see drivers', async () => {
      await addDriver(owner, { licenceExpiry: addDays(today(), 5) });
      await addDriver(owner, {
        name: 'Old Licence',
        licenceNo: 'UP2520000000009',
        licenceExpiry: addDays(today(), -2),
      });
      const list = data<ExpiringView>(await owner.get('/api/v1/fleet/expiring').expect(200));
      expect(list.items.map((i) => [i.kind, i.subject.label, i.state, i.daysLeft])).toEqual([
        ['DRIVER_LICENCE', 'Old Licence', 'EXPIRED', -2],
        ['DRIVER_LICENCE', 'Ramesh Kumar', 'EXPIRING_SOON', 5],
      ]);
      // Remove driver.read from the Manager role: the same list without licences.
      const role = await ctx.db.role.findUniqueOrThrow({
        where: { tenantId_key: { tenantId: ctx.seed.tenants.bareilly.id, key: 'manager' } },
      });
      await ctx.db.rolePermission.delete({
        where: { roleId_permissionKey: { roleId: role.id, permissionKey: 'driver.read' } },
      });
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      const limited = data<ExpiringView>(await manager.get('/api/v1/fleet/expiring').expect(200));
      expect(limited).toEqual(expect.objectContaining({ includesLicences: false, items: [] }));
    });

    it('booking staff can view drivers but not change them; the accountant cannot see them', async () => {
      const driver = await addDriver(owner);
      const staff = await loginAs(ctx, 'bareilly', 'staff');
      await staff.get('/api/v1/drivers').expect(200);
      await staff.get(`/api/v1/drivers/${driver.id}/unavailability`).expect(200);
      await staff.post('/api/v1/drivers', driverBody({ licenceNo: 'UP2599999999999' })).expect(403);
      await staff.patch(`/api/v1/drivers/${driver.id}`, { name: 'X' }).expect(403);
      await staff
        .post(`/api/v1/drivers/${driver.id}/unavailability`, {
          fromDate: today(),
          toDate: today(),
        })
        .expect(403);
      await staff
        .post(`/api/v1/drivers/${driver.id}/invite-login`, { email: 'a@b.test' })
        .expect(403);
      const accountant = await loginAs(ctx, 'bareilly', 'accountant');
      await accountant.get('/api/v1/drivers').expect(403);
    });

    it('T1/T3/T4: company A can never read or change company B’s drivers or leave', async () => {
      const b = await loginAs(ctx, 'demo2', 'owner');
      const driverB = await addDriver(b, { licenceNo: 'DL0000000001' });
      const leaveB = data<DriverLeaveView>(
        await b
          .post(`/api/v1/drivers/${driverB.id}/unavailability`, {
            fromDate: addDays(today(), 1),
            toDate: addDays(today(), 2),
          })
          .expect(201),
      );
      await owner.get(`/api/v1/drivers/${driverB.id}`).expect(404);
      await owner.get(`/api/v1/drivers/${driverB.id}/unavailability`).expect(404);
      await owner.patch(`/api/v1/drivers/${driverB.id}`, { status: 'INACTIVE' }).expect(404);
      await owner.delete(`/api/v1/drivers/${driverB.id}`).expect(404);
      await owner
        .post(`/api/v1/drivers/${driverB.id}/unavailability`, {
          fromDate: today(),
          toDate: today(),
        })
        .expect(404);
      await owner.delete(`/api/v1/driver-unavailability/${leaveB.id}`).expect(404);
      await owner
        .post(`/api/v1/drivers/${driverB.id}/invite-login`, { email: 'steal@example.test' })
        .expect(404);
      await owner.post(`/api/v1/drivers/${driverB.id}/remove-login`).expect(404);
      // The same licence number in A is a different driver (T19).
      await addDriver(owner, { licenceNo: 'DL0000000001' });

      const stillB = await ctx.db.driver.findUniqueOrThrow({ where: { id: driverB.id } });
      expect(stillB).toEqual(
        expect.objectContaining({ status: 'ACTIVE', deletedAt: null, userId: null }),
      );
      expect(await ctx.db.driverUnavailability.count({ where: { id: leaveB.id } })).toBe(1);
      // A's driver login on B's site: nothing there.
      const { browser } = await (async () => {
        const driver = await addDriver(owner, { licenceNo: 'UP2511111111111' });
        await owner
          .post(`/api/v1/drivers/${driver.id}/invite-login`, { email: 'a.driver@example.test' })
          .expect(200);
        const visitor = await Browser.open(ctx, tenantHost('bareilly'));
        await visitor
          .post('/api/v1/auth/accept-invite', {
            token: ctx.mail.tokenFor('a.driver@example.test'),
            password: DEMO_PASSWORD,
          })
          .expect(200);
        await visitor
          .post('/api/v1/auth/login', { email: 'a.driver@example.test', password: DEMO_PASSWORD })
          .expect(200);
        return { browser: visitor };
      })();
      await browser.get('/api/v1/driver/me').expect(200);
      browser.host = tenantHost('demo2');
      await browser.get('/api/v1/driver/me').expect(404);
    });
  });
});
