import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import session from 'express-session';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { io as createSocketClient, type Socket } from 'socket.io-client';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let mongo: MongoMemoryServer | undefined;
let app: import('./app.js').ProjectQrApplication | undefined;
let uploadDirectory: string | undefined;
let baseUrl = '';

let DiningTable: typeof import('./models/DiningTable.js').DiningTable;
let Order: typeof import('./models/Order.js').Order;
let CustomerSession: typeof import('./models/CustomerSession.js').CustomerSession;
let tryMarkTableForClearing: typeof import('./utils/tableLifecycle.js').tryMarkTableForClearing;

function agent() {
  return supertest.agent(app!.httpServer);
}

function extractCookies(setCookieHeader: string[] | string | undefined): string {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  return list.map((c) => c.split(';', 1)[0]).join('; ');
}

function connectSocket(cookie: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: cookie ? { cookie } : {},
      reconnection: false
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('Socket connect timeout'));
    }, 5000);
    socket.once('connection:ready', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(err);
    });
  });
}

async function setupTableFixture(slugSeed: string) {
  const owner = agent();
  const reg = await owner.post('/api/auth/register').send({
    restaurantName: `Batch3 ${slugSeed}`,
    ownerName: 'Owner',
    email: `batch3-${slugSeed}-${Date.now()}@example.com`,
    password: 'Password12345!'
  }).expect(201);
  const category = await owner.post('/api/categories').send({ name: 'Mains', displayOrder: 0 }).expect(201);
  const item = await owner.post('/api/menu').send({
    categoryId: category.body.category._id,
    name: 'Paneer Tikka',
    pricePaise: 12000
  }).expect(201);
  const table = await owner.post('/api/tables').send({ label: 'T1', capacity: 6 }).expect(201);
  const tableId = String(table.body.table.id);
  const qr = await owner.post(`/api/tables/${tableId}/qr`).expect(200);
  const token = new URL(qr.body.url as string).pathname.split('/').pop()!;
  return {
    owner,
    restaurantId: String(reg.body.restaurant.id),
    itemId: String(item.body.item._id),
    tableId,
    token
  };
}

