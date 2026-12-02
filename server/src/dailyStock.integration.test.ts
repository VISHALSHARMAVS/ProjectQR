import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aggregateOrderQuantities, decrementOrderStock, rollbackOrderStock } from './utils/stockControl.js';

let mongo: MongoMemoryServer | undefined;
let uploadDirectory: string | undefined;

describe('Dish-Level Daily Stock Control', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongo.getUri('projectqr-daily-stock-test');
    process.env.SESSION_SECRET = 'daily-stock-test-session-secret-32c';
    process.env.OTP_SECRET = 'daily-stock-test-otp-secret-key-32c';
    process.env.OTP_MODE = 'mock';

    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'projectqr-stock-test-'));
    process.env.UPLOAD_DIR = uploadDirectory;

    const { connectDatabase } = await import('./config/database.js');
    await connectDatabase();
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect().catch(() => {});
    if (mongo) await mongo.stop();
    if (uploadDirectory) await rm(uploadDirectory, { recursive: true, force: true }).catch(() => {});
  });

  it('aggregates duplicate menuItemIds across multiple order lines', () => {
    const totals = aggregateOrderQuantities([
      { menuItemId: 'item-a', quantity: 2 },
      { menuItemId: 'item-b', quantity: 1 },
      { menuItemId: 'item-a', quantity: 3 }
    ]);
    expect(totals.get('item-a')).toBe(5);
    expect(totals.get('item-b')).toBe(1);
  });

  it('decrements dailyStock atomically, auto-marks sold out at 0, and skips unlimited items', async () => {
    const { MenuItem } = await import('./models/MenuItem.js');
    const restaurantId = new mongoose.Types.ObjectId();
    const categoryId = new mongoose.Types.ObjectId();

    const [limited, unlimited] = await MenuItem.create([
      { restaurantId, categoryId, name: 'Paneer Tikka', pricePaise: 25000, available: true, dailyStock: 3 },
      { restaurantId, categoryId, name: 'Plain Naan', pricePaise: 4000, available: true, dailyStock: null }
    ]);
    if (!limited || !unlimited) throw new Error('Expected created items');

    const itemMap = new Map([
      [String(limited._id), { _id: limited._id, name: limited.name, dailyStock: limited.dailyStock }],
      [String(unlimited._id), { _id: unlimited._id, name: unlimited.name, dailyStock: unlimited.dailyStock }]
    ]);

    await decrementOrderStock({
      restaurantId,
      items: [
        { menuItemId: String(limited._id), quantity: 2 },
        { menuItemId: String(unlimited._id), quantity: 5 }
      ],
      menuItemMap: itemMap
    });

    const afterFirst = await MenuItem.findById(limited._id).lean();
    const unlimitedAfter = await MenuItem.findById(unlimited._id).lean();
    expect(afterFirst?.dailyStock).toBe(1);
    expect(afterFirst?.available).toBe(true);
    expect(unlimitedAfter?.dailyStock).toBeNull();

    // Ordering the last 1 portion flips available -> false
    const decrementedLast = await decrementOrderStock({
      restaurantId,
      items: [{ menuItemId: String(limited._id), quantity: 1 }],
      menuItemMap: new Map([[String(limited._id), { _id: limited._id, name: limited.name, dailyStock: 1 }]])
    });

    const soldOut = await MenuItem.findById(limited._id).lean();
    expect(soldOut?.dailyStock).toBe(0);
    expect(soldOut?.available).toBe(false);

    // Rolling back restores both dailyStock and available: true
    await rollbackOrderStock(restaurantId, decrementedLast);
    const restored = await MenuItem.findById(limited._id).lean();
    expect(restored?.dailyStock).toBe(1);
    expect(restored?.available).toBe(true);
  });

  it('prevents overselling under concurrent order requests', async () => {
    const { MenuItem } = await import('./models/MenuItem.js');
    const restaurantId = new mongoose.Types.ObjectId();
    const categoryId = new mongoose.Types.ObjectId();

    const item = await MenuItem.create({
      restaurantId,
      categoryId,
      name: 'Special Biryani',
      pricePaise: 32000,
      available: true,
      dailyStock: 2
    });

    const itemMap = new Map([[String(item._id), { _id: item._id, name: item.name, dailyStock: 2 }]]);

    const results = await Promise.allSettled([
      decrementOrderStock({ restaurantId, items: [{ menuItemId: String(item._id), quantity: 2 }], menuItemMap: itemMap }),
      decrementOrderStock({ restaurantId, items: [{ menuItemId: String(item._id), quantity: 2 }], menuItemMap: itemMap })
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const finalDoc = await MenuItem.findById(item._id).lean();
    expect(finalDoc?.dailyStock).toBe(0);
    expect(finalDoc?.available).toBe(false);
  });

  it('rolls back earlier items in the same order when a later item lacks stock', async () => {
    const { MenuItem } = await import('./models/MenuItem.js');
    const restaurantId = new mongoose.Types.ObjectId();
    const categoryId = new mongoose.Types.ObjectId();

    const [itemA, itemB] = await MenuItem.create([
      { restaurantId, categoryId, name: 'Dal Makhani', pricePaise: 22000, available: true, dailyStock: 5 },
      { restaurantId, categoryId, name: 'Gulab Jamun', pricePaise: 9000, available: true, dailyStock: 1 }
    ]);
    if (!itemA || !itemB) throw new Error('Expected created items');

    const itemMap = new Map([
      [String(itemA._id), { _id: itemA._id, name: itemA.name, dailyStock: itemA.dailyStock }],
      [String(itemB._id), { _id: itemB._id, name: itemB.name, dailyStock: itemB.dailyStock }]
    ]);

    await expect(
      decrementOrderStock({
        restaurantId,
        items: [
          { menuItemId: String(itemA._id), quantity: 2 },
          { menuItemId: String(itemB._id), quantity: 3 }
        ],
        menuItemMap: itemMap
      })
    ).rejects.toThrow(/Only 1 left/);

    const afterA = await MenuItem.findById(itemA._id).lean();
    const afterB = await MenuItem.findById(itemB._id).lean();
    expect(afterA?.dailyStock).toBe(5);
    expect(afterA?.available).toBe(true);
    expect(afterB?.dailyStock).toBe(1);
    expect(afterB?.available).toBe(true);
  });
});
