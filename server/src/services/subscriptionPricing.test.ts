import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Plan } from '../models/Plan.js';
import { Subscription } from '../models/Subscription.js';
import { createTrialSubscription, ensureDefaultSubscriptionPlan } from './subscriptionPricing.js';

let mongo: MongoMemoryServer;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe('initial subscription offer', () => {
  it('assigns the first five verified signups ₹699 and later signups ₹999, with a 14-day trial', async () => {
    const plan = await ensureDefaultSubscriptionPlan();
    expect(plan.foundingLimit).toBe(5);
    expect(plan.foundingPricePaise).toBe(69_900);
    expect(plan.pricePaise).toBe(99_900);
    expect(plan.trialDays).toBe(14);

    const before = Date.now();
    const subscriptions = await Promise.all(
      Array.from({ length: 8 }, () => createTrialSubscription(new Types.ObjectId()))
    );

    expect(subscriptions.filter((subscription) => subscription.priceTier === 'FOUNDING')).toHaveLength(5);
    expect(subscriptions.filter((subscription) => subscription.pricePaise === 69_900)).toHaveLength(5);
    expect(subscriptions.filter((subscription) => subscription.priceTier === 'STANDARD')).toHaveLength(3);
    expect(subscriptions.filter((subscription) => subscription.pricePaise === 99_900)).toHaveLength(3);
    expect(subscriptions.every((subscription) => subscription.status === 'TRIAL')).toBe(true);
    expect(subscriptions.every((subscription) => subscription.trialEndsAt!.getTime() - before >= 14 * 24 * 60 * 60 * 1000 - 1000)).toBe(true);

    await Plan.updateOne({ key: plan.key }, { $set: { foundingPricePaise: 79_900, pricePaise: 109_900 } });
    const stored = await Subscription.find().lean();
    expect(stored.filter((subscription) => subscription.priceTier === 'FOUNDING').every((subscription) => subscription.pricePaise === 69_900)).toBe(true);
    expect(stored.filter((subscription) => subscription.priceTier === 'STANDARD').every((subscription) => subscription.pricePaise === 99_900)).toBe(true);
  });
});
