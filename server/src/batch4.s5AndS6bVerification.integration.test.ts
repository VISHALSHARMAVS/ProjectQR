import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import session from 'express-session';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let mongo: MongoMemoryServer | undefined;
let app: import('./app.js').ProjectQrApplication | undefined;
let uploadDirectory: string | undefined;

let DiningTable: typeof import('./models/DiningTable.js').DiningTable;
let MenuItem: typeof import('./models/MenuItem.js').MenuItem;
let Order: typeof import('./models/Order.js').Order;
let TableCart: typeof import('./models/TableCart.js').TableCart;

function agent() {
  return supertest.agent(app!.httpServer);
}

async function setupFixture(seed: string) {
  const owner = agent();
  const reg = await owner.post('/api/auth/register').send({
    restaurantName: `Batch4 ${seed}`,
    ownerName: 'Owner',
    email: `batch4-${seed}-${Date.now()}@example.com`,
    password: 'Password12345!'
  }).expect(201);
  const category = await owner.post('/api/categories').send({ name: 'Mains', displayOrder: 0 }).expect(201);
  const item = await owner.post('/api/menu').send({
    categoryId: category.body.category._id,
    name: 'Masala Dosa',
    pricePaise: 12000,
    dailyStock: 10,
    addons: [
      { name: 'Cheese', pricePaise: 1500 },
      { name: 'Butter', pricePaise: 1000 }
    ]
  }).expect(201);
  const item2 = await owner.post('/api/menu').send({
    categoryId: category.body.category._id,
    name: 'Filter Coffee',
    pricePaise: 5000
  }).expect(201);
  const table = await owner.post('/api/tables').send({ label: 'T1', capacity: 6 }).expect(201);
  const tableId = String(table.body.table.id);
  const qr = await owner.post(`/api/tables/${tableId}/qr`).expect(200);
  const token = new URL(qr.body.url as string).pathname.split('/').pop()!;
  return {
    owner,
    restaurantId: String(reg.body.restaurant.id),
    itemId: String(item.body.item._id),
    item2Id: String(item2.body.item._id),
    tableId,
    token
  };
}

