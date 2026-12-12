import { mkdtemp, rmdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import session from 'express-session';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Opt in while Gate 0 fixes are pending. These tests describe desired behavior.
describe.skipIf(process.env.MESA_GATE0_REGRESSION !== '1')('Gate 0 regressions', () => {
  let mongo: MongoMemoryServer | undefined;
  let app: import('./app.js').ProjectQrApplication | undefined;
  let uploadDirectory: string | undefined;
  let Order: typeof import('./models/Order.js').Order;
  let ServiceRequest: typeof import('./models/ServiceRequest.js').ServiceRequest;
  let DiningTable: typeof import('./models/DiningTable.js').DiningTable;
  let CustomerSession: typeof import('./models/CustomerSession.js').CustomerSession;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ binary: { checkMD5: true } });
    const uri = mongo.getUri('mesa_gate0');
    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'mesa-gate0-'));
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('MONGODB_URI', uri);
    vi.stubEnv('COOKIE_SECURE', 'false');
    vi.stubEnv('EMAIL_MODE', 'mock');
    vi.stubEnv('OTP_MODE', 'mock');
    vi.stubEnv('CLIENT_ORIGIN', 'http://localhost:5173');
    vi.stubEnv('PUBLIC_APP_URL', 'http://localhost:5173');
    vi.stubEnv('UPLOAD_DIR', uploadDirectory);
    const { createApplication } = await import('./app.js');
    ({ Order } = await import('./models/Order.js'));
    ({ ServiceRequest } = await import('./models/ServiceRequest.js'));
    ({ DiningTable } = await import('./models/DiningTable.js'));
    ({ CustomerSession } = await import('./models/CustomerSession.js'));
    await mongoose.connect(uri);
    app = createApplication(new session.MemoryStore());
    const server = app.httpServer;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
  }, 120_000);

  afterAll(async () => {
    if (app) await new Promise<void>((resolve) => app!.io.close(() => resolve()));
    await mongoose.disconnect();
    await mongo?.stop();
    if (uploadDirectory) await rmdir(uploadDirectory);
    vi.unstubAllEnvs();
  });

  const agent = () => supertest.agent(app!.httpServer);

  async function ownerFixture(label: string) {
    const owner = agent();
    const signup = await owner.post('/api/auth/register').send({
      restaurantName: `Gate 0 ${label}`, ownerName: 'Test Owner',
      email: `gate0-${label}@example.test`, password: 'Gate0-Fake-Password123'
    }).expect(201);
    const category = await owner.post('/api/categories').send({ name: 'Mains' }).expect(201);
    return { owner, restaurantId: String(signup.body.restaurant.id), categoryId: String(category.body.category._id) };
  }

  async function tableFixture(label: string) {
    const fixture = await ownerFixture(label);
    const table = await fixture.owner.post('/api/tables').send({ label: 'Table 1', capacity: 4 }).expect(201);
    const tableId = String(table.body.table.id);
    const qr = await fixture.owner.post(`/api/tables/${tableId}/qr`).expect(200);
    const token = new URL(qr.body.url as string).pathname.split('/').pop()!;
    return { ...fixture, tableId, token };
  }

  async function itemFixture(fixture: Awaited<ReturnType<typeof ownerFixture>>, extra: Record<string, unknown> = {}) {
    const created = await fixture.owner.post('/api/menu').send({
      categoryId: fixture.categoryId, name: 'Grilled toast', pricePaise: 12000, ...extra
    }).expect(201);
    return String(created.body.item._id);
  }

  async function sharedGuests(token: string) {
    const first = agent();
    const second = agent();
    const joined = await first.post('/api/customer/quick-join').send({ token, name: 'First Guest' }).expect(200);
    const pin = joined.body.table.pin as string;
    expect(pin).toMatch(/^\d{4}$/);
    await second.post('/api/customer/quick-join').send({ token, name: 'Second Guest', pin }).expect(200);
    return { first, second };
  }

  it('C1 changes a price without resetting omitted menu fields', async () => {
    const fixture = await ownerFixture('patch-defaults');
    const variants = [{ name: 'Large', pricePaise: 14500 }];
    const addons = [{ name: 'Cheese', pricePaise: 1500 }];
    const itemId = await itemFixture(fixture, { description: 'Toasted on a griddle', dailyStock: 7, available: false, variants, addons });
    await fixture.owner.patch(`/api/menu/${itemId}`).send({ pricePaise: 13000 }).expect(200);
    const read = await fixture.owner.get('/api/menu').expect(200);
    expect(read.body.items).toEqual(expect.arrayContaining([expect.objectContaining({
      _id: itemId, pricePaise: 13000, description: 'Toasted on a griddle', dailyStock: 7, available: false,
      variants: [expect.objectContaining(variants[0]!)], addons: [expect.objectContaining(addons[0]!)]
    })]));
  });

  it('C1 allows a price-only edit without altering an existing dish code', async () => {
    const fixture = await ownerFixture('coded-patch');
    const item = await itemFixture(fixture, { ean: 'GATE0-TOAST' });
    const changed = await fixture.owner.patch(`/api/menu/${item}`).send({ pricePaise: 13000 }).expect(200);
    expect(changed.body.item).toMatchObject({ pricePaise: 13000, ean: 'GATE0-TOAST' });
    await fixture.owner.patch(`/api/menu/${item}`).send({ ean: ' gate0-toast ' }).expect(200);
    await fixture.owner.patch(`/api/menu/${item}`).send({ ean: '' }).expect(409);
    await fixture.owner.patch(`/api/menu/${item}`).send({ ean: 'DIFFERENT' }).expect(409);
  });

  it('C1 honors explicit clears and preserves omitted nested nutrition and translations', async () => {
    const fixture = await ownerFixture('explicit-patch');
    const item = await itemFixture(fixture, {
      description: 'Griddle', dailyStock: 7, preparationMinutes: 5, roomServicePricePaise: 14000,
      variants: [{ name: 'Large', pricePaise: 14500 }], addons: [{ name: 'Cheese', pricePaise: 1500 }],
      nutrition: { caloriesKcal: 240, proteinG: 10 },
      translations: { hi: { name: 'Toast', description: 'Griddle' }, mr: { name: 'Bread' } }
    });
    const updated = await fixture.owner.patch(`/api/menu/${item}`).send({
      available: false, dailyStock: null, preparationMinutes: null, roomServicePricePaise: null,
      description: '', variants: [], addons: [], nutrition: { proteinG: null }, translations: { hi: { description: '' } }
    }).expect(200);
    expect(updated.body.item).toMatchObject({
      available: false, dailyStock: null, preparationMinutes: null, roomServicePricePaise: null,
      description: '', variants: [], addons: [], nutrition: { caloriesKcal: 240, proteinG: null },
      translations: { hi: { name: 'Toast', description: '' }, mr: { name: 'Bread' } }
    });
    // Restocking must preserve the explicit pause above. Only the owner can resume sales.
    const patch = async (body: Record<string, unknown>) =>
      (await fixture.owner.patch(`/api/menu/${item}`).send(body).expect(200)).body.item;
    expect(await patch({ dailyStock: 3 })).toMatchObject({ available: false, dailyStock: 3 });
    expect(await patch({ available: true })).toMatchObject({ available: true, manualAvailable: true });
    expect(await patch({ dailyStock: 0 })).toMatchObject({ available: false, manualAvailable: true, reason: 'DAILY_LIMIT' });
    expect(await patch({ dailyStock: 3 })).toMatchObject({ available: true, manualAvailable: true });
    expect((await fixture.owner.patch(`/api/menu/${item}/stock`).send({ dailyStock: 0 }).expect(200)).body.item)
      .toMatchObject({ available: false, manualAvailable: true });
  });

  it('C1 keeps omitted category fields and accepts explicit false and empty text', async () => {
    const { owner } = await ownerFixture('category-patch');
    const created = await owner.post('/api/categories').send({
      name: 'Snacks', description: 'Small plates', displayOrder: 7, active: false,
      translations: { hi: { name: 'Snacks', description: 'Small plates' }, mr: { name: 'Bites' } }
    }).expect(201);
    const url = `/api/categories/${created.body.category._id}`;
    const renamed = await owner.patch(url).send({ name: 'Starters' }).expect(200);
    expect(renamed.body.category).toMatchObject({ name: 'Starters', description: 'Small plates', displayOrder: 7, active: false });
    const cleared = await owner.patch(url).send({ description: '', active: false, translations: { hi: { description: '' } } }).expect(200);
    expect(cleared.body.category).toMatchObject({
      description: '', active: false, displayOrder: 7,
      translations: { hi: { name: 'Snacks', description: '' }, mr: { name: 'Bites' } }
    });
  });

  it('C1 rejects empty, unknown, malformed and invalid menu and category patches', async () => {
    const fixture = await ownerFixture('invalid-patch');
    const item = await itemFixture(fixture);
    const menu = `/api/menu/${item}`;
    const category = `/api/categories/${fixture.categoryId}`;
    for (const body of [{}, { unknownField: true }, { translations: {} }, { translations: { hi: {} } }, { active: 'false' }]) {
      await fixture.owner.patch(category).send(body).expect(400);
    }
    for (const body of [{}, { unknownField: true }, { nutrition: {} }, { pricePaise: -1 }, { available: 'false' }]) {
      await fixture.owner.patch(menu).send(body).expect(400);
    }
  });

  it('P1 surfaces the oldest pending kitchen ticket when the queue fills', async () => {
    const fixture = await tableFixture('order-queue');
    const itemId = await itemFixture(fixture);
    const base = Date.UTC(2026, 0, 1);
    const orders = await Order.insertMany(Array.from({ length: 101 }, (_, i) => ({
      restaurantId: fixture.restaurantId, tableId: fixture.tableId,
      orderNumber: `QUEUE-${i}`, idempotencyKey: `order-queue-${i}`, status: 'NEW',
      items: [{ menuItemId: itemId, name: 'Grilled toast', unitPricePaise: 12000, quantity: 1, subtotalPaise: 12000 }],
      subtotalPaise: 12000, totalPaise: 12000, createdAt: new Date(base + Math.floor(i / 3) * 1000)
    })));
    const board = await fixture.owner.get('/api/restaurant/orders?status=NEW').expect(200);
    expect(board.body.pendingCounts.NEW).toBe(101);
    expect(board.body.orders).toHaveLength(100);
    expect(typeof board.body.nextCursor).toBe('string');
    const next = await fixture.owner.get('/api/restaurant/orders')
      .query({ status: 'NEW', cursor: board.body.nextCursor }).expect(200);
    const visible = [...board.body.orders, ...next.body.orders].map(({ id }) => id);
    expect(visible).toEqual(orders.map(({ _id }) => String(_id)));
    expect(next.body.nextCursor).toBeNull();
    await fixture.owner.get('/api/restaurant/orders').query({ cursor: 'invalid' }).expect(400);

    await fixture.owner.patch(`/api/restaurant/orders/${visible[0]}/status`).send({ status: 'ACCEPTED' }).expect(200);
    const active = await fixture.owner.get('/api/restaurant/orders').query({ status: 'ACTIVE' }).expect(200);
    expect(active.body.pendingCounts).toMatchObject({ NEW: 100, ACCEPTED: 1 });
    expect(active.body.orders[0]).toMatchObject({ id: visible[0], status: 'ACCEPTED' });
    const history = await fixture.owner.get('/api/restaurant/orders').expect(200);
    expect(history.body.orders[0].id).toBe(visible.at(-1));
  });

  it('P1 surfaces the oldest unresolved assistance request when the queue fills', async () => {
    const fixture = await tableFixture('assistance-queue');
    const base = Date.UTC(2026, 0, 1);
    const requests = await ServiceRequest.insertMany(Array.from({ length: 31 }, (_, i) => ({
      restaurantId: fixture.restaurantId, tableId: fixture.tableId, type: 'WAITER', status: 'PENDING',
      createdAt: new Date(base + Math.floor(i / 3) * 1000)
    })));
    const pending = await fixture.owner.get('/api/restaurant/service-requests').expect(200);
    expect(pending.body.pendingCount).toBe(31);
    expect(pending.body.requests).toHaveLength(30);
    expect(typeof pending.body.nextCursor).toBe('string');
    const next = await fixture.owner.get('/api/restaurant/service-requests').query({ cursor: pending.body.nextCursor }).expect(200);
    const visible = [...pending.body.requests, ...next.body.requests].map(({ id }) => id);
    expect(visible).toEqual(requests.map(({ _id }) => String(_id)));
    expect(next.body.nextCursor).toBeNull();
    await fixture.owner.get('/api/restaurant/service-requests').query({ cursor: 'invalid' }).expect(400);
    await fixture.owner.patch(`/api/restaurant/service-requests/${visible[0]}/resolve`).send({}).expect(200);
    const remaining = await fixture.owner.get('/api/restaurant/service-requests').expect(200);
    expect(remaining.body.pendingCount).toBe(30);
    expect(remaining.body.requests[0].id).toBe(visible[1]);
  });

  it('S3 permits guests on the same shared bill and enforces HTTP session lifecycle', async () => {
    const fixture = await tableFixture('shared-session-lifecycle');
    const itemId = await itemFixture(fixture);
    const { first, second } = await sharedGuests(fixture.token);
    const placed = await first.post('/api/customer/orders').send({
      token: fixture.token, idempotencyKey: 'gate0-shared-access', items: [{ menuItemId: itemId, quantity: 1 }]
    }).expect(201);
    const orderId = placed.body.order.id;
    const orderUrl = `/api/customer/orders/${orderId}`;
    const list = await second.get('/api/customer/orders').query({ token: fixture.token }).expect(200);
    expect(list.body.orders.map(({ id }: { id: string }) => id)).toContain(orderId);
    await second.get(orderUrl).query({ token: fixture.token }).expect(200);
    await second.post('/api/customer/logout').expect(204);
    await second.get(orderUrl).query({ token: fixture.token }).expect(401);

    const activeSessions = { tableId: fixture.tableId, revokedAt: null };
    await CustomerSession.updateMany(activeSessions, { $set: { revokedAt: new Date() } });
    await first.get(orderUrl).query({ token: fixture.token }).expect(401);
    const nextGuest = agent();
    await nextGuest.post('/api/customer/quick-join').send({
      token: fixture.token, name: 'Next Guest', pin: (await DiningTable.findById(fixture.tableId))?.currentPin
    }).expect(200);
    await nextGuest.get(orderUrl).query({ token: fixture.token }).expect(200);
    await CustomerSession.updateMany(activeSessions, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    await nextGuest.get(orderUrl).query({ token: fixture.token }).expect(401);
  });

  it.each(['unpaid delivered order', 'separate bill in preparation'] as const)(
    'S6B keeps an occupied table out of clearing with an %s',
    async (otherOrder) => {
      const fixture = await tableFixture(otherOrder === 'unpaid delivered order' ? 'clearing-unpaid' : 'clearing-separate');
      const itemId = await itemFixture(fixture);
      const first = agent();
      await first.post('/api/customer/quick-join').send({ token: fixture.token, name: 'First Guest' }).expect(200);
      const second = otherOrder === 'separate bill in preparation' ? agent() : first;
      if (second !== first) {
        await second.post('/api/customer/quick-join')
          .send({ token: fixture.token, name: 'Second Guest', separateTab: true }).expect(200);
      }
      async function place(guest: typeof first, key: string, steps: string[]) {
        const placed = await guest.post('/api/customer/orders').send({
          token: fixture.token, idempotencyKey: key, items: [{ menuItemId: itemId, quantity: 1 }]
        }).expect(201);
        const url = `/api/restaurant/orders/${placed.body.order.id}`;
        for (const status of steps) await fixture.owner.patch(`${url}/status`).send({ status }).expect(200);
        return { url, id: placed.body.order.id, tabId: placed.body.order.tabId };
      }

      const paid = await place(first, 'gate0-clearing-first', ['ACCEPTED', 'PREPARING', 'READY']);
      const outstanding = await place(second, 'gate0-clearing-second', otherOrder === 'unpaid delivered order'
        ? ['ACCEPTED', 'PREPARING', 'READY', 'DELIVERED'] : ['ACCEPTED', 'PREPARING']);
      if (second !== first) expect(outstanding.tabId).not.toBe(paid.tabId);
      const broadcast = vi.spyOn(app!.io.sockets.adapter, 'broadcast');
      try {
        await Promise.all([
          fixture.owner.patch(`${paid.url}/status`).send({ status: 'DELIVERED' }).expect(200),
          fixture.owner.patch(`${paid.url}/settle`).send({ paymentMethod: 'CASH' }).expect(200)
        ]);
        expect(await Order.findById(paid.id)).toMatchObject({ status: 'DELIVERED', paymentStatus: 'PAID' });
        expect(await Order.findById(outstanding.id)).toMatchObject({ paymentStatus: 'UNPAID', totalPaise: 12000 });
        expect(await CustomerSession.countDocuments({ tableId: fixture.tableId, revokedAt: null, expiresAt: { $gt: new Date() } }))
          .toBe(second === first ? 1 : 2);
        const table = await DiningTable.findById(fixture.tableId);
        const clearingEvents = broadcast.mock.calls.filter(([packet]) =>
          Array.isArray(packet.data) && packet.data[0] === 'table:clearing_needed').length;
        expect({ needsClearing: table?.needsClearing, clearingEvents }).toEqual({ needsClearing: false, clearingEvents: 0 });
      } finally {
        broadcast.mockRestore();
      }
    }
  );

  it.each(['empty', 'existing'] as const)('S5 retains both add-on selections for an %s shared cart', async (cartState) => {
    const fixture = await tableFixture(`cart-options-${cartState}`);
    const cheese = { name: 'Cheese', pricePaise: 1500 };
    const butter = { name: 'Butter', pricePaise: 1000 };
    const itemId = await itemFixture(fixture, { addons: [cheese, butter] });
    const { first, second } = await sharedGuests(fixture.token);
    const line = { token: fixture.token, menuItemId: itemId, quantity: 1 };
    if (cartState === 'existing') {
      await first.post('/api/customer/cart/items').send(line).expect(200);
    }
    await Promise.all([
      first.post('/api/customer/cart/items').send({ ...line, selectedAddons: [cheese] }).expect(200),
      second.post('/api/customer/cart/items').send({ ...line, selectedAddons: [butter] }).expect(200)
    ]);
    const cart = await first.get('/api/customer/cart').query({ token: fixture.token }).expect(200);
    const extras = (cart.body.items as { selectedAddons: { name: string }[] }[])
      .map(({ selectedAddons }) => selectedAddons.map(({ name }) => name).join(',')).sort();
    expect(extras).toEqual(cartState === 'existing' ? ['', 'Butter', 'Cheese'] : ['Butter', 'Cheese']);
  });

  it('S5 creates one ticket when both diners confirm the same shared-cart snapshot', async () => {
    const fixture = await tableFixture('checkout');
    const itemId = await itemFixture(fixture);
    const { first, second } = await sharedGuests(fixture.token);
    await first.post('/api/customer/cart/items').send({ token: fixture.token, menuItemId: itemId, quantity: 1 }).expect(200);
    const [a, b] = await Promise.all([
      first.get('/api/customer/cart').query({ token: fixture.token }).expect(200),
      second.get('/api/customer/cart').query({ token: fixture.token }).expect(200)
    ]);
    expect(a.body.items).toEqual(b.body.items);
    expect(a.body.items).toHaveLength(1);
    const checkout = { token: fixture.token, items: [{ menuItemId: itemId, quantity: 1, expectedUnitPricePaise: 12000 }] };
    const responses = await Promise.all([
      first.post('/api/customer/orders').send({ ...checkout, idempotencyKey: 'gate0-checkout-a' }),
      second.post('/api/customer/orders').send({ ...checkout, idempotencyKey: 'gate0-checkout-b' })
    ]);
    const queue = await fixture.owner.get('/api/restaurant/orders').expect(200);
    expect({ tickets: queue.body.orders.length, responses: responses.map(({ status }) => status) })
      .toMatchObject({ tickets: 1 });
  });

  it.each(['PREPARING', 'DELIVERED'] as const)('S6 preserves a concurrent transition to %s during cash settlement', async (nextStatus) => {
    const fixture = await tableFixture(`cash-settlement-${nextStatus.toLowerCase()}`);
    const itemId = await itemFixture(fixture);
    const placed = await fixture.owner.post('/api/restaurant/orders').send({
      tableId: fixture.tableId, items: [{ menuItemId: itemId, quantity: 1 }]
    }).expect(201);
    const id = String(placed.body.order.id);
    expect(placed.body.order.status).toBe('ACCEPTED');
    if (nextStatus === 'DELIVERED') {
      await fixture.owner.patch(`/api/restaurant/orders/${id}/status`).send({ status: 'PREPARING' }).expect(200);
      await fixture.owner.patch(`/api/restaurant/orders/${id}/status`).send({ status: 'READY' }).expect(200);
    }

    // Pause only the settlement's database write. Both requests still use real HTTP handlers and MongoDB.
    let allowWrite!: () => void;
    let reachedWrite!: () => void;
    const resume = new Promise<void>((resolve) => { allowWrite = resolve; });
    const paused = new Promise<void>((resolve) => { reachedWrite = resolve; });
    const collection = Order.collection;
    const write = collection.findOneAndUpdate.bind(collection);
    const barrier = vi.spyOn(collection, 'findOneAndUpdate').mockImplementationOnce(async (...args) => {
      reachedWrite();
      await resume;
      return write(...args);
    });
    const settlement = fixture.owner.patch(`/api/restaurant/orders/${id}/settle`)
      .send({ paymentMethod: 'CASH' }).then((response) => response);
    try {
      await Promise.race([paused, settlement.then(({ status }) => { throw new Error(`Settlement returned ${status} before write barrier`); })]);
      const transition = await fixture.owner.patch(`/api/restaurant/orders/${id}/status`).send({ status: nextStatus }).expect(200);
      expect(transition.body.order.table.needsClearing).toBe(false);
    } finally {
      allowWrite();
      await settlement.finally(() => barrier.mockRestore());
    }
    expect((await settlement).status).toBe(200);
    const read = await fixture.owner.get('/api/restaurant/orders').expect(200);
    expect(read.body.orders).toEqual(expect.arrayContaining([expect.objectContaining({
      id, status: nextStatus, paymentStatus: 'PAID', table: expect.objectContaining({ needsClearing: nextStatus === 'DELIVERED' })
    })]));
  });

  it.each(['ACCEPTED', 'PREPARING', 'READY', 'DELIVERED'] as const)(
    'S6 settles %s without writing kitchen history and only signals clearing after delivery',
    async (status) => {
      const fixture = await tableFixture(`settle-${status.toLowerCase()}`);
      const itemId = await itemFixture(fixture);
      const placed = await fixture.owner.post('/api/restaurant/orders').send({
        tableId: fixture.tableId, items: [{ menuItemId: itemId, quantity: 1 }]
      }).expect(201);
      const id = String(placed.body.order.id);
      const url = `/api/restaurant/orders/${id}`;
      const progression = ['ACCEPTED', 'PREPARING', 'READY', 'DELIVERED'] as const;
      let before = placed.body.order;
      for (const step of progression.slice(1, progression.indexOf(status) + 1)) {
        before = (await fixture.owner.patch(`${url}/status`).send({ status: step }).expect(200)).body.order;
      }
      const broadcast = vi.spyOn(app!.io.sockets.adapter, 'broadcast');
      const clearingCount = () => broadcast.mock.calls.filter(([packet]) =>
        Array.isArray(packet.data) && packet.data[0] === 'table:clearing_needed').length;
      try {
        const settled = await fixture.owner.patch(`${url}/settle`).send({ paymentMethod: 'CASH', discountPaise: 500 }).expect(200);
        const delivered = status === 'DELIVERED';
        expect(settled.body.order).toMatchObject({
          id, status, statusHistory: before.statusHistory, paymentStatus: 'PAID', paymentMethod: 'CASH',
          discountPaise: 500, finalPaidPaise: 11500, table: { needsClearing: delivered }
        });
        expect(clearingCount()).toBe(delivered ? 1 : 0);
        expect((await DiningTable.findById(fixture.tableId))?.needsClearing).toBe(delivered);
        if (!delivered) {
          for (const step of progression.slice(progression.indexOf(status) + 1)) {
            await fixture.owner.patch(`${url}/status`).send({ status: step }).expect(200);
          }
          expect(clearingCount()).toBe(1);
          expect((await DiningTable.findById(fixture.tableId))?.needsClearing).toBe(true);
        }
      } finally {
        broadcast.mockRestore();
      }
      await fixture.owner.patch(`${url}/settle`).send({ paymentMethod: 'CARD' }).expect(409);
      const saved = await Order.findById(id);
      expect(saved).toMatchObject({ paymentStatus: 'PAID', paymentMethod: 'CASH', finalPaidPaise: 11500 });
    }
  );

  it('S6 refuses to settle a rejected order and preserves its kitchen history', async () => {
    const fixture = await tableFixture('settle-rejected');
    const itemId = await itemFixture(fixture);
    const guest = agent();
    await guest.post('/api/customer/quick-join').send({ token: fixture.token, name: 'Test Guest' }).expect(200);
    const order = await guest.post('/api/customer/orders').send({
      token: fixture.token, idempotencyKey: 'gate0-reject-and-settle', items: [{ menuItemId: itemId, quantity: 1 }]
    }).expect(201);
    const url = `/api/restaurant/orders/${order.body.order.id}`;
    const rejected = await fixture.owner.patch(`${url}/status`).send({ status: 'REJECTED', rejectionReason: 'Test rejection' }).expect(200);
    const blocked = await fixture.owner.patch(`${url}/settle`).send({ paymentMethod: 'CASH' }).expect(400);
    expect(blocked.body.error.code).toBe('INVALID_STATE');
    const orders = await fixture.owner.get('/api/restaurant/orders').expect(200);
    expect(orders.body.orders[0]).toMatchObject({
      status: 'REJECTED', statusHistory: rejected.body.order.statusHistory, paymentStatus: 'UNPAID'
    });
  });
});
