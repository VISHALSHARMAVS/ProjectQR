import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getSmartCartUpsells, recordOrderPairings } from './utils/cartUpsellLearner.js';

let mongo: MongoMemoryServer | undefined;
let uploadDirectory: string | undefined;

describe('Smart Cart Upsells & Dietary Guardrails', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongo.getUri('projectqr-upsell-test');
    process.env.SESSION_SECRET = 'upsell-test-session-secret-key-32c';
    process.env.OTP_SECRET = 'upsell-test-otp-secret-key-32-min';
    process.env.OTP_MODE = 'mock';

    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'projectqr-upsell-test-'));
    process.env.UPLOAD_DIR = uploadDirectory;

    const { connectDatabase } = await import('./config/database.js');
    await connectDatabase();
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect().catch(() => {});
    if (mongo) await mongo.stop();
    if (uploadDirectory) await rm(uploadDirectory, { recursive: true, force: true }).catch(() => {});
  });

  it('learns co-occurring dishes and never recommends non-veg/egg to a pure-veg cart', async () => {
    const { MenuItem } = await import('./models/MenuItem.js');
    const restaurantId = new mongoose.Types.ObjectId();
    const catMains = new mongoose.Types.ObjectId();
    const catBreads = new mongoose.Types.ObjectId();

    const [paneer, naan, chickenBiryani, eggCurry, gulabJamun] = await MenuItem.create([
      { restaurantId, categoryId: catMains, name: 'Paneer Butter Masala', pricePaise: 27000, available: true, dietary: 'VEG' },
      { restaurantId, categoryId: catBreads, name: 'Butter Naan', pricePaise: 5500, available: true, dietary: 'VEG' },
      { restaurantId, categoryId: catMains, name: 'Chicken Biryani', pricePaise: 29000, available: true, dietary: 'NON_VEG', isBestseller: true },
      { restaurantId, categoryId: catMains, name: 'Egg Curry', pricePaise: 19000, available: true, dietary: 'EGG', isBestseller: true },
      { restaurantId, categoryId: catBreads, name: 'Gulab Jamun', pricePaise: 9000, available: true, dietary: 'VEG' }
    ]);

    // Record 3 historical orders pairing Paneer Butter Masala + Butter Naan
    for (let i = 0; i < 3; i++) {
      await recordOrderPairings(restaurantId, [paneer!._id, naan!._id]);
    }

    const vegUpsells = await getSmartCartUpsells({
      restaurantId,
      cartMenuItemIds: [String(paneer!._id)],
      limit: 3
    });

    // Must recommend Butter Naan first with learned reason, and NEVER include Chicken Biryani or Egg Curry
    expect(vegUpsells.length).toBe(2);
    expect(vegUpsells[0]?.name).toBe('Butter Naan');
    expect(vegUpsells[0]?.reason).toBe('Frequently ordered together');
    expect(vegUpsells.some((u) => u.dietary !== 'VEG')).toBe(false);
    expect(vegUpsells.some((u) => u.id === String(gulabJamun!._id))).toBe(true);

    // If cart already contains Non-Veg, Non-Veg recommendations are allowed
    await recordOrderPairings(restaurantId, [chickenBiryani!._id, eggCurry!._id]);
    const nonVegUpsells = await getSmartCartUpsells({
      restaurantId,
      cartMenuItemIds: [String(chickenBiryani!._id)],
      limit: 3
    });
    expect(nonVegUpsells[0]?.name).toBe('Egg Curry');
  });
});
