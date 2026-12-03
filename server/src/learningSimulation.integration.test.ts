import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { Category } from './models/Category.js';
import { DiningTable } from './models/DiningTable.js';
import { MasterMenuItem } from './models/MasterMenuItem.js';
import { MenuItem } from './models/MenuItem.js';
import { Restaurant } from './models/Restaurant.js';
import { runLearningSimulation } from './seedLearningData.js';
import { getSmartCartUpsells } from './utils/cartUpsellLearner.js';

let mongod: MongoMemoryServer | undefined;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

beforeEach(async () => {
  await mongoose.connection.db?.dropDatabase();
});

afterAll(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

describe('Self-Learning Simulator & Master Menu Cold-Start Upsells', () => {
  it('uses Master Menu popularity for Day-1 cold-start upsells while respecting VEG safety', async () => {
    const rest = await Restaurant.create({ name: 'Fresh Start Cafe', slug: 'fresh-start-cafe' });
    const [mains, drinks] = await Category.create([
      { restaurantId: rest._id, name: 'South Indian', displayOrder: 0 },
      { restaurantId: rest._id, name: 'Beverages', displayOrder: 1 }
    ]);

    const [mDosa, mCoffee, mChicken] = await MasterMenuItem.create([
      { ean: '1', name: 'Masala Dosa', defaultCategoryName: 'South Indian', dietary: 'VEG', suggestedPricePaise: 13900, popularityScore: 90 },
      { ean: '2', name: 'Filter Coffee', defaultCategoryName: 'Beverages', dietary: 'VEG', suggestedPricePaise: 5900, popularityScore: 95 },
      { ean: '3', name: 'Chicken Biryani', defaultCategoryName: 'Main Course', dietary: 'NON_VEG', suggestedPricePaise: 34900, popularityScore: 100 }
    ]);

    const [dosa, coffee, chicken] = await MenuItem.create([
      { restaurantId: rest._id, categoryId: mains!._id, masterItemId: mDosa!._id, ean: '1', name: 'Masala Dosa', pricePaise: 13900, dietary: 'VEG', available: true },
      { restaurantId: rest._id, categoryId: drinks!._id, masterItemId: mCoffee!._id, ean: '2', name: 'Filter Coffee', pricePaise: 5900, dietary: 'VEG', available: true },
      { restaurantId: rest._id, categoryId: mains!._id, masterItemId: mChicken!._id, ean: '3', name: 'Chicken Biryani', pricePaise: 34900, dietary: 'NON_VEG', available: true }
    ]);

    const upsells = await getSmartCartUpsells({
      restaurantId: rest._id,
      cartMenuItemIds: [String(dosa!._id)],
      limit: 3
    });

    expect(upsells).toHaveLength(1);
    expect(upsells[0]?.id).toBe(String(coffee!._id));
    expect(upsells[0]?.reason).toBe('Guest favorite');
    expect(upsells.some((u) => u.id === String(chicken!._id))).toBe(false);
  });

  it('warms up pairings, prep ETAs, and table turnaround via runLearningSimulation', async () => {
    const rest = await Restaurant.create({ name: 'Sim Demo Hotel', slug: 'sim-demo-hotel' });
    const sim = await runLearningSimulation(rest._id, 25);

    expect(sim.ordersCreated).toBe(25);
    expect(sim.pairingsRecorded).toBe(25);
    expect(sim.prepSamplesUpdated).toBeGreaterThan(40);
    expect(sim.tablesTurned).toBeGreaterThanOrEqual(3);

    const paneer = await MenuItem.findOne({ restaurantId: rest._id, name: 'Paneer Butter Masala' }).lean();
    const naan = await MenuItem.findOne({ restaurantId: rest._id, name: 'Garlic Naan' }).lean();
    expect(paneer?.prepSampleCount).toBeGreaterThan(0);
    expect(paneer?.learnedPrepMinutes).toBeGreaterThan(10);

    const upsells = await getSmartCartUpsells({
      restaurantId: rest._id,
      cartMenuItemIds: [String(paneer!._id)],
      limit: 2
    });
    expect(upsells.some((u) => u.id === String(naan!._id))).toBe(true);
    expect(upsells[0]?.reason).toBe('Frequently ordered together');

    const table = await DiningTable.findOne({ restaurantId: rest._id }).lean();
    expect(table?.avgTurnaroundMinutes).toBeGreaterThanOrEqual(34);
  }, 15_000);
});
