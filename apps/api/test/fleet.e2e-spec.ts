import type {
  DashboardView,
  ExpiringView,
  SetupChecklistView,
  VehicleCategoryView,
  VehicleDocumentView,
  VehicleListView,
  VehicleView,
} from '@taxi/shared';
import { addDays, todayIn } from '../src/common/dates';
import {
  type Browser,
  clearRateLimits,
  createTestApp,
  loginAs,
  resetData,
  type TestContext,
} from './helpers/test-app';

type DataBody<T> = { data: T };
type ErrorBody = { error: { code: string; message: string; details?: Record<string, unknown> } };
const data = <T>(response: { body: unknown }) => (response.body as DataBody<T>).data;
const errorOf = (response: { body: unknown }) => (response.body as ErrorBody).error;

/** Phase 7: vehicle categories, vehicles, documents and the expiry list (ADR-0016 §2–5, §9–10). */
describe('Fleet (Phase 7)', () => {
  let ctx: TestContext;
  let owner: Browser;
  const today = () => todayIn('Asia/Kolkata');

  /** Removes the demo fleet, so every test starts from an empty fleet in both companies. */
  async function emptyFleet(): Promise<void> {
    await ctx.db.driverUnavailability.deleteMany({});
    await ctx.db.vehicleDocument.deleteMany({});
    await ctx.db.vehicle.deleteMany({});
    await ctx.db.vehicleCategory.deleteMany({});
    await ctx.db.driver.deleteMany({});
  }

  const addCategory = async (browser: Browser, name = 'Sedan', seats = 4) =>
    data<VehicleCategoryView>(
      await browser.post('/api/v1/vehicle-categories', { name, seats }).expect(201),
    );

  const addVehicle = async (
    browser: Browser,
    categoryId: string,
    registrationNo: string,
    extra: Record<string, unknown> = {},
  ) =>
    data<VehicleView>(
      await browser
        .post('/api/v1/vehicles', {
          categoryId,
          registrationNo,
          makeModel: 'Maruti Dzire',
          seatingCapacity: 4,
          ...extra,
        })
        .expect(201),
    );

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
    await emptyFleet();
    await clearRateLimits(ctx.redis);
    owner = await loginAs(ctx, 'bareilly', 'owner');
  });

  afterAll(async () => {
    await ctx.close();
  });

  describe('categories', () => {
    it('example categories: four editable ones, only while the list is empty (Q-P7-3)', async () => {
      const added = data<VehicleCategoryView[]>(
        await owner.post('/api/v1/vehicle-categories/examples').expect(201),
      );
      expect(added.map((c) => [c.name, c.seats, c.isAc])).toEqual([
        ['Sedan', 4, true],
        ['SUV', 6, true],
        ['Innova', 7, true],
        ['Tempo Traveller', 12, true],
      ]);
      const again = await owner.post('/api/v1/vehicle-categories/examples').expect(409);
      expect(errorOf(again).code).toBe('CONFLICT');
      expect(
        await ctx.db.auditLog.count({ where: { action: 'vehicle_category.examples_added' } }),
      ).toBe(1);
    });

    it('add, rename and reorder; names are unique ignoring case; bad values are refused', async () => {
      const sedan = await addCategory(owner);
      const duplicate = await owner
        .post('/api/v1/vehicle-categories', { name: 'SEDAN', seats: 4 })
        .expect(409);
      expect(errorOf(duplicate)).toEqual(
        expect.objectContaining({
          code: 'ALREADY_EXISTS',
          details: { fields: [expect.objectContaining({ field: 'name' })] },
        }),
      );
      await owner.post('/api/v1/vehicle-categories', { name: 'Bus', seats: 61 }).expect(400);
      await owner
        .post('/api/v1/vehicle-categories', { name: 'Bus', seats: 30, tenantId: 'x' })
        .expect(400);
      const edited = data<VehicleCategoryView>(
        await owner
          .patch(`/api/v1/vehicle-categories/${sedan.id}`, {
            name: 'Sedan (AC)',
            sortOrder: 5,
            description: 'Dzire or similar',
          })
          .expect(200),
      );
      expect(edited).toEqual(
        expect.objectContaining({
          name: 'Sedan (AC)',
          sortOrder: 5,
          description: 'Dzire or similar',
        }),
      );
      // Only the case changes: still the same category, allowed.
      await owner
        .patch(`/api/v1/vehicle-categories/${sedan.id}`, { name: 'sedan (ac)' })
        .expect(200);
      const entry = await ctx.db.auditLog.findFirstOrThrow({
        where: { action: 'vehicle_category.updated', entityId: sedan.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(entry.changes).toEqual(
        expect.objectContaining({ name: { from: 'Sedan', to: 'Sedan (AC)' } }),
      );
    });

    it('a category in use cannot be deleted; an unused one can, and its name is free again', async () => {
      const sedan = await addCategory(owner);
      const car = await addVehicle(owner, sedan.id, 'UP25AB1234');
      const refused = await owner.delete(`/api/v1/vehicle-categories/${sedan.id}`).expect(409);
      expect(errorOf(refused).details).toEqual({ vehicles: 1 });
      await owner.delete(`/api/v1/vehicles/${car.id}`).expect(204);
      await owner.delete(`/api/v1/vehicle-categories/${sedan.id}`).expect(204);
      expect(
        data<VehicleCategoryView[]>(await owner.get('/api/v1/vehicle-categories').expect(200)),
      ).toEqual([]);
      await addCategory(owner, 'Sedan');
    });
  });

  describe('vehicles', () => {
    it('registration numbers are normalised and unique per company; the category must be the company’s own', async () => {
      const sedan = await addCategory(owner);
      const car = await addVehicle(owner, sedan.id, 'up 25 ab-1234', {
        fuelType: 'CNG',
        colour: 'White',
      });
      expect(car).toEqual(
        expect.objectContaining({
          registrationNo: 'UP25AB1234',
          category: { id: sedan.id, name: 'Sedan' },
          status: 'ACTIVE',
          fuelType: 'CNG',
          documentAlerts: { expired: 0, expiringSoon: 0 },
        }),
      );
      const duplicate = await owner
        .post('/api/v1/vehicles', {
          categoryId: sedan.id,
          registrationNo: 'UP25 AB 1234',
          makeModel: 'Other',
          seatingCapacity: 4,
        })
        .expect(409);
      expect(errorOf(duplicate).code).toBe('ALREADY_EXISTS');
      await owner
        .post('/api/v1/vehicles', {
          categoryId: sedan.id,
          registrationNo: 'U1',
          makeModel: 'Other',
          seatingCapacity: 4,
        })
        .expect(400);
      const unknown = await owner
        .post('/api/v1/vehicles', {
          categoryId: '00000000-0000-4000-8000-000000000000',
          registrationNo: 'UP25AB9999',
          makeModel: 'Other',
          seatingCapacity: 4,
        })
        .expect(400);
      expect(errorOf(unknown).details).toEqual({
        fields: [expect.objectContaining({ field: 'categoryId', code: 'NOT_FOUND' })],
      });
    });

    it('list with filters and search; status changes; a deleted vehicle is gone and frees its number', async () => {
      const sedan = await addCategory(owner);
      const suv = await addCategory(owner, 'SUV', 6);
      const dzire = await addVehicle(owner, sedan.id, 'UP25AB0001');
      await addVehicle(owner, suv.id, 'UP25AB0002', { makeModel: 'Mahindra Scorpio' });
      const list = async (query = '') =>
        data<VehicleListView>(await owner.get(`/api/v1/vehicles${query}`).expect(200));
      expect((await list()).vehicles.map((v) => v.registrationNo)).toEqual([
        'UP25AB0001',
        'UP25AB0002',
      ]);
      expect((await list()).limit).toEqual({ max: 25, used: 2 });
      expect((await list(`?categoryId=${suv.id}`)).vehicles).toHaveLength(1);
      expect((await list('?q=scorpio')).vehicles.map((v) => v.registrationNo)).toEqual([
        'UP25AB0002',
      ]);
      expect((await list('?q=ab 0001')).vehicles.map((v) => v.registrationNo)).toEqual([
        'UP25AB0001',
      ]);
      await owner.patch(`/api/v1/vehicles/${dzire.id}`, { status: 'MAINTENANCE' }).expect(200);
      expect((await list('?status=MAINTENANCE')).vehicles).toHaveLength(1);
      // MAINTENANCE still counts towards the limit (Q-P7-1); INACTIVE does not.
      expect((await list()).limit.used).toBe(2);
      await owner.patch(`/api/v1/vehicles/${dzire.id}`, { status: 'INACTIVE' }).expect(200);
      expect((await list()).limit.used).toBe(1);
      const entry = await ctx.db.auditLog.findFirstOrThrow({
        where: { action: 'vehicle.updated', entityId: dzire.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(entry.changes).toEqual({ status: { from: 'MAINTENANCE', to: 'INACTIVE' } });

      await owner.delete(`/api/v1/vehicles/${dzire.id}`).expect(204);
      await owner.get(`/api/v1/vehicles/${dzire.id}`).expect(404);
      await owner.patch(`/api/v1/vehicles/${dzire.id}`, { colour: 'Red' }).expect(404);
      await addVehicle(owner, sedan.id, 'UP25AB0001');
    });

    it('a stale edit is refused with 409 STALE_UPDATE instead of overwriting someone else’s change', async () => {
      const sedan = await addCategory(owner);
      const car = await addVehicle(owner, sedan.id, 'UP25AB1234');
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      await manager
        .patch(`/api/v1/vehicles/${car.id}`, { colour: 'Silver', version: car.updatedAt })
        .expect(200);
      const stale = await owner
        .patch(`/api/v1/vehicles/${car.id}`, { colour: 'White', version: car.updatedAt })
        .expect(409);
      expect(errorOf(stale).code).toBe('STALE_UPDATE');
      expect(data<VehicleView>(await owner.get(`/api/v1/vehicles/${car.id}`)).colour).toBe(
        'Silver',
      );
    });

    it('plan limit (Q-P7-1): ACTIVE and MAINTENANCE count; INACTIVE does not; reactivating is checked', async () => {
      // demo2 is on the "Lite" test plan: 2 vehicles.
      const lite = await loginAs(ctx, 'demo2', 'owner');
      const sedan = await addCategory(lite);
      await addVehicle(lite, sedan.id, 'UP25DD0001');
      const second = await addVehicle(lite, sedan.id, 'UP25DD0002', { status: 'MAINTENANCE' });
      const refused = await lite
        .post('/api/v1/vehicles', {
          categoryId: sedan.id,
          registrationNo: 'UP25DD0003',
          makeModel: 'Third',
          seatingCapacity: 4,
        })
        .expect(403);
      expect(errorOf(refused)).toEqual(
        expect.objectContaining({
          code: 'PLAN_LIMIT_REACHED',
          details: { limit: 'VEHICLES', max: 2, used: 2 },
        }),
      );
      // An INACTIVE vehicle does not count, so it can be added …
      const spare = await addVehicle(lite, sedan.id, 'UP25DD0003', { status: 'INACTIVE' });
      // … but not made active while the limit is full. Workshop and back never hits the limit.
      await lite.patch(`/api/v1/vehicles/${spare.id}`, { status: 'ACTIVE' }).expect(403);
      await lite.patch(`/api/v1/vehicles/${second.id}`, { status: 'ACTIVE' }).expect(200);
      await lite.patch(`/api/v1/vehicles/${second.id}`, { status: 'MAINTENANCE' }).expect(200);
      await lite.patch(`/api/v1/vehicles/${second.id}`, { status: 'INACTIVE' }).expect(200);
      await lite.patch(`/api/v1/vehicles/${spare.id}`, { status: 'ACTIVE' }).expect(200);
      // A limit override from the Super Admin wins over the plan.
      await ctx.db.tenantLimitOverride.create({
        data: {
          tenantId: ctx.seed.tenants.demo2.id,
          limitKey: 'VEHICLES',
          maxValue: null,
          reason: 'test: no limit',
        },
      });
      await lite.patch(`/api/v1/vehicles/${second.id}`, { status: 'ACTIVE' }).expect(200);
    });

    it('two vehicles added at the same moment cannot pass the limit together', async () => {
      const lite = await loginAs(ctx, 'demo2', 'owner');
      const sedan = await addCategory(lite);
      await addVehicle(lite, sedan.id, 'UP25DD0001');
      const responses = await Promise.all(
        ['UP25DD0002', 'UP25DD0003'].map((registrationNo) =>
          lite.post('/api/v1/vehicles', {
            categoryId: sedan.id,
            registrationNo,
            makeModel: 'Race',
            seatingCapacity: 4,
          }),
        ),
      );
      expect(responses.map((r) => r.status).sort()).toEqual([201, 403]);
      expect(await ctx.db.vehicle.count({ where: { tenantId: ctx.seed.tenants.demo2.id } })).toBe(
        2,
      );
    });
  });

  describe('documents and expiry (Q-P7-4)', () => {
    it('one document of each type; a renewal keeps the old date in the audit log; states and days left', async () => {
      const sedan = await addCategory(owner);
      const car = await addVehicle(owner, sedan.id, 'UP25AB1234');
      const add = (body: Record<string, unknown>) =>
        owner.post(`/api/v1/vehicles/${car.id}/documents`, body);
      const insurance = data<VehicleDocumentView>(
        await add({
          docType: 'INSURANCE',
          docNumber: 'POL-123',
          expiryDate: addDays(today(), -1),
        }).expect(201),
      );
      expect(insurance).toEqual(
        expect.objectContaining({ state: 'EXPIRED', daysLeft: -1, docNumber: 'POL-123' }),
      );
      const duplicate = await add({ docType: 'INSURANCE', expiryDate: '2030-01-01' }).expect(409);
      expect(errorOf(duplicate).code).toBe('ALREADY_EXISTS');
      await add({ docType: 'PUC', expiryDate: today() }).expect(201);
      await add({ docType: 'PERMIT', expiryDate: addDays(today(), 30) }).expect(201);
      await add({ docType: 'RC', expiryDate: addDays(today(), 31) }).expect(201);
      await add({ docType: 'FITNESS', expiryDate: '31-12-2030' }).expect(400);

      const docs = data<VehicleDocumentView[]>(
        await owner.get(`/api/v1/vehicles/${car.id}/documents`).expect(200),
      );
      expect(docs.map((d) => [d.docType, d.state, d.daysLeft])).toEqual([
        ['RC', 'OK', 31],
        ['INSURANCE', 'EXPIRED', -1],
        ['PERMIT', 'EXPIRING_SOON', 30],
        ['PUC', 'EXPIRING_SOON', 0],
      ]);
      expect(
        data<VehicleView>(await owner.get(`/api/v1/vehicles/${car.id}`)).documentAlerts,
      ).toEqual({ expired: 1, expiringSoon: 2 });

      const renewed = addDays(today(), 365);
      const updated = data<VehicleDocumentView>(
        await owner
          .patch(`/api/v1/vehicle-documents/${insurance.id}`, {
            expiryDate: renewed,
            docNumber: 'POL-456',
          })
          .expect(200),
      );
      expect(updated).toEqual(expect.objectContaining({ state: 'OK', expiryDate: renewed }));
      const entry = await ctx.db.auditLog.findFirstOrThrow({
        where: { action: 'vehicle.document.updated', entityId: car.id },
      });
      expect(entry.changes).toEqual({
        docType: 'INSURANCE',
        expiryDate: { from: addDays(today(), -1), to: renewed },
        fields: ['docNumber'],
      });
      expect(JSON.stringify(entry.changes)).not.toContain('POL-');

      await owner.delete(`/api/v1/vehicle-documents/${insurance.id}`).expect(204);
      await owner.patch(`/api/v1/vehicle-documents/${insurance.id}`, { notes: 'x' }).expect(404);
    });

    it('the expiring list: expired first, within the window, without inactive or deleted vehicles', async () => {
      const sedan = await addCategory(owner);
      const active = await addVehicle(owner, sedan.id, 'UP25AB0001');
      const inactive = await addVehicle(owner, sedan.id, 'UP25AB0002', { status: 'INACTIVE' });
      const deleted = await addVehicle(owner, sedan.id, 'UP25AB0003');
      const doc = (vehicleId: string, docType: string, offset: number) =>
        owner
          .post(`/api/v1/vehicles/${vehicleId}/documents`, {
            docType,
            expiryDate: addDays(today(), offset),
          })
          .expect(201);
      await doc(active.id, 'PUC', 10);
      await doc(active.id, 'INSURANCE', -3);
      await doc(active.id, 'PERMIT', 45);
      await doc(inactive.id, 'PUC', 1);
      await doc(deleted.id, 'PUC', 1);
      await owner.delete(`/api/v1/vehicles/${deleted.id}`).expect(204);

      const list = data<ExpiringView>(await owner.get('/api/v1/fleet/expiring').expect(200));
      expect(list).toEqual(
        expect.objectContaining({ today: today(), days: 30, includesLicences: true }),
      );
      expect(list.items.map((i) => [i.subject.label, i.docType, i.state, i.daysLeft])).toEqual([
        ['UP25AB0001', 'INSURANCE', 'EXPIRED', -3],
        ['UP25AB0001', 'PUC', 'EXPIRING_SOON', 10],
      ]);
      const wider = data<ExpiringView>(
        await owner.get('/api/v1/fleet/expiring?days=60').expect(200),
      );
      expect(wider.items.map((i) => i.docType)).toEqual(['INSURANCE', 'PUC', 'PERMIT']);
      await owner.get('/api/v1/fleet/expiring?days=91').expect(400);
    });
  });

  describe('dashboard, checklist and the driver-phone setting (ADR-0016 §8, §11)', () => {
    it('tiles count vehicles, drivers away today and expiring documents and licences', async () => {
      const sedan = await addCategory(owner);
      const car = await addVehicle(owner, sedan.id, 'UP25AB0001');
      await addVehicle(owner, sedan.id, 'UP25AB0002', { status: 'MAINTENANCE' });
      const parked = await addVehicle(owner, sedan.id, 'UP25AB0003', { status: 'INACTIVE' });
      const doc = (vehicleId: string, docType: string, offset: number) =>
        owner
          .post(`/api/v1/vehicles/${vehicleId}/documents`, {
            docType,
            expiryDate: addDays(today(), offset),
          })
          .expect(201);
      await doc(car.id, 'INSURANCE', -1);
      await doc(car.id, 'PUC', 30);
      await doc(car.id, 'RC', 31);
      await doc(parked.id, 'PUC', -5); // inactive vehicle: not counted
      const driver = (extra: Record<string, unknown>) =>
        owner
          .post('/api/v1/drivers', {
            name: 'Test Driver',
            mobile: '9876500001',
            licenceExpiry: '2030-01-01',
            ...extra,
          })
          .expect(201);
      const away = data<{ id: string }>(await driver({ licenceNo: 'UP2500000000001' }));
      await driver({ licenceNo: 'UP2500000000002', licenceExpiry: addDays(today(), 3) });
      await driver({ licenceNo: 'UP2500000000003', status: 'ON_LEAVE' });
      await driver({ licenceNo: 'UP2500000000004', status: 'INACTIVE' });
      await owner
        .post(`/api/v1/drivers/${away.id}/unavailability`, { fromDate: today(), toDate: today() })
        .expect(201);

      const full = data<DashboardView>(await owner.get('/api/v1/tenant/dashboard').expect(200));
      expect(full).toEqual(
        expect.objectContaining({
          vehicles: { used: 2, max: 25, maintenance: 1 },
          drivers: { used: 3, max: 40, onLeaveToday: 2 },
          documents: { expired: 1, expiringSoon: 2 },
        }),
      );
      // Without driver.read the licences are not counted, and there is no drivers tile.
      const role = await ctx.db.role.findUniqueOrThrow({
        where: { tenantId_key: { tenantId: ctx.seed.tenants.bareilly.id, key: 'manager' } },
      });
      await ctx.db.rolePermission.delete({
        where: { roleId_permissionKey: { roleId: role.id, permissionKey: 'driver.read' } },
      });
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      const partial = data<DashboardView>(
        await manager.get('/api/v1/tenant/dashboard').expect(200),
      );
      expect(partial).toEqual(
        expect.objectContaining({
          drivers: null,
          documents: { expired: 1, expiringSoon: 1 },
        }),
      );
      const accountant = await loginAs(ctx, 'bareilly', 'accountant');
      expect(
        data<DashboardView>(await accountant.get('/api/v1/tenant/dashboard').expect(200)),
      ).toEqual(expect.objectContaining({ vehicles: null, drivers: null, documents: null }));
    });

    it('checklist: the fleet steps are real; without the fleet module they are not shown', async () => {
      const steps = async () =>
        data<SetupChecklistView>(await owner.get('/api/v1/tenant/setup-checklist').expect(200))
          .steps;
      expect(
        (await steps()).filter((s) => ['categories', 'vehicles', 'drivers'].includes(s.key)),
      ).toEqual([
        expect.objectContaining({ key: 'categories', done: false, availableInPhase: null }),
        expect.objectContaining({ key: 'vehicles', done: false, availableInPhase: null }),
        expect.objectContaining({ key: 'drivers', done: false, availableInPhase: null }),
      ]);
      const sedan = await addCategory(owner);
      await addVehicle(owner, sedan.id, 'UP25AB0001', { status: 'INACTIVE' });
      const after = await steps();
      expect(after.find((s) => s.key === 'categories')?.done).toBe(true);
      // An inactive vehicle is not "on the road" yet.
      expect(after.find((s) => s.key === 'vehicles')?.done).toBe(false);

      await ctx.db.tenantModuleOverride.create({
        data: {
          tenantId: ctx.seed.tenants.bareilly.id,
          moduleKey: 'fleet',
          enabled: false,
          reason: 'test: no fleet',
        },
      });
      expect((await steps()).map((s) => s.key)).not.toContain('vehicles');
      expect(data<DashboardView>(await owner.get('/api/v1/tenant/dashboard').expect(200))).toEqual(
        expect.objectContaining({ vehicles: null, drivers: null, documents: null }),
      );
    });

    it('Q-P7-5: the driver may see the customer’s phone from assignment (default) or never', async () => {
      const settings = async () =>
        data<{ booking: { customerContactForDriver: string } }>(
          await owner.get('/api/v1/tenant/settings').expect(200),
        ).booking.customerContactForDriver;
      expect(await settings()).toBe('ASSIGNED_UNTIL_COMPLETE');
      await owner
        .patch('/api/v1/tenant/settings', { customerContactForDriver: 'HIDDEN' })
        .expect(200);
      expect(await settings()).toBe('HIDDEN');
      await owner
        .patch('/api/v1/tenant/settings', { customerContactForDriver: 'ALWAYS' })
        .expect(400);
      const entry = await ctx.db.auditLog.findFirstOrThrow({
        where: { action: 'tenant.settings.updated', tenantId: ctx.seed.tenants.bareilly.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(entry.changes).toEqual({
        customerContactForDriver: { from: 'ASSIGNED_UNTIL_COMPLETE', to: 'HIDDEN' },
      });
    });
  });

  describe('roles, plan and isolation', () => {
    it('booking staff can view but not change; the accountant and drivers cannot see the fleet', async () => {
      const sedan = await addCategory(owner);
      const car = await addVehicle(owner, sedan.id, 'UP25AB1234');
      const staff = await loginAs(ctx, 'bareilly', 'staff');
      await staff.get('/api/v1/vehicles').expect(200);
      await staff.get(`/api/v1/vehicles/${car.id}/documents`).expect(200);
      await staff.get('/api/v1/fleet/expiring').expect(200);
      await staff.post('/api/v1/vehicle-categories', { name: 'X', seats: 4 }).expect(403);
      await staff.patch(`/api/v1/vehicles/${car.id}`, { colour: 'Red' }).expect(403);
      await staff
        .post(`/api/v1/vehicles/${car.id}/documents`, { docType: 'PUC', expiryDate: '2030-01-01' })
        .expect(403);
      const manager = await loginAs(ctx, 'bareilly', 'manager');
      await manager.patch(`/api/v1/vehicles/${car.id}`, { colour: 'Red' }).expect(200);
      for (const local of ['accountant', 'driver']) {
        const other = await loginAs(ctx, 'bareilly', local);
        await other.get('/api/v1/vehicles').expect(403);
        await other.get('/api/v1/vehicle-categories').expect(403);
        await other.get('/api/v1/fleet/expiring').expect(403);
      }
    });

    it('a company whose plan lacks the fleet module gets MODULE_NOT_IN_PLAN', async () => {
      await ctx.db.tenantModuleOverride.create({
        data: {
          tenantId: ctx.seed.tenants.bareilly.id,
          moduleKey: 'fleet',
          enabled: false,
          reason: 'test: no fleet',
        },
      });
      const response = await owner.get('/api/v1/vehicles').expect(403);
      expect(errorOf(response)).toEqual(
        expect.objectContaining({ code: 'MODULE_NOT_IN_PLAN', details: { module: 'fleet' } }),
      );
    });

    it('T1/T3/T4/T19: company A cannot read, change or use company B’s fleet; the same number in both is fine', async () => {
      const b = await loginAs(ctx, 'demo2', 'owner');
      const sedanB = await addCategory(b);
      const carB = await addVehicle(b, sedanB.id, 'UP25AB1234');
      const docB = data<VehicleDocumentView>(
        await b
          .post(`/api/v1/vehicles/${carB.id}/documents`, {
            docType: 'PUC',
            expiryDate: '2030-01-01',
          })
          .expect(201),
      );
      // T1: reads by id.
      await owner.get(`/api/v1/vehicles/${carB.id}`).expect(404);
      await owner.get(`/api/v1/vehicles/${carB.id}/documents`).expect(404);
      // T3: changes by id; B's rows stay as they were.
      await owner
        .patch(`/api/v1/vehicle-categories/${sedanB.id}`, { name: 'Hijacked' })
        .expect(404);
      await owner.delete(`/api/v1/vehicle-categories/${sedanB.id}`).expect(404);
      await owner.patch(`/api/v1/vehicles/${carB.id}`, { status: 'INACTIVE' }).expect(404);
      await owner.delete(`/api/v1/vehicles/${carB.id}`).expect(404);
      await owner
        .patch(`/api/v1/vehicle-documents/${docB.id}`, { expiryDate: '2020-01-01' })
        .expect(404);
      await owner.delete(`/api/v1/vehicle-documents/${docB.id}`).expect(404);
      // T4: references to B's rows.
      await owner
        .post('/api/v1/vehicles', {
          categoryId: sedanB.id,
          registrationNo: 'UP25AA0001',
          makeModel: 'X',
          seatingCapacity: 4,
        })
        .expect(400);
      await owner
        .post(`/api/v1/vehicles/${carB.id}/documents`, { docType: 'RC', expiryDate: '2030-01-01' })
        .expect(404);
      // T2: B's ids as filters show nothing.
      expect(
        data<VehicleListView>(await owner.get(`/api/v1/vehicles?categoryId=${sedanB.id}`)).vehicles,
      ).toEqual([]);
      // T19: the same registration number in A.
      const sedanA = await addCategory(owner);
      await addVehicle(owner, sedanA.id, 'UP25AB1234');

      const stillB = await ctx.db.vehicle.findUniqueOrThrow({ where: { id: carB.id } });
      expect(stillB).toEqual(expect.objectContaining({ status: 'ACTIVE', deletedAt: null }));
      const categoryB = await ctx.db.vehicleCategory.findUniqueOrThrow({
        where: { id: sedanB.id },
      });
      expect(categoryB).toEqual(expect.objectContaining({ name: 'Sedan', deletedAt: null }));
      const documentB = await ctx.db.vehicleDocument.findUniqueOrThrow({ where: { id: docB.id } });
      expect(documentB.expiryDate.toISOString().slice(0, 10)).toBe('2030-01-01');
      // A's audit log never mentions B's rows.
      expect(
        await ctx.db.auditLog.count({
          where: { tenantId: ctx.seed.tenants.bareilly.id, entityId: { in: [carB.id, sedanB.id] } },
        }),
      ).toBe(0);
    });
  });
});
