import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Types } from 'mongoose';
import { connectDatabase } from './config/database.js';
import { CashMovement } from './models/CashMovement.js';
import { Category } from './models/Category.js';
import { DiningTable } from './models/DiningTable.js';
import { MenuItem } from './models/MenuItem.js';
import { Order, type OrderDoc } from './models/Order.js';
import { Restaurant } from './models/Restaurant.js';
import { User } from './models/User.js';
import { recordOrderPairings } from './utils/cartUpsellLearner.js';
import { recordCompletedPrepTime } from './utils/prepTimeLearner.js';

export interface LearningSimulationResult {
  ordersCreated: number;
  pairingsRecorded: number;
  prepSamplesUpdated: number;
  tablesTurned: number;
}

/**
 * Simulates realistic multi-day Indian dining & room-service orders for a demo/test restaurant
 * so all self-learning loops (Smart Cart Upsells, Kitchen Prep ETA, Table Turnaround,
 * Category Demand Ranking, and Day Close Cash/Void Audit) are warmed up with realistic data.
 */
export async function runLearningSimulation(
  restaurantId: Types.ObjectId,
  orderCount = 60
): Promise<LearningSimulationResult> {
  const existingCats = await Category.find({ restaurantId }).lean();
  const catMap = new Map(existingCats.map((c) => [c.name.toLowerCase(), c]));

  const ensureCategory = async (name: string, displayOrder: number) => {
    const existing = catMap.get(name.toLowerCase());
    if (existing) return existing;
    const created = await Category.create({ restaurantId, name, displayOrder, active: true });
    catMap.set(name.toLowerCase(), created.toObject());
    return created.toObject();
  };

  const southIndian = await ensureCategory('South Indian', 0);
  const mains = await ensureCategory('Main Course', 1);
  const breads = await ensureCategory('Indian Breads', 2);
  const beverages = await ensureCategory('Beverages', 3);

  const existingItems = await MenuItem.find({ restaurantId }).lean();
  const itemByName = new Map(existingItems.map((i) => [i.name.toLowerCase(), i]));

  const ensureDish = async (spec: {
    categoryId: Types.ObjectId;
    name: string;
    pricePaise: number;
    roomServicePricePaise?: number;
    dietary: 'VEG' | 'NON_VEG' | 'EGG';
    preparationMinutes: number;
    isBestseller?: boolean;
  }) => {
    const existing = itemByName.get(spec.name.toLowerCase());
    if (existing) return existing;
    const created = await MenuItem.create({
      restaurantId,
      categoryId: spec.categoryId,
      name: spec.name,
      pricePaise: spec.pricePaise,
      roomServicePricePaise: spec.roomServicePricePaise ?? null,
      dietary: spec.dietary,
      available: true,
      preparationMinutes: spec.preparationMinutes,
      isBestseller: Boolean(spec.isBestseller)
    });
    itemByName.set(spec.name.toLowerCase(), created.toObject());
    return created.toObject();
  };

  const masalaDosa = await ensureDish({ categoryId: southIndian._id, name: 'Masala Dosa', pricePaise: 13900, roomServicePricePaise: 15900, dietary: 'VEG', preparationMinutes: 10, isBestseller: true });
  const meduVada = await ensureDish({ categoryId: southIndian._id, name: 'Medu Vada', pricePaise: 11900, roomServicePricePaise: 13900, dietary: 'VEG', preparationMinutes: 8 });
  const filterCoffee = await ensureDish({ categoryId: beverages._id, name: 'Filter Coffee', pricePaise: 5900, roomServicePricePaise: 6900, dietary: 'VEG', preparationMinutes: 4, isBestseller: true });
  const paneerMasala = await ensureDish({ categoryId: mains._id, name: 'Paneer Butter Masala', pricePaise: 34900, roomServicePricePaise: 38900, dietary: 'VEG', preparationMinutes: 16, isBestseller: true });
  const garlicNaan = await ensureDish({ categoryId: breads._id, name: 'Garlic Naan', pricePaise: 14900, roomServicePricePaise: 16900, dietary: 'VEG', preparationMinutes: 6 });
  const chickenBiryani = await ensureDish({ categoryId: mains._id, name: 'Chicken Dum Biryani', pricePaise: 39900, roomServicePricePaise: 43900, dietary: 'NON_VEG', preparationMinutes: 20 });
  const masalaChaas = await ensureDish({ categoryId: beverages._id, name: 'Masala Chaas', pricePaise: 6900, roomServicePricePaise: 7900, dietary: 'VEG', preparationMinutes: 3 });

  let tables = await DiningTable.find({ restaurantId, active: true }).lean();
  if (tables.length === 0) {
    await DiningTable.create([
      { restaurantId, label: 'Table 1', tableType: 'DINE_IN', capacity: 4, qrToken: randomBytes(24).toString('base64url') },
      { restaurantId, label: 'Table 2', tableType: 'DINE_IN', capacity: 4, qrToken: randomBytes(24).toString('base64url') },
      { restaurantId, label: 'Room 204', tableType: 'ROOM', roomNumber: '204', qrToken: randomBytes(24).toString('base64url') }
    ]);
    tables = await DiningTable.find({ restaurantId, active: true }).lean();
  }

  const combos = [
    { dishes: [masalaDosa, filterCoffee], prepMins: 11, method: 'UPI' as const },
    { dishes: [masalaDosa, meduVada, filterCoffee], prepMins: 12, method: 'CASH' as const },
    { dishes: [paneerMasala, garlicNaan, masalaChaas], prepMins: 17, method: 'UPI' as const },
    { dishes: [paneerMasala, garlicNaan], prepMins: 15, method: 'CARD' as const },
    { dishes: [chickenBiryani, masalaChaas], prepMins: 21, method: 'ROOM_CHARGE' as const }
  ];

  const now = Date.now();
  let ordersCreated = 0;
  let pairingsRecorded = 0;
  let prepSamplesUpdated = 0;

  const owner = await User.findOne({ restaurantId }).select('_id name').lean();

  for (let idx = 0; idx < orderCount; idx += 1) {
    const combo = combos[idx % combos.length]!;
    const table = tables[idx % tables.length]!;
    const isRoom = table.tableType === 'ROOM' || combo.method === 'ROOM_CHARGE';
    const createdAt = new Date(now - ((orderCount - idx) * 45 * 60_000));
    const readyAt = new Date(createdAt.getTime() + combo.prepMins * 60_000);

    const snapshotItems = combo.dishes.map((dish) => {
      const unitPrice = isRoom && dish.roomServicePricePaise ? dish.roomServicePricePaise : dish.pricePaise;
      return {
        menuItemId: dish._id,
        ean: dish.ean || '',
        name: dish.name,
        unitPricePaise: unitPrice,
        quantity: 1,
        selectedVariant: null,
        selectedAddons: [],
        notes: '',
        subtotalPaise: unitPrice
      };
    });
    const totalPaise = snapshotItems.reduce((sum, i) => sum + i.subtotalPaise, 0);
    const suffix = randomBytes(3).toString('hex').toUpperCase();

    const orderDoc = await Order.create({
      restaurantId,
      tableId: table._id,
      idempotencyKey: `sim_${Date.now()}_${idx}_${suffix}`,
      orderNumber: `SIM-${String(idx + 1).padStart(4, '0')}-${suffix}`,
      items: snapshotItems,
      status: 'DELIVERED',
      statusHistory: [
        { status: 'NEW', at: createdAt, note: '' },
        { status: 'READY', at: readyAt, note: '' },
        { status: 'DELIVERED', at: new Date(readyAt.getTime() + 4 * 60_000), note: '' }
      ],
      subtotalPaise: totalPaise,
      totalPaise,
      paymentStatus: 'PAID',
      paymentMethod: combo.method,
      orderType: isRoom ? 'ROOM_SERVICE' : 'DINE_IN',
      roomNumber: isRoom ? (table.roomNumber || table.label) : '',
      finalPaidPaise: totalPaise,
      settledAt: new Date(readyAt.getTime() + 20 * 60_000),
      createdAt,
      updatedAt: readyAt
    });

    ordersCreated += 1;
    await recordOrderPairings(restaurantId, combo.dishes.map((d) => d._id));
    pairingsRecorded += 1;
    await recordCompletedPrepTime(orderDoc as unknown as OrderDoc, readyAt);
    prepSamplesUpdated += combo.dishes.length;
  }

  // Seed realistic table turnaround averages
  for (let tIdx = 0; tIdx < tables.length; tIdx += 1) {
    const t = tables[tIdx]!;
    await DiningTable.updateOne(
      { _id: t._id, restaurantId },
      { $set: { avgTurnaroundMinutes: 34 + (tIdx % 3) * 6, turnaroundSampleCount: 12 } }
    );
  }

  // Seed today's cash drawer opening float if none exists yet
  const today = new Date().toISOString().slice(0, 10);
  if (owner && !await CashMovement.exists({ restaurantId, date: today })) {
    await CashMovement.create([
      {
        restaurantId,
        date: today,
        type: 'OPENING_FLOAT',
        amountPaise: 200000,
        reason: 'Morning register opening float',
        recordedByUserId: owner._id,
        recordedByName: owner.name
      },
      {
        restaurantId,
        date: today,
        type: 'PAY_OUT',
        amountPaise: 25000,
        reason: 'Fresh milk & ice cubes purchase',
        recordedByUserId: owner._id,
        recordedByName: owner.name
      }
    ]);
  }

  return {
    ordersCreated,
    pairingsRecorded,
    prepSamplesUpdated,
    tablesTurned: tables.length
  };
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_LEARNING_SEED !== 'true') {
    throw new Error('Learning simulator cannot run in production without ALLOW_DEMO_LEARNING_SEED=true.');
  }
  await connectDatabase();
  const slug = process.env.SEED_RESTAURANT_SLUG?.trim().toLowerCase() || 'projectqr-demo';
  const restaurant = await Restaurant.findOne({ slug });
  if (!restaurant) {
    throw new Error(`Restaurant with slug "${slug}" not found. Run "npm run seed" first or set SEED_RESTAURANT_SLUG.`);
  }
  const count = Number(process.env.SEED_LEARNING_ORDERS || 60);
  const result = await runLearningSimulation(restaurant._id, Number.isFinite(count) && count > 0 ? count : 60);
  console.info(`Learning simulation complete for "${restaurant.name}" (${slug}):`, result);
  process.exit(0);
}

const isEntrypoint = process.argv[1] && pathCompare(process.argv[1], fileURLToPath(import.meta.url));
function pathCompare(a: string, b: string): boolean {
  return a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
}

if (isEntrypoint) {
  main().catch((error: unknown) => {
    console.error('Learning seed failed:', error instanceof Error ? error.message : 'Unknown error');
    process.exit(1);
  });
}
