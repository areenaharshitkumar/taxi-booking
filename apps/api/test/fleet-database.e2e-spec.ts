import type { PrismaClient } from '../src/generated/prisma/client';
import { createPrismaClient } from '../src/prisma/prisma.service';
import type { Db } from '../src/prisma/prisma.service';
import { asTenant } from './helpers/db-roles';
import { createTestApp, resetData, type TestContext } from './helpers/test-app';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

/**
 * Phase 7 database guarantees (ADR-0016 §1): formats, per-company uniqueness, tenant-safe foreign keys, the leave
 * period computed in the company's time zone and the overlap rule. Everything runs as taxi_app with a company in
 * context, exactly like the API, so these hold even if the application code had a bug.
 */
describe('Fleet and drivers in the database (Phase 7)', () => {
  let ctx: TestContext;
  let appDb: PrismaClient;
  let A: string;
  let B: string;

  const asA = <T>(fn: (tx: Db) => Promise<T>) => asTenant(appDb, A, fn);
  const asB = <T>(fn: (tx: Db) => Promise<T>) => asTenant(appDb, B, fn);

  const category = (tx: Db, tenantId: string, name = 'Sedan') =>
    tx.vehicleCategory.create({ data: { tenantId, name, seats: 4 } });
  const vehicle = (tx: Db, tenantId: string, categoryId: string, registrationNo: string) =>
    tx.vehicle.create({
      data: {
        tenantId,
        vehicleCategoryId: categoryId,
        registrationNo,
        makeModel: 'Test car',
        seatingCapacity: 4,
      },
    });
  const driver = (tx: Db, tenantId: string, licenceNo = 'UP2520190012345') =>
    tx.driver.create({
      data: {
        tenantId,
        name: 'Test Driver',
        mobile: '+919876500001',
        licenceNo,
        licenceExpiry: day('2030-01-01'),
      },
    });
  const leave = (tx: Db, tenantId: string, driverId: string, from: string, to: string) =>
    tx.driverUnavailability.create({
      data: { tenantId, driverId, startsOn: day(from), endsOn: day(to) },
    });
  /**
   * The stored period as UTC text (lower, upper, bounds). Formatted in SQL on purpose: raw timestamptz values
   * read through the driver adapter lose their offset when the server's time zone is not UTC.
   */
  const periodOf = async (id: string) => {
    const [row] = await ctx.db.$queryRaw<{ lower: string; upper: string; bounds: string }[]>`
      SELECT to_char(lower(period) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS".000Z"') AS lower,
             to_char(upper(period) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS".000Z"') AS upper,
             CASE WHEN lower_inc(period) THEN '[' ELSE '(' END ||
             CASE WHEN upper_inc(period) THEN ']' ELSE ')' END AS bounds
        FROM driver_unavailability WHERE id = ${id}::uuid`;
    return [row!.lower, row!.upper, row!.bounds];
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    appDb = createPrismaClient(process.env.DATABASE_URL!);
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
    A = ctx.seed.tenants.bareilly.id;
    B = ctx.seed.tenants.demo2.id;
    // Start from an empty fleet, whatever the demo seed contains.
    await ctx.db.driverUnavailability.deleteMany({});
    await ctx.db.vehicleDocument.deleteMany({});
    await ctx.db.vehicle.deleteMany({});
    await ctx.db.vehicleCategory.deleteMany({});
    await ctx.db.driver.deleteMany({});
  });

  afterAll(async () => {
    await appDb.$disconnect();
    await ctx.close();
  });

  it('registration numbers: stored form only, once per company, again in another company (T19), free after delete', async () => {
    const sedanA = await asA((tx) => category(tx, A));
    const sedanB = await asB((tx) => category(tx, B));
    for (const bad of ['up25ab1234', 'UP 25 AB 1234', 'UP25-AB1234', 'UP2', 'UP25AB12345678']) {
      await expect(asA((tx) => vehicle(tx, A, sedanA.id, bad))).rejects.toThrow(
        /vehicles_registration_no/,
      );
    }
    const first = await asA((tx) => vehicle(tx, A, sedanA.id, 'UP25AB1234'));
    await expect(asA((tx) => vehicle(tx, A, sedanA.id, 'UP25AB1234'))).rejects.toThrow(
      /Unique constraint/i,
    );
    // T19: the same number in another company is a different vehicle.
    await expect(asB((tx) => vehicle(tx, B, sedanB.id, 'UP25AB1234'))).resolves.toBeDefined();
    // A deleted vehicle frees its number.
    await asA((tx) =>
      tx.vehicle.update({ where: { id: first.id }, data: { deletedAt: new Date() } }),
    );
    await expect(asA((tx) => vehicle(tx, A, sedanA.id, 'UP25AB1234'))).resolves.toBeDefined();
  });

  it('category names: once per company ignoring upper/lower case, free again after delete', async () => {
    const sedan = await asA((tx) => category(tx, A, 'Sedan'));
    await expect(asA((tx) => category(tx, A, 'SEDAN'))).rejects.toThrow(/Unique constraint/i);
    await expect(asB((tx) => category(tx, B, 'sedan'))).resolves.toBeDefined();
    for (const data of [
      { name: ' Sedan' },
      { name: 'X'.repeat(41) },
      { seats: 0 },
      { seats: 61 },
      { sortOrder: 1000 },
    ]) {
      await expect(
        asA((tx) =>
          tx.vehicleCategory.create({ data: { tenantId: A, name: 'Other', seats: 4, ...data } }),
        ),
      ).rejects.toThrow(/vehicle_categories_/);
    }
    await asA((tx) =>
      tx.vehicleCategory.update({ where: { id: sedan.id }, data: { deletedAt: new Date() } }),
    );
    await expect(asA((tx) => category(tx, A, 'sedan'))).resolves.toBeDefined();
  });

  it('T4: a vehicle can never use another company’s category, nor a document another company’s vehicle', async () => {
    const sedanA = await asA((tx) => category(tx, A));
    const sedanB = await asB((tx) => category(tx, B));
    const carB = await asB((tx) => vehicle(tx, B, sedanB.id, 'UP25BB0001'));
    await expect(asA((tx) => vehicle(tx, A, sedanB.id, 'UP25AA0001'))).rejects.toThrow(
      /foreign key/i,
    );
    await expect(
      asA((tx) =>
        tx.vehicleDocument.create({
          data: { tenantId: A, vehicleId: carB.id, docType: 'PUC', expiryDate: day('2027-06-30') },
        }),
      ),
    ).rejects.toThrow(/foreign key/i);
    const driverB = await asB((tx) => driver(tx, B));
    await expect(asA((tx) => leave(tx, A, driverB.id, '2027-01-10', '2027-01-12'))).rejects.toThrow(
      /foreign key/i,
    );
    // A's own rows work.
    await expect(asA((tx) => vehicle(tx, A, sedanA.id, 'UP25AA0001'))).resolves.toBeDefined();
  });

  it('documents: one of each type per vehicle, with a sane expiry date', async () => {
    const sedan = await asA((tx) => category(tx, A));
    const car = await asA((tx) => vehicle(tx, A, sedan.id, 'UP25AB1234'));
    const doc = (docType: 'PUC' | 'INSURANCE', expiry = '2027-06-30') =>
      asA((tx) =>
        tx.vehicleDocument.create({
          data: { tenantId: A, vehicleId: car.id, docType, expiryDate: day(expiry) },
        }),
      );
    await doc('PUC');
    await expect(doc('PUC')).rejects.toThrow(/Unique constraint/i);
    await expect(doc('INSURANCE')).resolves.toBeDefined();
    await ctx.db.vehicleDocument.deleteMany({ where: { docType: 'INSURANCE' } });
    await expect(doc('INSURANCE', '1999-12-31')).rejects.toThrow(/vehicle_documents_expiry_date/);
  });

  it('drivers: mobile and licence formats; a licence number once per company; one driver per login', async () => {
    const first = await asA((tx) => driver(tx, A, 'UP2520190012345'));
    await expect(asA((tx) => driver(tx, A, 'UP2520190012345'))).rejects.toThrow(
      /Unique constraint/i,
    );
    await expect(asB((tx) => driver(tx, B, 'UP2520190012345'))).resolves.toBeDefined();
    await expect(asA((tx) => driver(tx, A, 'up25 2019'))).rejects.toThrow(/drivers_licence_no/);
    await expect(
      asA((tx) =>
        tx.driver.create({
          data: {
            tenantId: A,
            name: 'X',
            mobile: '9876500001',
            licenceNo: 'DL0420110012345',
            licenceExpiry: day('2030-01-01'),
          },
        }),
      ),
    ).rejects.toThrow(/drivers_mobile/);
    const login = ctx.seed.tenants.bareilly.users.driver;
    await asA((tx) => tx.driver.update({ where: { id: first.id }, data: { userId: login } }));
    const second = await asA((tx) => driver(tx, A, 'DL0420110012345'));
    await expect(
      asA((tx) => tx.driver.update({ where: { id: second.id }, data: { userId: login } })),
    ).rejects.toThrow(/Unique constraint/i);
    // A driver can only be linked to a login of the same company.
    await expect(
      asB((tx) =>
        tx.driver.create({
          data: {
            tenantId: B,
            userId: login,
            name: 'X',
            mobile: '+919876500001',
            licenceNo: 'DL0420110099999',
            licenceExpiry: day('2030-01-01'),
          },
        }),
      ),
    ).rejects.toThrow(/foreign key/i);
  });

  it('leave: the period is whole days in the company’s time zone, computed by the database', async () => {
    const d = await asA((tx) => driver(tx, A));
    const entry = await asA((tx) => leave(tx, A, d.id, '2027-01-10', '2027-01-12'));
    // India (UTC+05:30): 10 Jan 00:00 IST to 13 Jan 00:00 IST.
    await expect(periodOf(entry.id)).resolves.toEqual([
      '2027-01-09T18:30:00.000Z',
      '2027-01-12T18:30:00.000Z',
      '[)',
    ]);
    // Another company in another time zone gets its own midnight.
    await ctx.db.tenantSettings.update({
      where: { tenantId: B },
      data: { timezone: 'Asia/Dubai' },
    });
    const dB = await asB((tx) => driver(tx, B));
    const entryB = await asB((tx) => leave(tx, B, dB.id, '2027-01-10', '2027-01-10'));
    await expect(periodOf(entryB.id)).resolves.toEqual([
      '2027-01-09T20:00:00.000Z',
      '2027-01-10T20:00:00.000Z',
      '[)',
    ]);
  });

  it('leave: overlapping entries of one driver are refused; touching days and other drivers are fine', async () => {
    const d1 = await asA((tx) => driver(tx, A, 'UP2520190000001'));
    const d2 = await asA((tx) => driver(tx, A, 'UP2520190000002'));
    await asA((tx) => leave(tx, A, d1.id, '2027-01-10', '2027-01-12'));
    for (const [from, to] of [
      ['2027-01-12', '2027-01-14'],
      ['2027-01-08', '2027-01-10'],
      ['2027-01-11', '2027-01-11'],
      ['2027-01-01', '2027-01-31'],
    ] as const) {
      await expect(asA((tx) => leave(tx, A, d1.id, from, to))).rejects.toThrow(
        /driver_unavailability_no_overlap|exclusion/i,
      );
    }
    await expect(
      asA((tx) => leave(tx, A, d1.id, '2027-01-13', '2027-01-13')),
    ).resolves.toBeDefined();
    await expect(
      asA((tx) => leave(tx, A, d2.id, '2027-01-10', '2027-01-12')),
    ).resolves.toBeDefined();
    // Two entries saved at the same moment: the database lets exactly one in.
    const results = await Promise.allSettled([
      asA((tx) => leave(tx, A, d2.id, '2027-02-01', '2027-02-05')),
      asA((tx) => leave(tx, A, d2.id, '2027-02-03', '2027-02-08')),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('leave: the end is not before the start, at most 366 days, and the period cannot be left empty', async () => {
    const d = await asA((tx) => driver(tx, A));
    await expect(asA((tx) => leave(tx, A, d.id, '2027-01-12', '2027-01-10'))).rejects.toThrow(
      /driver_unavailability_dates/,
    );
    await expect(asA((tx) => leave(tx, A, d.id, '2027-01-01', '2028-01-02'))).rejects.toThrow(
      /driver_unavailability_dates/,
    );
    await expect(
      asA((tx) => leave(tx, A, d.id, '2027-01-01', '2028-01-01')),
    ).resolves.toBeDefined();
    // Even the table owner cannot store a leave without its period (the trigger always sets it).
    const entry = await ctx.db.driverUnavailability.findFirstOrThrow({ where: { driverId: d.id } });
    await expect(
      ctx.db
        .$executeRaw`UPDATE driver_unavailability SET period = NULL WHERE id = ${entry.id}::uuid`,
    ).resolves.toBe(1);
    await expect(periodOf(entry.id)).resolves.toEqual([
      '2026-12-31T18:30:00.000Z',
      '2028-01-01T18:30:00.000Z',
      '[)',
    ]);
  });

  it('the app role never hard-deletes categories, vehicles or drivers, and never edits a leave entry', async () => {
    const sedan = await asA((tx) => category(tx, A));
    const car = await asA((tx) => vehicle(tx, A, sedan.id, 'UP25AB1234'));
    const d = await asA((tx) => driver(tx, A));
    const entry = await asA((tx) => leave(tx, A, d.id, '2027-01-10', '2027-01-12'));
    for (const attempt of [
      () => asA((tx) => tx.vehicle.delete({ where: { id: car.id } })),
      () => asA((tx) => tx.vehicleCategory.delete({ where: { id: sedan.id } })),
      () => asA((tx) => tx.driver.delete({ where: { id: d.id } })),
      () =>
        asA((tx) =>
          tx.driverUnavailability.update({ where: { id: entry.id }, data: { reason: 'edited' } }),
        ),
    ]) {
      await expect(attempt()).rejects.toThrow(/permission denied/i);
    }
    // Documents and leave entries may be removed (the audit log keeps the record).
    await expect(
      asA((tx) => tx.driverUnavailability.delete({ where: { id: entry.id } })),
    ).resolves.toBeDefined();
  });
});
