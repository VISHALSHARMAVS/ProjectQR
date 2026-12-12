import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import session from 'express-session';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let mongo: MongoMemoryReplSet | undefined;
let app: import('./app.js').ProjectQrApplication | undefined;
let uploadDirectory: string | undefined;

let MenuItem: typeof import('./models/MenuItem.js').MenuItem;
let Order: typeof import('./models/Order.js').Order;

function agent() {
  return supertest.agent(app!.httpServer);
}

async function setupFixture(seed: string) {
  const owner = agent();
  const reg = await owner.post('/api/auth/register').send({
    restaurantName: `Inventory ${seed}`,
    ownerName: 'Owner',
    email: `inventory-checkout-${seed}-${Date.now()}@example.com`,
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

describe('Transactional checkout inventory', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ binary: { checkMD5: true } });
    const uri = mongo.getUri('mesa_inventory-checkout');
    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'mesa-inventory-checkout-'));
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('MONGODB_URI', uri);
    vi.stubEnv('COOKIE_SECURE', 'false');
    vi.stubEnv('EMAIL_MODE', 'mock');
    vi.stubEnv('OTP_MODE', 'mock');
    vi.stubEnv('CLIENT_ORIGIN', 'http://localhost:5173');
    vi.stubEnv('SESSION_SECRET', 'inventory-checkout-session-secret-0000000000000000');
    vi.stubEnv('PAYMENT_ENCRYPTION_KEY', 'inventory-checkout-payment-secret-0000000000000000');
    vi.stubEnv('UPLOAD_DIR', uploadDirectory);
    vi.stubEnv('PUBLIC_APP_URL', 'http://localhost:5173');

    const { connectDatabase } = await import('./config/database.js');
    const { createApplication } = await import('./app.js');
    ({ MenuItem } = await import('./models/MenuItem.js'));
    ({ Order } = await import('./models/Order.js'));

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

  async function fixture(seed: string, stock = 11) {
    const fx = await setupFixture(seed);
    const { Restaurant } = await import('./models/Restaurant.js');
    const { RestaurantIngredient, Recipe, IngredientStockLedger } = await import('./models/RecipeAndInventory.js');
    await Restaurant.collection.updateOne({ _id: new mongoose.Types.ObjectId(fx.restaurantId) },
      { $set: { inventoryMode: 'AUTOMATIC_STRICT' } });
    const ingredient = await RestaurantIngredient.create({
      restaurantId: fx.restaurantId, name: 'Milk', normalizedName: 'milk', baseUnit: 'ml', currentStockQty: stock
    });
    const line = { restaurantIngredientId: ingredient._id, name: 'Milk', quantity: 5, unit: 'ml', baseQty: 5, wastagePercent: 10 };
    const items = [fx.itemId, fx.item2Id].map(menuItemId => ({ menuItemId, quantity: 1 }));
    for (const item of items) {
      await Recipe.create({ restaurantId: fx.restaurantId, menuItemId: item.menuItemId, ingredients: [line, line], yieldServings: 2 });
    }
    const balance = async () => (await RestaurantIngredient.findById(ingredient._id))?.currentStockQty;
    const daily = async () => (await MenuItem.findById(fx.itemId))?.dailyStock;
    const punch = () => fx.owner.post('/api/restaurant/orders').send({ tableId: fx.tableId, items });
    const guest = agent();
    await guest.post('/api/customer/quick-join').send({ token: fx.token, name: 'Guest' }).expect(200);
    const checkout = () => guest.post('/api/customer/orders').send({ token: fx.token, items, idempotencyKey: 'inventory-checkout-' + seed });
    return { ...fx, balance, daily, punch, checkout, Recipe, IngredientStockLedger };
  }

  it('rejects shared-ingredient shortages across the full cart for both paths', async () => {
    const fx = await fixture('short', 10);
    await fx.punch().expect(409);
    await fx.checkout().expect(409);
    expect(await fx.balance()).toBe(10);
    expect(await fx.daily()).toBe(10);
    expect(await Order.countDocuments({ restaurantId: fx.restaurantId })).toBe(0);
  });

  it('admits only one contender per tenant for the last servings', async () => {
    const a = await fixture('race-a');
    const b = await fixture('race-b');
    const results = await Promise.all([a.punch(), a.checkout(), b.punch(), b.checkout()]);
    expect(results.map(r => r.status).sort()).toEqual([201, 201, 409, 409]);
    for (const fx of [a, b]) {
      expect(await fx.balance()).toBe(0);
      expect(await fx.daily()).toBe(9);
      expect(await fx.IngredientStockLedger.countDocuments({ restaurantId: fx.restaurantId, deltaBaseQty: -11 })).toBe(1);
    }
  });

  it('returns the same order to simultaneous retries taking the final serving', async () => {
    const fx = await fixture('simultaneous');
    const [a, b] = await Promise.all([fx.checkout(), fx.checkout()]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.order.id).toBe(b.body.order.id);
    expect(await fx.balance()).toBe(0);
    expect(await fx.daily()).toBe(9);
  });

  it('retries checkout and reverses the original snapshot exactly once after a recipe edit', async () => {
    const fx = await fixture('reversal');
    const placed = await fx.checkout().expect(201);
    const id = placed.body.order.id;
    expect((await fx.checkout().expect(200)).body.order.id).toBe(id);
    expect(await fx.balance()).toBe(0);
    await fx.Recipe.updateMany({ restaurantId: fx.restaurantId }, { $set: { yieldServings: 1 } });
    const reject = () => fx.owner.patch('/api/restaurant/orders/' + id + '/status').send({ status: 'REJECTED', rejectionReason: 'Kitchen closed' });
    const results = await Promise.all([reject(), reject()]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect(await fx.balance()).toBe(11);
    expect(await fx.daily()).toBe(10);
    expect(await fx.IngredientStockLedger.countDocuments({ orderId: id, type: 'ORDER_ROLLBACK', deltaBaseQty: 11 })).toBe(1);
  });

  it('consumes a guest reservation once and recovers interrupted releases concurrently', async () => {
    const fx = await fixture('recover', 22);
    const guest = await fx.checkout().expect(201);
    const id = guest.body.order.id;
    expect((await Order.findById(id))?.inventoryState).toBe('RESERVED');
    await fx.owner.patch('/api/restaurant/orders/' + id + '/status').send({ status: 'ACCEPTED' }).expect(200);
    expect((await Order.findById(id))?.inventoryState).toBe('CONSUMED');
    expect(await fx.balance()).toBe(11);
    const staff = await fx.punch().expect(201);
    expect((await Order.findById(staff.body.order.id))?.inventoryState).toBe('CONSUMED');
    expect(await fx.balance()).toBe(0);
    // Simulate interruption between recording rejection and releasing the snapshot.
    await Order.updateOne({ _id: id }, { $set: { status: 'REJECTED', inventoryState: 'RESERVED' } });
    const { recoverPendingInventory } = await import('./services/orderInventory.js');
    await Promise.all([recoverPendingInventory(), recoverPendingInventory()]);
    expect(await fx.balance()).toBe(11);
    expect(await fx.daily()).toBe(9);
    expect((await Order.findById(id))?.inventoryState).toBe('RELEASED');
  });

  it('aborts the entire transaction if order persistence fails', async () => {
    const fx = await fixture('abort');
    const save = vi.spyOn(Order.prototype, 'save').mockRejectedValueOnce(new Error('Injected save failure'));
    try {
      await fx.punch().expect(500);
    } finally {
      save.mockRestore();
    }
    expect(await fx.daily()).toBe(10);
    expect(await fx.balance()).toBe(11);
    expect(await fx.IngredientStockLedger.countDocuments({ restaurantId: fx.restaurantId })).toBe(0);
  });

  it('respects manual overrides on unlimited items and records advisory shortages', async () => {
    const fx = await fixture('policy', 1);
    const { Restaurant } = await import('./models/Restaurant.js');
    await Restaurant.updateOne({ _id: fx.restaurantId }, { inventoryMode: 'MANUAL' });
    await fx.punch().expect(201);
    expect(await fx.balance()).toBe(1);
    expect(await fx.daily()).toBe(9);
    await MenuItem.updateOne({ _id: fx.item2Id }, { available: false });
    await fx.punch().expect(409);
    await MenuItem.updateOne({ _id: fx.item2Id }, { available: true });
    await Restaurant.updateOne({ _id: fx.restaurantId }, { inventoryMode: 'SMART_ADVISORY' });
    await fx.punch().expect(201);
    expect(await fx.balance()).toBe(-10);
  });
});
