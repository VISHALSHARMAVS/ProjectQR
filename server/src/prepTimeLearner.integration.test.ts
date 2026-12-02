import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { estimateOrderEtaRange, recordCompletedPrepTime } from './utils/prepTimeLearner.js';

let mongo: MongoMemoryServer | undefined;
let uploadDirectory: string | undefined;

describe('Self-Learning Kitchen Prep ETA', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongo.getUri('projectqr-prep-eta-test');
    process.env.SESSION_SECRET = 'prep-eta-test-session-secret-key-32';
    process.env.OTP_SECRET = 'prep-eta-test-otp-secret-key-32-min';
    process.env.OTP_MODE = 'mock';

    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'projectqr-eta-test-'));
    process.env.UPLOAD_DIR = uploadDirectory;

    const { connectDatabase } = await import('./config/database.js');
    await connectDatabase();
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect().catch(() => {});
    if (mongo) await mongo.stop();
    if (uploadDirectory) await rm(uploadDirectory, { recursive: true, force: true }).catch(() => {});
  });

  it('estimates ETA from bottleneck dish, learned prep time, and active kitchen queue', () => {
    // < 3 samples: uses base preparationMinutes (15) + 0 queue
    const coldStart = estimateOrderEtaRange(
      [{ preparationMinutes: 8 }, { preparationMinutes: 15, learnedPrepMinutes: 25, prepSampleCount: 2 }],
      0
    );
    expect(coldStart).toEqual({ estimatedMinMinutes: 15, estimatedMaxMinutes: 19 });

    // >= 3 samples: blends 70% learned (25) + 30% base (15) = 22, plus 3 active orders (+6 queue buffer)
    const learned = estimateOrderEtaRange(
      [{ preparationMinutes: 15, learnedPrepMinutes: 25, prepSampleCount: 4 }],
      3
    );
    expect(learned).toEqual({ estimatedMinMinutes: 25, estimatedMaxMinutes: 32 });
  });

  it('learns actual dish prep time via EMA when orders become READY and ignores outliers', async () => {
    const { MenuItem } = await import('./models/MenuItem.js');
    const restaurantId = new mongoose.Types.ObjectId();
    const categoryId = new mongoose.Types.ObjectId();

    const item = await MenuItem.create({
      restaurantId,
      categoryId,
      name: 'Paneer Tikka',
      pricePaise: 26000,
      preparationMinutes: 15
    });

    const start = new Date('2026-12-02T12:00:00Z');
    const readyAt20m = new Date('2026-12-02T12:20:00Z');

    await recordCompletedPrepTime({
      restaurantId,
      createdAt: start,
      statusHistory: [
        { status: 'NEW', at: start, note: '' },
        { status: 'PREPARING', at: start, note: '' }
      ],
      items: [{ menuItemId: item._id, name: item.name, unitPricePaise: 26000, quantity: 1, notes: '', subtotalPaise: 26000 }]
    }, readyAt20m);

    const after1 = await MenuItem.findById(item._id).lean();
    expect(after1?.prepSampleCount).toBe(1);
    expect(after1?.learnedPrepMinutes).toBe(20);

    // Second sample: 24 mins -> EMA = 20 * 0.75 + 24 * 0.25 = 21
    const readyAt24m = new Date('2026-12-02T12:24:00Z');
    await recordCompletedPrepTime({
      restaurantId,
      createdAt: start,
      statusHistory: [{ status: 'PREPARING', at: start, note: '' }],
      items: [{ menuItemId: item._id, name: item.name, unitPricePaise: 26000, quantity: 1, notes: '', subtotalPaise: 26000 }]
    }, readyAt24m);

    const after2 = await MenuItem.findById(item._id).lean();
    expect(after2?.prepSampleCount).toBe(2);
    expect(after2?.learnedPrepMinutes).toBe(21);

    // Outlier (> 120 mins) should be ignored
    const readyOutlier = new Date('2026-12-02T15:30:00Z');
    await recordCompletedPrepTime({
      restaurantId,
      createdAt: start,
      statusHistory: [{ status: 'PREPARING', at: start, note: '' }],
      items: [{ menuItemId: item._id, name: item.name, unitPricePaise: 26000, quantity: 1, notes: '', subtotalPaise: 26000 }]
    }, readyOutlier);

    const afterOutlier = await MenuItem.findById(item._id).lean();
    expect(afterOutlier?.prepSampleCount).toBe(2);
    expect(afterOutlier?.learnedPrepMinutes).toBe(21);
  });
});
