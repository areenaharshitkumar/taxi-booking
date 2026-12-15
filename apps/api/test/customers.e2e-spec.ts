import type { CustomerListView, CustomerView } from '@taxi/shared';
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

/** Phase 6: customers of a company (FR-OWN-05, ADR-0015 §9). */
describe('Customers (Phase 6)', () => {
  let ctx: TestContext;
  let staff: Browser;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    ctx.seed = await resetData(ctx);
    await clearRateLimits(ctx.redis);
    staff = await loginAs(ctx, 'bareilly', 'staff');
  });

  afterAll(async () => {
    await ctx.close();
  });

  const list = async (query = '', browser: Browser = staff) =>
    data<CustomerListView>(
      await browser.get(`/api/v1/customers${query.replace(/ /g, '%20')}`).expect(200),
    );
  const registered = async () =>
    (await list('?q=Demo Customer')).customers.find((c) => c.registered)!;

  it('lists registered and phone customers, newest first, with search and pages', async () => {
    const all = await list();
    expect(all.total).toBe(3);
    expect(all.customers.filter((c) => c.registered)).toHaveLength(1);
    expect((await list('?q=phone customer two')).customers.map((c) => c.name)).toEqual([
      'Demo Phone Customer Two',
    ]);
    expect((await list('?q=70000 00001')).customers.map((c) => c.mobile)).toEqual([
      '+917000000001',
    ]);
    expect((await list('?q=phone.two@EXAMPLE')).total).toBe(1);
    const page = await list('?page=2&pageSize=2');
    expect(page).toEqual(expect.objectContaining({ page: 2, pageSize: 2, total: 3 }));
    expect(page.customers).toHaveLength(1);
    await staff.get('/api/v1/customers?q=a').expect(400);
    await staff.get('/api/v1/customers?pageSize=500').expect(400);
  });

  it('staff add a phone customer; the same mobile gives a duplicate warning, never a block', async () => {
    const created = data<CustomerView>(
      await staff
        .post('/api/v1/customers', {
          name: 'Suresh Kumar',
          mobile: '70000 00001',
          email: 'Suresh@Example.test',
          notes: 'Prefers Innova',
        })
        .expect(201),
    );
    expect(created).toEqual(
      expect.objectContaining({
        mobile: '+917000000001',
        email: 'suresh@example.test',
        registered: false,
        anonymised: false,
      }),
    );
    const matches = data<CustomerView[]>(
      await staff.get('/api/v1/customers/lookup?mobile=7000000001').expect(200),
    );
    expect(matches.map((c) => c.name).sort()).toEqual(['Demo Phone Customer One', 'Suresh Kumar']);
    await staff.post('/api/v1/customers', { name: 'No Mobile' }).expect(400);
    expect(await ctx.db.auditLog.count({ where: { action: 'customer.created' } })).toBe(1);
  });

  it('editing: phone customers fully; a registered customer’s email is their login and stays', async () => {
    const phone = (await list('?q=phone customer one')).customers[0]!;
    const edited = data<CustomerView>(
      await staff
        .patch(`/api/v1/customers/${phone.id}`, { notes: 'VIP', email: 'one@example.test' })
        .expect(200),
    );
    expect(edited).toEqual(expect.objectContaining({ notes: 'VIP', email: 'one@example.test' }));
    await staff.patch(`/api/v1/customers/${phone.id}`, { mobile: null }).expect(400);

    const customer = await registered();
    const refused = await staff
      .patch(`/api/v1/customers/${customer.id}`, { email: 'other@example.test' })
      .expect(400);
    expect(errorOf(refused).details).toEqual({
      fields: [expect.objectContaining({ field: 'email', code: 'READ_ONLY' })],
    });
    await staff.patch(`/api/v1/customers/${customer.id}`, { name: 'Renamed Customer' }).expect(200);
    const account = await ctx.db.user.findUniqueOrThrow({
      where: { id: ctx.seed.tenants.bareilly.users.customer },
    });
    expect(account.name).toBe('Renamed Customer');
    const entry = await ctx.db.auditLog.findFirstOrThrow({
      where: { action: 'customer.updated', entityId: customer.id },
    });
    expect(entry.changes).toEqual({ fields: ['name'] });
  });

  it('website registration creates the customer record', async () => {
    const visitor = await Browser.open(ctx, tenantHost('bareilly'));
    await visitor
      .post('/api/v1/auth/register', {
        name: 'Web Visitor',
        email: 'visitor@example.test',
        mobile: '9876500000',
        password: 'Window-Seat-Secure-2026!',
      })
      .expect(202);
    const found = (await list('?q=Web Visitor')).customers;
    expect(found).toEqual([
      expect.objectContaining({
        registered: true,
        mobile: '+919876500000',
        email: 'visitor@example.test',
      }),
    ]);
  });

  it('roles and isolation: read-only for the accountant; another company’s customer is 404', async () => {
    const accountant = await loginAs(ctx, 'bareilly', 'accountant');
    await accountant.get('/api/v1/customers').expect(200);
    await accountant.post('/api/v1/customers', { name: 'X', mobile: '9876543210' }).expect(403);
    const mine = (await list()).customers[0]!;
    const other = await loginAs(ctx, 'demo2', 'staff');
    await other.get(`/api/v1/customers/${mine.id}`).expect(404);
    await other.patch(`/api/v1/customers/${mine.id}`, { notes: 'x' }).expect(404);
    const otherOwner = await loginAs(ctx, 'demo2', 'owner');
    await otherOwner
      .post(`/api/v1/customers/${mine.id}/anonymise`, { reason: 'test request' })
      .expect(404);
    expect((await list('', other)).customers.every((c) => c.id !== mine.id)).toBe(true);
  });

  it('anonymise: Owner only, removes the personal details, closes the account, cannot be undone', async () => {
    const customer = await registered();
    const customerBrowser = await loginAs(ctx, 'bareilly', 'customer');
    const manager = await loginAs(ctx, 'bareilly', 'manager');
    await manager
      .post(`/api/v1/customers/${customer.id}/anonymise`, { reason: 'Customer asked by email' })
      .expect(403);
    const owner = await loginAs(ctx, 'bareilly', 'owner');
    const anonymised = data<CustomerView>(
      await owner
        .post(`/api/v1/customers/${customer.id}/anonymise`, { reason: 'Customer asked by email' })
        .expect(200),
    );
    expect(anonymised).toEqual(
      expect.objectContaining({
        name: 'Anonymised customer',
        mobile: null,
        email: null,
        notes: null,
        anonymised: true,
      }),
    );
    await customerBrowser.get('/api/v1/auth/me').expect(401);
    await clearRateLimits(ctx.redis);
    const again = await Browser.open(ctx, tenantHost('bareilly'));
    await again
      .post('/api/v1/auth/login', {
        email: demoEmail('bareilly', 'customer'),
        password: DEMO_PASSWORD,
      })
      .expect(401);
    await owner.patch(`/api/v1/customers/${customer.id}`, { notes: 'x' }).expect(409);
    await owner
      .post(`/api/v1/customers/${customer.id}/anonymise`, { reason: 'Customer asked by email' })
      .expect(409);
    const entry = await ctx.db.auditLog.findFirstOrThrow({
      where: { action: 'customer.anonymised' },
    });
    expect(entry.changes).toEqual({ reason: 'Customer asked by email', hadAccount: true });
    // The email can be used for a new registration.
    await again
      .post('/api/v1/auth/register', {
        name: 'Back Again',
        email: demoEmail('bareilly', 'customer'),
        password: 'Back-Again-Strong-2026',
      })
      .expect(202);
  });
});
