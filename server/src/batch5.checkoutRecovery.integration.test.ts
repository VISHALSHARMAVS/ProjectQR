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

let MenuItem: typeof import('./models/MenuItem.js').MenuItem;
let Order: typeof import('./models/Order.js').Order;
let TableCart: typeof import('./models/TableCart.js').TableCart;

function agent() {
  return supertest.agent(app!.httpServer);
}

async function setupFixture(seed: string) {
  const owner = agent();
  await owner.post('/api/auth/register').send({
    restaurantName: `Recovery ${seed}`,
    ownerName: 'Owner',
    email: `recovery-${seed}-${Date.now()}@example.com`,
    password: 'Password12345!'
  }).expect(201);
  const category = await owner.post('/api/categories').send({ name: 'Mains', displayOrder: 0 }).expect(201);
  const item = await owner.post('/api/menu').send({
    categoryId: category.body.category._id,
    name: 'Idli Vada',
    pricePaise: 8000,
    dailyStock: 10
  }).expect(201);
  const table = await owner.post('/api/tables').send({ label: 'T1', capacity: 4 }).expect(201);
  const tableId = String(table.body.table.id);
  const qr = await owner.post(`/api/tables/${tableId}/qr`).expect(200);
  const token = new URL(qr.body.url as string).pathname.split('/').pop()!;
  return { owner, itemId: String(item.body.item._id), tableId, token };
}

