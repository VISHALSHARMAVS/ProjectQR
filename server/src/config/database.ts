import mongoose from 'mongoose';
import { env } from './env.js';
import { Order } from '../models/Order.js';
import { TableCart } from '../models/TableCart.js';

export async function connectDatabase(uri = env.MONGODB_URI): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 8000,
    socketTimeoutMS: 20_000,
    connectTimeoutMS: 10_000,
    maxPoolSize: 25,
    minPoolSize: 2,
    heartbeatFrequencyMS: 10_000
  });
  // Checkout idempotency depends on unique indexes. Do not serve requests before they exist.
  await Promise.all([ensureOrderIndexes(), TableCart.init()]);
  console.info('Connected to MongoDB');
}

/**
 * Keep existing unique indexes with the same ordered keys if they enforce
 * the requested uniqueness (including an older, stronger full unique index).
 * Never drop or weaken a production index during startup.
 * Order autoIndex is disabled because Mongoose would otherwise attempt to
 * recreate the legacy index by its generated name with different options.
 */
export async function ensureOrderIndexes(): Promise<void> {
  await Order.init();
  const existing = await Order.collection.indexes();
  for (const [keys, options] of Order.schema.indexes()) {
    const signature = JSON.stringify(Object.entries(keys));
    const matches = existing.find(index =>
      JSON.stringify(Object.entries(index.key)) === signature &&
      (!options.unique || index.unique === true) &&
      !index.sparse &&
      (!index.partialFilterExpression ||
        JSON.stringify(index.partialFilterExpression) === JSON.stringify(options.partialFilterExpression))
    );
    if (matches) {
      if (options.partialFilterExpression && !matches.partialFilterExpression) {
        console.info('[Mesa] Preserving compatible legacy unique order index:', matches.name);
      }
      continue;
    }
    // The schema uses only ascending and descending scalar index keys.
    await Order.collection.createIndex(keys as Record<string, 1 | -1>, {
      ...(options.unique ? { unique: true } : {}),
      ...(options.name ? { name: options.name } : {}),
      ...(options.partialFilterExpression ? { partialFilterExpression: options.partialFilterExpression } : {}),
      ...(options.sparse ? { sparse: true } : {})
    });
  }
}