describe('Batch 3: S6B Table Lifecycle Safety & S3 Bill Authorization', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ binary: { checkMD5: true } });
    const uri = mongo.getUri('mesa_batch3');
    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'mesa-batch3-'));
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('MONGODB_URI', uri);
    vi.stubEnv('COOKIE_SECURE', 'false');
    vi.stubEnv('EMAIL_MODE', 'mock');
    vi.stubEnv('OTP_MODE', 'mock');
    vi.stubEnv('CLIENT_ORIGIN', 'http://localhost:5173');
    vi.stubEnv('SESSION_SECRET', 'batch3-session-secret-0000000000000000');
    vi.stubEnv('PAYMENT_ENCRYPTION_KEY', 'batch3-payment-secret-0000000000000000');
    vi.stubEnv('UPLOAD_DIR', uploadDirectory);
    vi.stubEnv('PUBLIC_APP_URL', 'http://localhost:5173');

    const { connectDatabase } = await import('./config/database.js');
    const { createApplication } = await import('./app.js');
    ({ DiningTable } = await import('./models/DiningTable.js'));
    ({ Order } = await import('./models/Order.js'));
    ({ CustomerSession } = await import('./models/CustomerSession.js'));
    ({ tryMarkTableForClearing } = await import('./utils/tableLifecycle.js'));

    await connectDatabase();
    app = createApplication(new session.MemoryStore());
    await new Promise<void>((resolve) => {
      app!.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = app!.httpServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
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

  describe('S3 negative runtime security & cross-bill isolation', () => {
    it('blocks cross-bill REST reads, payment-status, and payment-intent in both directions', async () => {
      const fx = await setupTableFixture('s3-rest');
      const guestA = agent();
      const guestB = agent();

      await guestA.post('/api/customer/quick-join').send({ token: fx.token, name: 'Guest A' }).expect(200);
      await guestB.post('/api/customer/quick-join').send({ token: fx.token, name: 'Guest B', separateTab: true }).expect(200);

      const orderA = await guestA.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'batch3-s3-order-a',
        items: [{ menuItemId: fx.itemId, quantity: 1 }]
      }).expect(201);
      const orderB = await guestB.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'batch3-s3-order-b',
        items: [{ menuItemId: fx.itemId, quantity: 1 }]
      }).expect(201);

      const idA = String(orderA.body.order.id);
      const idB = String(orderB.body.order.id);

      // Guest A (main) cannot read, poll, or initiate payment for Guest B (separate tab)
      await guestA.get(`/api/customer/orders/${idB}`).query({ token: fx.token }).expect(404);
      await guestA.get(`/api/customer/orders/${idB}/payment-status`).query({ token: fx.token }).expect(404);
      await guestA.post(`/api/customer/orders/${idB}/payment-intent`).send({ token: fx.token }).expect(404);
      const listA = await guestA.get('/api/customer/orders').query({ token: fx.token }).expect(200);
      expect(listA.body.orders.map((o: { id: string }) => o.id)).toEqual([idA]);

      // Guest B (separate tab) cannot read, poll, or initiate payment for Guest A (main)
      await guestB.get(`/api/customer/orders/${idA}`).query({ token: fx.token }).expect(404);
      await guestB.get(`/api/customer/orders/${idA}/payment-status`).query({ token: fx.token }).expect(404);
      await guestB.post(`/api/customer/orders/${idA}/payment-intent`).send({ token: fx.token }).expect(404);
      const listB = await guestB.get('/api/customer/orders').query({ token: fx.token }).expect(200);
      expect(listB.body.orders.map((o: { id: string }) => o.id)).toEqual([idB]);
    });

    it('isolates socket settlement/status events by bill, rejects unauthorized room subscriptions, and preserves shared-bill access', async () => {
      const fx = await setupTableFixture('s3-socket');
      const guestA = agent();
      const friendA = agent();
      const guestB = agent();

      const joinA = await guestA.post('/api/customer/quick-join').send({ token: fx.token, name: 'Guest A' }).expect(200);
      const tableDoc = await DiningTable.findById(fx.tableId).select('currentPin').lean();
      const joinFriendA = await friendA.post('/api/customer/quick-join')
        .send({ token: fx.token, name: 'Friend A', pin: tableDoc?.currentPin })
        .expect(200);
      const joinB = await guestB.post('/api/customer/quick-join')
        .send({ token: fx.token, name: 'Guest B', separateTab: true })
        .expect(200);

      const orderA = await guestA.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'batch3-s3-sock-a',
        items: [{ menuItemId: fx.itemId, quantity: 1 }]
      }).expect(201);
      const orderB = await guestB.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'batch3-s3-sock-b',
        items: [{ menuItemId: fx.itemId, quantity: 1 }]
      }).expect(201);

      const idA = String(orderA.body.order.id);
      const idB = String(orderB.body.order.id);

      // Unauthenticated socket is rejected
      await expect(connectSocket('')).rejects.toThrow();

      const sockA = await connectSocket(extractCookies(joinA.headers['set-cookie']));
      const sockFriendA = await connectSocket(extractCookies(joinFriendA.headers['set-cookie']));
      const sockB = await connectSocket(extractCookies(joinB.headers['set-cookie']));

      const eventsA: { event: string; payload: Record<string, unknown> }[] = [];
      const eventsFriendA: { event: string; payload: Record<string, unknown> }[] = [];
      const eventsB: { event: string; payload: Record<string, unknown> }[] = [];

      for (const evt of ['order:status', 'order:settled', 'order:new', 'table:clearing_needed'] as const) {
        sockA.on(evt, (payload) => eventsA.push({ event: evt, payload }));
        sockFriendA.on(evt, (payload) => eventsFriendA.push({ event: evt, payload }));
        sockB.on(evt, (payload) => eventsB.push({ event: evt, payload }));
      }

      // Attempt unauthorized room subscription to staff room — must have no effect
      sockA.emit('join', `restaurant:${fx.restaurantId}`);
      sockA.emit('subscribe', `restaurant:${fx.restaurantId}`);

      try {
        // Settle Guest B's separate bill
        await fx.owner.patch(`/api/restaurant/orders/${idB}/settle`).send({ paymentMethod: 'CASH' }).expect(200);
        await new Promise((r) => setTimeout(r, 150));

        // Guest B receives minimal settlement payload; Guest A & Friend A receive nothing for Guest B
        const settledB = eventsB.find((e) => e.event === 'order:settled' && e.payload.id === idB);
        expect(settledB).toBeDefined();
        expect(settledB?.payload).not.toHaveProperty('items');
        expect(settledB?.payload).not.toHaveProperty('transactionReference');
        expect(eventsA.some((e) => e.payload.id === idB)).toBe(false);
        expect(eventsFriendA.some((e) => e.payload.id === idB)).toBe(false);
        expect(eventsA.some((e) => e.event === 'order:new')).toBe(false);

        // Settle Guest A's shared bill — both Guest A and Friend A receive it, Guest B does not
        await fx.owner.patch(`/api/restaurant/orders/${idA}/settle`).send({ paymentMethod: 'CASH' }).expect(200);
        await new Promise((r) => setTimeout(r, 150));

        expect(eventsA.some((e) => e.event === 'order:settled' && e.payload.id === idA)).toBe(true);
        expect(eventsFriendA.some((e) => e.event === 'order:settled' && e.payload.id === idA)).toBe(true);
        expect(eventsB.some((e) => e.payload.id === idA)).toBe(false);
      } finally {
        sockA.disconnect();
        sockFriendA.disconnect();
        sockB.disconnect();
      }
    });

    it('enforces cross-restaurant isolation and aligns socket disconnect with session revocation/expiry', async () => {
      const fx1 = await setupTableFixture('s3-t1');
      const fx2 = await setupTableFixture('s3-t2');

      const guest1 = agent();
      const guest2 = agent();
      const join1 = await guest1.post('/api/customer/quick-join').send({ token: fx1.token, name: 'G1' }).expect(200);
      await guest2.post('/api/customer/quick-join').send({ token: fx2.token, name: 'G2' }).expect(200);

      const order2 = await guest2.post('/api/customer/orders').send({
        token: fx2.token,
        idempotencyKey: 'batch3-s3-cross-t2',
        items: [{ menuItemId: fx2.itemId, quantity: 1 }]
      }).expect(201);
      const id2 = String(order2.body.order.id);

      // Cross-restaurant customer & staff access denied
      await guest1.get(`/api/customer/orders/${id2}`).query({ token: fx1.token }).expect(404);
      await guest1.get(`/api/customer/orders/${id2}/payment-status`).query({ token: fx1.token }).expect(404);
      await guest1.post(`/api/customer/orders/${id2}/payment-intent`).send({ token: fx1.token }).expect(404);
      await fx1.owner.post(`/api/tables/${fx2.tableId}/vacate`).expect(404);
      await fx1.owner.patch(`/api/restaurant/orders/${id2}/settle`).send({ paymentMethod: 'CASH' }).expect(404);

      // Logout disconnects active socket and blocks reconnect + REST
      const cookie1 = extractCookies(join1.headers['set-cookie']);
      const sock1 = await connectSocket(cookie1);
      const disconnected = new Promise<void>((resolve) => sock1.once('disconnect', () => resolve()));
      await guest1.post('/api/customer/logout').expect(204);
      await disconnected;
      await expect(connectSocket(cookie1)).rejects.toThrow();
      await guest1.get('/api/customer/orders').query({ token: fx1.token }).expect(401);

      // Expired session blocks socket reconnect & REST
      const guest1b = agent();
      const fx1Table = await DiningTable.findById(fx1.tableId).select('currentPin').lean();
      const join1b = await guest1b.post('/api/customer/quick-join').send({ token: fx1.token, name: 'G1B', pin: fx1Table?.currentPin }).expect(200);
      await CustomerSession.updateMany({ tableId: fx1.tableId, revokedAt: null }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      await expect(connectSocket(extractCookies(join1b.headers['set-cookie']))).rejects.toThrow();
      await guest1b.get('/api/customer/orders').query({ token: fx1.token }).expect(401);
    });
  });

  describe('S6B table lifecycle & clearing safety', () => {
    it('handles multiple orders on the same bill, delivered-unpaid, preparing, and legitimate clearing', async () => {
      const fx = await setupTableFixture('s6b-multi');
      const guest = agent();
      await guest.post('/api/customer/quick-join').send({ token: fx.token, name: 'Diner' }).expect(200);

      // Active session with zero orders cannot be marked for clearing
      await fx.owner.post(`/api/tables/${fx.tableId}/mark-clearing`).expect(409);

      const o1 = await guest.post('/api/customer/orders').send({
        token: fx.token, idempotencyKey: 'batch3-s6b-order-1', items: [{ menuItemId: fx.itemId, quantity: 1 }]
      }).expect(201);
      const o2 = await guest.post('/api/customer/orders').send({
        token: fx.token, idempotencyKey: 'batch3-s6b-order-2', items: [{ menuItemId: fx.itemId, quantity: 1 }]
      }).expect(201);

      const id1 = String(o1.body.order.id);
      const id2 = String(o2.body.order.id);

      // Deliver & pay Order 1 while Order 2 is PREPARING
      await fx.owner.patch(`/api/restaurant/orders/${id1}/status`).send({ status: 'ACCEPTED' }).expect(200);
      await fx.owner.patch(`/api/restaurant/orders/${id1}/status`).send({ status: 'PREPARING' }).expect(200);
      await fx.owner.patch(`/api/restaurant/orders/${id1}/status`).send({ status: 'READY' }).expect(200);
      await fx.owner.patch(`/api/restaurant/orders/${id1}/status`).send({ status: 'DELIVERED' }).expect(200);
      await fx.owner.patch(`/api/restaurant/orders/${id1}/settle`).send({ paymentMethod: 'CASH' }).expect(200);

      await fx.owner.patch(`/api/restaurant/orders/${id2}/status`).send({ status: 'ACCEPTED' }).expect(200);
      await fx.owner.patch(`/api/restaurant/orders/${id2}/status`).send({ status: 'PREPARING' }).expect(200);
      expect((await DiningTable.findById(fx.tableId))?.needsClearing).toBe(false);

      // Deliver Order 2 (still UNPAID) — must remain false and mark-clearing must reject with 409
      await fx.owner.patch(`/api/restaurant/orders/${id2}/status`).send({ status: 'READY' }).expect(200);
      await fx.owner.patch(`/api/restaurant/orders/${id2}/status`).send({ status: 'DELIVERED' }).expect(200);
      expect((await DiningTable.findById(fx.tableId))?.needsClearing).toBe(false);
      await fx.owner.post(`/api/tables/${fx.tableId}/mark-clearing`).expect(409);

      // Settle Order 2 -> now both are DELIVERED+PAID -> table legitimately marks for clearing
      await fx.owner.patch(`/api/restaurant/orders/${id2}/settle`).send({ paymentMethod: 'UPI' }).expect(200);
      expect((await DiningTable.findById(fx.tableId))?.needsClearing).toBe(true);
    });

    it('prevents premature clearing during concurrent order creation and emits at most one clearing event', async () => {
      const fx = await setupTableFixture('s6b-concurrency');
      const guest = agent();
      await guest.post('/api/customer/quick-join').send({ token: fx.token, name: 'Concurrent Diner' }).expect(200);

      const o1 = await guest.post('/api/customer/orders').send({
        token: fx.token, idempotencyKey: 'batch3-s6b-conc-1', items: [{ menuItemId: fx.itemId, quantity: 1 }]
      }).expect(201);
      const id1 = String(o1.body.order.id);
      for (const status of ['ACCEPTED', 'PREPARING', 'READY', 'DELIVERED']) {
        await fx.owner.patch(`/api/restaurant/orders/${id1}/status`).send({ status }).expect(200);
      }

      // Pause DiningTable.findOneAndUpdate during settlement so Order 2 is created mid-flight
      let allowCas!: () => void;
      let reachedCas!: () => void;
      const resume = new Promise<void>((r) => { allowCas = r; });
      const paused = new Promise<void>((r) => { reachedCas = r; });
      const rawFindOneAndUpdate = DiningTable.collection.findOneAndUpdate.bind(DiningTable.collection);
      const spy = vi.spyOn(DiningTable.collection, 'findOneAndUpdate').mockImplementationOnce(async (...args) => {
        reachedCas();
        await resume;
        return rawFindOneAndUpdate(...args);
      });

      const broadcast = vi.spyOn(app!.io.sockets.adapter, 'broadcast');
      const settlePromise = fx.owner.patch(`/api/restaurant/orders/${id1}/settle`).send({ paymentMethod: 'CASH' }).then((r) => r);
      try {
        await paused;
        // Guest concurrently places Order 2 while settle's CAS is paused
        await guest.post('/api/customer/orders').send({
          token: fx.token, idempotencyKey: 'batch3-s6b-conc-2', items: [{ menuItemId: fx.itemId, quantity: 1 }]
        }).expect(201);
      } finally {
        allowCas();
        const settledRes = await settlePromise;
        expect(settledRes.status).toBe(200);
        spy.mockRestore();
      }

      const clearingEvents = broadcast.mock.calls.filter(
        ([packet]) => Array.isArray(packet.data) && packet.data[0] === 'table:clearing_needed'
      ).length;
      broadcast.mockRestore();

      expect((await DiningTable.findById(fx.tableId))?.needsClearing).toBe(false);
      expect(clearingEvents).toBe(0);
    });

    it('isolates historical orders across vacate/reset and ignores duplicate/delayed clearing calls', async () => {
      const fx = await setupTableFixture('s6b-visits');
      const guest1 = agent();
      await guest1.post('/api/customer/quick-join').send({ token: fx.token, name: 'Visit 1' }).expect(200);

      // Visit 1 leaves an unpaid delivered order, then staff vacates/resets the table
      const v1Order = await guest1.post('/api/customer/orders').send({
        token: fx.token, idempotencyKey: 'batch3-s6b-visit-1', items: [{ menuItemId: fx.itemId, quantity: 1 }]
      }).expect(201);
      const v1Id = String(v1Order.body.order.id);
      for (const status of ['ACCEPTED', 'PREPARING', 'READY', 'DELIVERED']) {
        await fx.owner.patch(`/api/restaurant/orders/${v1Id}/status`).send({ status }).expect(200);
      }
      await fx.owner.post(`/api/tables/${fx.tableId}/vacate`).expect(200);

      // Delayed/duplicate clearing trigger for Visit 1 must be ignored after vacate
      const v1Doc = await Order.findById(v1Id).lean();
      expect(await tryMarkTableForClearing(v1Doc!, new Date(), app!.io)).toBe(false);
      expect((await DiningTable.findById(fx.tableId))?.needsClearing).toBe(false);

      // Visit 2 places and completes its own order -> clears cleanly despite Visit 1's historical unpaid order
      const guest2 = agent();
      await guest2.post('/api/customer/quick-join').send({ token: fx.token, name: 'Visit 2' }).expect(200);
      const v2Order = await guest2.post('/api/customer/orders').send({
        token: fx.token, idempotencyKey: 'batch3-s6b-visit-2', items: [{ menuItemId: fx.itemId, quantity: 1 }]
      }).expect(201);
      const v2Id = String(v2Order.body.order.id);
      for (const status of ['ACCEPTED', 'PREPARING', 'READY', 'DELIVERED']) {
        await fx.owner.patch(`/api/restaurant/orders/${v2Id}/status`).send({ status }).expect(200);
      }
      const broadcast = vi.spyOn(app!.io.sockets.adapter, 'broadcast');
      try {
        await fx.owner.patch(`/api/restaurant/orders/${v2Id}/settle`).send({ paymentMethod: 'CASH' }).expect(200);
        // Duplicate call must be a no-op
        const v2Doc = await Order.findById(v2Id).lean();
        await Promise.all([
          tryMarkTableForClearing(v2Doc!, new Date(), app!.io),
          tryMarkTableForClearing(v2Doc!, new Date(), app!.io)
        ]);
        const clearingEvents = broadcast.mock.calls.filter(
          ([packet]) => Array.isArray(packet.data) && packet.data[0] === 'table:clearing_needed'
        ).length;
        expect(clearingEvents).toBe(1);
        expect((await DiningTable.findById(fx.tableId))?.needsClearing).toBe(true);
      } finally {
        broadcast.mockRestore();
      }
    });
  });
});