describe('Batch 4: S5 Shared-Cart Concurrency & S6B Edge Interleavings', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ binary: { checkMD5: true } });
    const uri = mongo.getUri('mesa_batch4');
    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'mesa-batch4-'));
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('MONGODB_URI', uri);
    vi.stubEnv('COOKIE_SECURE', 'false');
    vi.stubEnv('EMAIL_MODE', 'mock');
    vi.stubEnv('OTP_MODE', 'mock');
    vi.stubEnv('CLIENT_ORIGIN', 'http://localhost:5173');
    vi.stubEnv('SESSION_SECRET', 'batch4-session-secret-0000000000000000');
    vi.stubEnv('PAYMENT_ENCRYPTION_KEY', 'batch4-payment-secret-0000000000000000');
    vi.stubEnv('UPLOAD_DIR', uploadDirectory);
    vi.stubEnv('PUBLIC_APP_URL', 'http://localhost:5173');

    const { connectDatabase } = await import('./config/database.js');
    const { createApplication } = await import('./app.js');
    ({ DiningTable } = await import('./models/DiningTable.js'));
    ({ MenuItem } = await import('./models/MenuItem.js'));
    ({ Order } = await import('./models/Order.js'));
    ({ TableCart } = await import('./models/TableCart.js'));

    await connectDatabase();
    app = createApplication(new session.MemoryStore());
    await new Promise<void>((resolve) => app!.httpServer.listen(0, '127.0.0.1', () => resolve()));
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      if (!app?.httpServer.listening) return resolve();
      app.httpServer.close(() => resolve());
    });
    await mongoose.disconnect();
    await mongo?.stop();
    if (uploadDirectory) await rm(uploadDirectory, { recursive: true, force: true });
    vi.unstubAllEnvs();
  }, 30_000);

  describe('S5 shared-cart concurrency & recovery', () => {
    it('preserves concurrent quantity edits across distinct lines and supports subsequent cart-generation orders', async () => {
      const fx = await setupFixture('s5-qty-gen');
      const g1 = agent();
      const g2 = agent();
      const joined = await g1.post('/api/customer/quick-join').send({ token: fx.token, name: 'G1' }).expect(200);
      await g2.post('/api/customer/quick-join').send({ token: fx.token, name: 'G2', pin: joined.body.table.pin }).expect(200);

      // Concurrent edits to distinct dishes/addons must not lose either update
      await Promise.all([
        g1.post('/api/customer/cart/items').send({
          token: fx.token, menuItemId: fx.itemId, quantity: 2, selectedAddons: [{ name: 'Cheese', pricePaise: 1500 }]
        }).expect(200),
        g2.post('/api/customer/cart/items').send({
          token: fx.token, menuItemId: fx.item2Id, quantity: 3
        }).expect(200)
      ]);

      const cart = await g1.get('/api/customer/cart').query({ token: fx.token }).expect(200);
      expect(cart.body.items).toHaveLength(2);
      expect(cart.body.items.find((i: { menuItemId: string }) => i.menuItemId === fx.itemId)?.quantity).toBe(2);
      expect(cart.body.items.find((i: { menuItemId: string }) => i.menuItemId === fx.item2Id)?.quantity).toBe(3);

      // Generation 1 checkout + idempotent retry returns same order
      const firstCheckout = await g1.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'batch4-s5-gen1-key',
        items: [{ menuItemId: fx.itemId, quantity: 2, selectedAddons: [{ name: 'Cheese', pricePaise: 1500 }] }]
      }).expect(201);
      const retryCheckout = await g1.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'batch4-s5-gen1-key',
        items: [{ menuItemId: fx.itemId, quantity: 2, selectedAddons: [{ name: 'Cheese', pricePaise: 1500 }] }]
      }).expect(200);
      expect(retryCheckout.body.order.id).toBe(firstCheckout.body.order.id);

      // Generation 2: guest adds a new item and places a legitimate second order
      await g2.post('/api/customer/cart/items').send({
        token: fx.token, menuItemId: fx.item2Id, quantity: 1
      }).expect(200);
      const secondCheckout = await g2.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'batch4-s5-gen2-key',
        items: [{ menuItemId: fx.item2Id, quantity: 1 }]
      }).expect(201);
      expect(secondCheckout.body.order.id).not.toBe(firstCheckout.body.order.id);
    });

    it('blocks cart edits while checkout is in-flight and releases claim + rolls back stock on interrupted save', async () => {
      const fx = await setupFixture('s5-inflight');
      const g1 = agent();
      const g2 = agent();
      const joined = await g1.post('/api/customer/quick-join').send({ token: fx.token, name: 'G1' }).expect(200);
      await g2.post('/api/customer/quick-join').send({ token: fx.token, name: 'G2', pin: joined.body.table.pin }).expect(200);

      await g1.post('/api/customer/cart/items').send({
        token: fx.token, menuItemId: fx.itemId, quantity: 2
      }).expect(200);

      // Pause Order.prototype.save while checkout holds activeCheckout claim
      let allowSave!: () => void;
      let reachedSave!: () => void;
      const resume = new Promise<void>((r) => { allowSave = r; });
      const paused = new Promise<void>((r) => { reachedSave = r; });
      const origSave = Order.prototype.save;
      const saveSpy = vi.spyOn(Order.prototype, 'save').mockImplementationOnce(async function (this: unknown, ..._args: unknown[]) {
        reachedSave();
        await resume;
        throw new Error('Simulated interrupted DB write');
      });

      const failedCheckout = g1.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'batch4-s5-fail-1',
        items: [{ menuItemId: fx.itemId, quantity: 2 }]
      }).then((r) => r);

      try {
        await paused;
        // Concurrent cart edit while checkout is processing must be rejected (409)
        await g2.post('/api/customer/cart/items').send({
          token: fx.token, menuItemId: fx.item2Id, quantity: 1
        }).expect(409);
      } finally {
        allowSave();
        const res = await failedCheckout;
        expect(res.status).toBe(500);
        saveSpy.mockImplementation(origSave);
      }

      // Stock must be rolled back (still 10) and activeCheckout claim released so retry succeeds!
      const itemDoc = await MenuItem.findById(fx.itemId).select('dailyStock').lean();
      expect(itemDoc?.dailyStock).toBe(10);
      const cartDoc = await TableCart.findOne({ tableId: fx.tableId, tabId: 'main' }).lean();
      expect(cartDoc?.activeCheckout).toBeNull();

      await g1.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'batch4-s5-retry-ok',
        items: [{ menuItemId: fx.itemId, quantity: 2 }]
      }).expect(201);
    });
  });

  describe('S6B edge interleavings & legacy visitId compatibility', () => {
    it('aborts in-flight order creation if table is vacated concurrently and rolls back stock', async () => {
      const fx = await setupFixture('s6b-vacate-race');
      const g1 = agent();
      await g1.post('/api/customer/quick-join').send({ token: fx.token, name: 'G1' }).expect(200);

      // Pause DiningTable.findOneAndUpdate (tableGuard) in POST /api/customer/orders while vacate runs
      let allowGuard!: () => void;
      let reachedGuard!: () => void;
      const resume = new Promise<void>((r) => { allowGuard = r; });
      const paused = new Promise<void>((r) => { reachedGuard = r; });
      const rawFindOneAndUpdate = DiningTable.collection.findOneAndUpdate.bind(DiningTable.collection);
      let intercepted = false;
      const spy = vi.spyOn(DiningTable.collection, 'findOneAndUpdate').mockImplementation(async function (...args) {
        const filter = (args[0] ?? {}) as Record<string, unknown>;
        if (!intercepted && 'currentVisitId' in filter && 'active' in filter) {
          intercepted = true;
          reachedGuard();
          await resume;
        }
        return rawFindOneAndUpdate(...args);
      });

      const orderAttempt = g1.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'batch4-vacate-race',
        items: [{ menuItemId: fx.itemId, quantity: 3 }]
      }).then((r) => r);

      try {
        await paused;
        await fx.owner.post(`/api/tables/${fx.tableId}/vacate`).expect(200);
      } finally {
        allowGuard();
        const res = await orderAttempt;
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe('TABLE_VACATED');
        spy.mockRestore();
      }

      // Stock rolled back and no stale-visit order saved
      expect((await MenuItem.findById(fx.itemId).select('dailyStock').lean())?.dailyStock).toBe(10);
      expect(await Order.countDocuments({ tableId: fx.tableId })).toBe(0);
    });

    it('handles legacy orders missing visitId and reused QR codes across visits', async () => {
      const fx = await setupFixture('s6b-legacy-qr');
      const g1 = agent();
      await g1.post('/api/customer/quick-join').send({ token: fx.token, name: 'Legacy Guest' }).expect(200);

      // Insert a legacy unpaid order (visitId: null) created before vacate
      await Order.create({
        restaurantId: fx.restaurantId,
        tableId: fx.tableId,
        visitId: null,
        idempotencyKey: 'legacy-unpaid-order',
        orderNumber: `LEG-${Date.now()}`,
        items: [{ menuItemId: fx.itemId, name: 'Masala Dosa', unitPricePaise: 12000, quantity: 1, subtotalPaise: 12000 }],
        subtotalPaise: 12000,
        totalPaise: 12000,
        status: 'DELIVERED',
        paymentStatus: 'UNPAID',
        createdAt: new Date(Date.now() - 60_000)
      });

      // Staff vacates table (sets clearedAt + new currentVisitId, resets PIN)
      await fx.owner.post(`/api/tables/${fx.tableId}/vacate`).expect(200);

      // Next guest reuses the same table QR token without PIN -> starts Visit 2
      const g2 = agent();
      await g2.post('/api/customer/quick-join').send({ token: fx.token, name: 'Visit 2 Guest' }).expect(200);
      const o2 = await g2.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'batch4-reused-qr-v2',
        items: [{ menuItemId: fx.item2Id, quantity: 1 }]
      }).expect(201);
      const id2 = String(o2.body.order.id);
      for (const status of ['ACCEPTED', 'PREPARING', 'READY', 'DELIVERED']) {
        await fx.owner.patch(`/api/restaurant/orders/${id2}/status`).send({ status }).expect(200);
      }
      await fx.owner.patch(`/api/restaurant/orders/${id2}/settle`).send({ paymentMethod: 'CASH' }).expect(200);

      // Visit 2 clears cleanly despite legacy pre-vacate order missing visitId
      expect((await DiningTable.findById(fx.tableId))?.needsClearing).toBe(true);
    });
  });
});
