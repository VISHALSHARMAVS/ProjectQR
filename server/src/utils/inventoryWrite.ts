import mongoose, { type ClientSession } from 'mongoose';

// Atlas/replica-set writes are atomic. Standalone development databases retain
// compatibility with a process-local per-restaurant lock (not crash-atomic).
const capabilities = new WeakMap<object, Promise<boolean>>();
const locks = new Map<string, Promise<void>>();
async function supportsTransactions(): Promise<boolean> {
  const db = mongoose.connection.db;
  if (!db) throw new Error('Inventory database not connected');
  let value = capabilities.get(db);
  if (!value) {
    value = db.admin().command({ hello: 1 }).then(info => Boolean(info.setName || info.msg === 'isdbgrid'));
    capabilities.set(db, value);
    void value.catch(() => capabilities.delete(db));
  }
  return value;
}
export async function withInventoryWrite<T>(restaurantId: string, work: (session: ClientSession | null) => Promise<T>): Promise<T> {
  if (await supportsTransactions()) return mongoose.connection.transaction(async session => work(session));
  const previous = locks.get(restaurantId) ?? Promise.resolve();
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const tail = previous.then(() => pending);
  locks.set(restaurantId, tail);
  await previous;
  try { return await work(null); }
  finally { release(); if (locks.get(restaurantId) === tail) locks.delete(restaurantId); }
}