describe('Checkout Recovery Verification (>30s, crash, restart, stock rollback)', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ binary: { checkMD5: true } });
    const uri = mongo.getUri('mesa_recovery');
    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'mesa-recovery-'));
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('MONGODB_URI', uri);
    vi.stubEnv('COOKIE_SECURE', 'false');
    vi.stubEnv('EMAIL_MODE', 'mock');
    vi.stubEnv('OTP_MODE', 'mock');
    vi.stubEnv('CLIENT_ORIGIN', 'http://localhost:5173');
    vi.stubEnv('SESSION_SECRET', 'recovery-session-secret-000000000000000');
    vi.stubEnv('UPLOAD_DIR', uploadDirectory);
    vi.stubEnv('PUBLIC_APP_URL', 'http://localhost:5173');

    const { connectDatabase } = await import('./config/database.js');
    const { createApplication } = await import('./app.js');
    ({ MenuItem } = await import('./models/MenuItem.js'));
    ({ Order } = await import('./models/Order.js'));
    ({ TableCart } = await import('./models/TableCart.js'));

    // Reproduce a deployed database with the older full unique index before startup.
    const legacy = await mongoose.createConnection(uri).asPromise();
    try {
      await legacy.collection('orders').createIndex({ customerSessionId: 1, idempotencyKey: 1 }, { unique: true });
    } finally { await legacy.close(); }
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

  it('preserves the legacy order index, creates missing checkout indexes and can initialize repeatedly', async () => {
    const { ensureOrderIndexes } = await import('./config/database.js');
    await ensureOrderIndexes();
    const indexes = await Order.collection.indexes();
    const legacy = indexes.find(i => i.name === 'customerSessionId_1_idempotencyKey_1');
    expect(legacy?.unique).toBe(true);
    expect(legacy?.partialFilterExpression).toBeUndefined();
    expect(indexes.some(i => i.unique && i.key.restaurantId === 1 && i.key.checkoutClaimKey === 1)).toBe(true);
  });

  it('prevents duplicate orders and rolls back stock when checkout exceeds 30s stale threshold and a second guest submits', async () => {
    const indexes = await Order.collection.indexes();
    expect(indexes.some(index => index.unique && index.key.restaurantId === 1 && index.key.checkoutClaimKey === 1)).toBe(true);
    const fx = await setupFixture('stale-30s');
    const g1 = agent();
    const g2 = agent();
    const joined = await g1.post('/api/customer/quick-join').send({ token: fx.token, name: 'G1' }).expect(200);
    await g2.post('/api/customer/quick-join').send({ token: fx.token, name: 'G2', pin: joined.body.table.pin }).expect(200);

    await g1.post('/api/customer/cart/items').send({
      token: fx.token, menuItemId: fx.itemId, quantity: 2
    }).expect(200);

    // Pause G1 right before order.save(), then age activeCheckout.claimedAt > 30s
    let allowG1Save!: () => void;
    let reachedG1Save!: () => void;
    const resumeG1 = new Promise<void>((r) => { allowG1Save = r; });
    const pausedG1 = new Promise<void>((r) => { reachedG1Save = r; });
    const origSave = Order.prototype.save;
    const spy = vi.spyOn(Order.prototype, 'save').mockImplementationOnce(async function (this: mongoose.Document, ...args: unknown[]) {
      reachedG1Save();
      await resumeG1;
      return origSave.apply(this, args as []);
    });

    const g1Req = g1.post('/api/customer/orders').send({
      token: fx.token,
      idempotencyKey: 'recovery-stale-g1',
      items: [{ menuItemId: fx.itemId, quantity: 2 }]
    }).then((r) => r);

    try {
      await pausedG1;
      // Simulate >30s elapsed on G1's claim
      await TableCart.updateOne(
        { tableId: fx.tableId, tabId: 'main' },
        { $set: { 'activeCheckout.claimedAt': new Date(Date.now() - 35_000) } }
      );
      // G2 submits while G1 is still hung -> G2 reclaims and commits the single order (201)
      const g2Res = await g2.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'recovery-stale-g2',
        items: [{ menuItemId: fx.itemId, quantity: 2 }]
      }).expect(201);
      expect(g2Res.body.order.id).toBeTruthy();
    } finally {
      allowG1Save();
      const g1Res = await g1Req;
      spy.mockRestore();
      // G1 hits Order.checkoutClaimKey E11000 -> rolls back its stock and returns 409
      expect(g1Res.status).toBe(409);
      expect(g1Res.body.error.code).toBe('CART_ALREADY_ORDERED');
    }

    // Exactly 1 order committed and stock decremented once (10 - 2 = 8)
    expect(await Order.countDocuments({ tableId: fx.tableId })).toBe(1);
    expect((await MenuItem.findById(fx.itemId).select('dailyStock').lean())?.dailyStock).toBe(8);
  });

  it('recovers from an orphaned activeCheckout claim after simulated process restart (>30s stale) and handles concurrent retries', async () => {
    const fx = await setupFixture('restart-orphaned');
    const g1 = agent();
    await g1.post('/api/customer/quick-join').send({ token: fx.token, name: 'G1' }).expect(200);

    await g1.post('/api/customer/cart/items').send({
      token: fx.token, menuItemId: fx.itemId, quantity: 3
    }).expect(200);

    // Simulate a process crash/restart (e.g. SIGKILL) that left an orphaned activeCheckout > 30s old without clearing it
    await TableCart.updateOne(
      { tableId: fx.tableId, tabId: 'main' },
      {
        $set: {
          activeCheckout: {
            claimKey: 'orphaned-crash-claim',
            idempotencyKey: 'crashed-key-1234',
            sessionId: new mongoose.Types.ObjectId(),
            claimedAt: new Date(Date.now() - 35_000)
          }
        }
      }
    );

    // Concurrent retries with same idempotencyKey after restart must recover and commit exactly 1 order
    const [r1, r2] = await Promise.all([
      g1.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'recovery-retry-same-1',
        items: [{ menuItemId: fx.itemId, quantity: 3 }]
      }),
      g1.post('/api/customer/orders').send({
        token: fx.token,
        idempotencyKey: 'recovery-retry-same-1',
        items: [{ menuItemId: fx.itemId, quantity: 3 }]
      })
    ]);

    expect([r1.status, r2.status].sort()).toContain(201);
    expect(await Order.countDocuments({ tableId: fx.tableId })).toBe(1);
    expect((await MenuItem.findById(fx.itemId).select('dailyStock').lean())?.dailyStock).toBe(7);
  });
});
