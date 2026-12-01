import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { io as createSocket, type Socket } from 'socket.io-client';
import { MongoMemoryServer } from 'mongodb-memory-server';
import session from 'express-session';
import { env } from './config/env.js';
import { Restaurant } from './models/Restaurant.js';
import { User } from './models/User.js';
import { DiningTable } from './models/DiningTable.js';
import { Category } from './models/Category.js';
import { MenuItem } from './models/MenuItem.js';
import { Customer } from './models/Customer.js';
import { CustomerSession } from './models/CustomerSession.js';
import { Order } from './models/Order.js';
import { TableCart } from './models/TableCart.js';
import { AuthVerification, EmailQuota } from './models/AuthVerification.js';

type Phase = { guests: number; durationSeconds: number };
type Latency = { operation: string; ms: number; status: number };
interface LoadTestResponseBody {
  mockOtp: string;
  url: string;
  dbConnected: boolean;
  restaurant: { id: string };
  category: { _id: string };
  item: { _id: string };
  table: { id: string; pin?: string };
  order: { id: string };
  error?: { code?: string; message?: string };
  [key: string]: unknown;
}
const args = new Set(process.argv.slice(2));
const full = args.has('--full');
const cleanupOnly = args.has('--cleanup-only');
const edgeOnly = args.has('--edge-only');
const runId = process.env.MESA_LOADTEST_RUN_ID || randomUUID();
const runSlug = `mesa-load-${runId.replaceAll('-', '').slice(0, 20)}`.toLowerCase();
const phases: Phase[] = full
  ? [{ guests: 100, durationSeconds: 30 }, { guests: 400, durationSeconds: 60 }, { guests: 800, durationSeconds: 60 }, { guests: 1600, durationSeconds: 90 }]
  : [{ guests: 5, durationSeconds: 10 }, { guests: 20, durationSeconds: 15 }, { guests: 40, durationSeconds: 20 }];
const target = new URL(process.env.MESA_LOADTEST_BASE_URL || `http://127.0.0.1:${env.PORT}`);
const latencies: Latency[] = [];
const errors: Array<{ operation: string; status?: number; message: string }> = [];
const edgeChecks: Array<{ check: string; expected: string; actual: string; passed: boolean }> = [];
const hostState = new Map<number, Promise<{ cookie: string; pin: string }>>();
const scannedTables = new Set<number>();
let orderEvents = 0;
const staffSockets: Socket[] = [];
let appServer: import('./app.js').ProjectQrApplication | undefined;
let memoryMongo: MongoMemoryServer | undefined;
let testRestaurantIds: mongoose.Types.ObjectId[] = [];

function checkTarget(): void {
  if (env.NODE_ENV === 'production') throw new Error('Refusing load test: NODE_ENV=production.');
  if (!full && !edgeOnly && !cleanupOnly) throw new Error('Choose --full for all 1,600 guests or --edge-only for edge checks.');
}

async function request(path: string, options: RequestInit = {}, cookie?: string): Promise<{ response: Response; body: LoadTestResponseBody; cookie?: string; ms: number }> {
  const started = performance.now();
  const headers = new Headers(options.headers);
  headers.set('content-type', 'application/json');
  if (cookie) headers.set('cookie', cookie);
  let response: Response;
  try {
    response = await fetch(new URL(path, target), { ...options, headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push({ operation: path, message });
    throw error;
  }
  const ms = performance.now() - started;
  const text = await response.text();
  let body = {} as LoadTestResponseBody;
  try {
    const parsed: unknown = text ? JSON.parse(text) : {};
    body = (parsed && typeof parsed === 'object' ? parsed : { raw: parsed }) as LoadTestResponseBody;
  } catch {
    body = { raw: text } as unknown as LoadTestResponseBody;
  }
  latencies.push({ operation: path, ms, status: response.status });
  if (!response.ok) errors.push({ operation: path, status: response.status, message: body?.error?.code || body?.error?.message || `HTTP ${response.status}` });
  const setCookie = response.headers.get('set-cookie');
  return { response, body, cookie: setCookie?.split(';', 1)[0], ms };
}

async function seed(): Promise<Array<{ token: string; menuItemId: string; tableId: string }>> {
  const fixtures = [];
  let globalTableIndex = 0;
  for (let index = 0; index < 20; index++) {
    const suffix = `${runId.slice(0, 8)}${index.toString().padStart(2, '0')}`;
    const email = `load-${suffix}@mesa-load.test`;
    const requested = await request('/api/auth/register-request', { method: 'POST', body: JSON.stringify({ restaurantName: `Mesa Load ${suffix}`, ownerName: `Load Owner ${index}`, email, password: `Load-test-${runId.slice(0, 12)}-Aa1!`, website: '' }) });
    if (!requested.response.ok || !requested.body.mockOtp) throw new Error(`Website signup request failed (${requested.response.status}): ${JSON.stringify(requested.body)}`);
    const registered = await request('/api/auth/register-verify', { method: 'POST', body: JSON.stringify({ email, code: requested.body.mockOtp }) }, requested.cookie);
    if (registered.response.status !== 201) throw new Error(`Website signup verification failed (${registered.response.status}): ${JSON.stringify(registered.body)}`);
    const ownerCookie = registered.cookie;
    const restaurantId = registered.body.restaurant.id;
    testRestaurantIds.push(new mongoose.Types.ObjectId(restaurantId));
    await Restaurant.updateOne({ _id: restaurantId }, { $set: { slug: runSlug + `-${index}`, name: `LOAD TEST ${suffix}` } });
    const category = await request('/api/categories', { method: 'POST', body: JSON.stringify({ name: 'Load test menu' }) }, ownerCookie);
    if (!category.response.ok) throw new Error(`Fixture category failed: ${JSON.stringify(category.body)}`);
    const item = await request('/api/menu', { method: 'POST', body: JSON.stringify({ categoryId: category.body.category._id, name: 'Synthetic test item', pricePaise: 100 }) }, ownerCookie);
    if (!item.response.ok) throw new Error(`Fixture menu failed: ${JSON.stringify(item.body)}`);
    const menuItemId = item.body.item._id;
    const tables = [];
    for (let tableNumber = 1; tableNumber <= 20; tableNumber++) {
      const created = await request('/api/tables', { method: 'POST', body: JSON.stringify({ label: `Load-${suffix}-${tableNumber}`, capacity: 4 }) }, ownerCookie);
      if (!created.response.ok) throw new Error(`Fixture table failed: ${JSON.stringify(created.body)}`);
      const qr = await request(`/api/tables/${created.body.table.id}/qr`, { method: 'POST' }, ownerCookie);
      if (!qr.response.ok) throw new Error(`Fixture QR failed: ${JSON.stringify(qr.body)}`);
      tables.push({ token: new URL(qr.body.url).pathname.split('/').pop()!, tableId: created.body.table.id });
    }
    if (!ownerCookie) throw new Error('Website signup returned no owner session cookie.');
    const staffSocket = createSocket(target.origin, { extraHeaders: { cookie: ownerCookie }, transports: ['websocket'], reconnection: false });
    staffSocket.on('order:new', () => { orderEvents++; });
    staffSockets.push(staffSocket);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Kitchen socket handshake timed out for restaurant ${index + 1}`)), 10_000);
      staffSocket.once('connect', () => { clearTimeout(timer); resolve(); });
      staffSocket.once('connect_error', (e) => { clearTimeout(timer); reject(e); });
    });
    fixtures.push(...tables.map((table) => ({ ...table, menuItemId, guestIndex: globalTableIndex++ } as typeof table & { menuItemId: string; guestIndex: number })));
  }
  return fixtures;
}

async function joinGuest(index: number, fixtures: Array<{ token: string; menuItemId: string; tableId: string }>): Promise<void> {
  const tableIndex = Math.floor(index / 4);
  const fixture = fixtures[tableIndex];
  if (!fixture) throw new Error(`Missing test fixture for guest ${index}.`);
  if (!scannedTables.has(tableIndex)) {
    const scan = await request(`/api/public/tables/${fixture.token}`);
    if (!scan.response.ok || scan.body.table?.id !== fixture.tableId) throw new Error(`QR scan failed for table ${tableIndex}: ${JSON.stringify(scan.body)}`);
    scannedTables.add(tableIndex);
  }
  const hostIndex = tableIndex * 4;
  let hostPromise = hostState.get(tableIndex);
  if (!hostPromise) {
    hostPromise = (async () => {
      const result = await request('/api/customer/quick-join', { method: 'POST', body: JSON.stringify({ token: fixture.token, name: `Load Guest ${hostIndex}` }) });
      if (!result.response.ok) throw new Error(`Host guest ${hostIndex} failed to join: ${JSON.stringify(result.body)}`);
      return { cookie: result.cookie || '', pin: result.body.table.pin || '' };
    })();
    hostState.set(tableIndex, hostPromise);
  }
  const host = await hostPromise;
  const joined = index === hostIndex
    ? { response: new Response(null, { status: 200 }), cookie: host.cookie }
    : await request('/api/customer/quick-join', { method: 'POST', body: JSON.stringify({ token: fixture.token, name: `Load Guest ${index}`, pin: host.pin }) });
  if (!joined.response.ok) return;
  const customerCookie = joined.cookie;
  const orderKey = `load-${runId.replaceAll('-', '').slice(0, 12)}-${index.toString().padStart(4, '0')}`;
  await request('/api/customer/orders', { method: 'POST', body: JSON.stringify({ token: fixture.token, idempotencyKey: orderKey, items: [{ menuItemId: fixture.menuItemId, quantity: 1, expectedUnitPricePaise: 100 }], notes: `Load test ${runId}` }) }, customerCookie);
}

async function runEdgeCases(fixtures: Array<{ token: string; menuItemId: string; tableId: string }>): Promise<void> {
  const tableIndex = fixtures.length - 1;
  const table = fixtures[tableIndex];
  if (!table) throw new Error('Missing edge-case fixture.');
  const firstGuestIndex = tableIndex * 4;
  for (let index = 0; index < 4; index++) await joinGuest(firstGuestIndex + index, fixtures);
  const host = await hostState.get(tableIndex);
  if (!host) throw new Error('Edge-case host session is missing.');
  const pin = host.pin;
  const fullTableJoin = await request('/api/customer/quick-join', { method: 'POST', body: JSON.stringify({ token: table.token, name: 'Edge Guest Overflow', pin }) });
  checkEdge('table capacity', '409 TABLE_FULL', `${fullTableJoin.response.status} ${fullTableJoin.body?.error?.code || 'OK'}`, fullTableJoin.response.status === 409 && fullTableJoin.body?.error?.code === 'TABLE_FULL', '/api/customer/quick-join', 409);
  const malformed = await request('/api/customer/orders', { method: 'POST', body: JSON.stringify({ token: table.token, idempotencyKey: 'invalid-edge-key-0001', items: [] }) }, host.cookie);
  checkEdge('malformed order', '400 INVALID_INPUT', `${malformed.response.status} ${malformed.body?.error?.code || 'OK'}`, malformed.response.status === 400 && malformed.body?.error?.code === 'INVALID_INPUT', '/api/customer/orders', 400);
  const badPrice = await request('/api/customer/orders', { method: 'POST', body: JSON.stringify({ token: table.token, idempotencyKey: `price-edge-${runId.slice(0, 16)}`, items: [{ menuItemId: table.menuItemId, quantity: 1, expectedUnitPricePaise: 999 }] }) }, host.cookie);
  checkEdge('stale menu price', '409 PRICE_CHANGED', `${badPrice.response.status} ${badPrice.body?.error?.code || 'OK'}`, badPrice.response.status === 409 && badPrice.body?.error?.code === 'PRICE_CHANGED', '/api/customer/orders', 409);
  const key = `idem-edge-${runId.slice(0, 18)}`;
  const orderBody = { token: table.token, idempotencyKey: key, items: [{ menuItemId: table.menuItemId, quantity: 1, expectedUnitPricePaise: 100 }] };
  const first = await request('/api/customer/orders', { method: 'POST', body: JSON.stringify(orderBody) }, host.cookie);
  const retry = await request('/api/customer/orders', { method: 'POST', body: JSON.stringify(orderBody) }, host.cookie);
  const idempotent = first.response.status === 201 && retry.response.status === 200 && first.body?.order?.id === retry.body?.order?.id;
  edgeChecks.push({ check: 'idempotent retry', expected: '201 then 200 with same order ID', actual: `${first.response.status} then ${retry.response.status}, ${first.body?.order?.id === retry.body?.order?.id ? 'same' : 'different'} order ID`, passed: idempotent });
  if (!idempotent) errors.push({ operation: 'idempotency-edge', status: retry.response.status, message: 'Same idempotency key did not return the original order.' });
}

function checkEdge(check: string, expected: string, actual: string, passed: boolean, operation: string, status: number): void {
  edgeChecks.push({ check, expected, actual, passed });
  if (passed) {
    let index = -1;
    for (let position = errors.length - 1; position >= 0; position--) {
      if (errors[position]?.operation === operation && errors[position]?.status === status) { index = position; break; }
    }
    if (index >= 0) errors.splice(index, 1);
  } else {
    errors.push({ operation: `edge:${check}`, status, message: `Expected ${expected}, got ${actual}` });
  }
}

function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  return values.slice().sort((a, b) => a - b)[Math.min(values.length - 1, Math.ceil(values.length * p) - 1)] ?? null;
}

function report(): void {
  const orderRows = latencies.filter((r) => r.operation === '/api/customer/orders');
  const successOrders = orderRows.filter((r) => r.status === 201).length;
  const duplicateOrders = orderRows.filter((r) => r.status === 200).length;
  const summary = {
    runId,
    target: target.origin,
    mode: edgeOnly ? 'edge-cases' : full ? 'full' : 'smoke',
    orderAttempts: orderRows.length,
    orderSuccess: successOrders,
    orderDuplicateResponses: duplicateOrders,
    orderErrors: orderRows.length - successOrders - duplicateOrders,
    orderLatencyMs: { p50: percentile(orderRows.map((r) => r.ms), 0.50), p95: percentile(orderRows.map((r) => r.ms), 0.95), p99: percentile(orderRows.map((r) => r.ms), 0.99), max: orderRows.length ? Math.max(...orderRows.map((r) => r.ms)) : null },
    allApiLatencyMs: { p50: percentile(latencies.map((r) => r.ms), 0.50), p95: percentile(latencies.map((r) => r.ms), 0.95), p99: percentile(latencies.map((r) => r.ms), 0.99) },
    kitchenSocket: { expectedOrderEvents: successOrders, receivedOrderEvents: orderEvents, deliveryRate: successOrders ? orderEvents / successOrders : null },
    httpErrors: errors.reduce<Record<string, number>>((acc, error) => { const key = `${error.status ?? 'network'} ${error.message}`; acc[key] = (acc[key] ?? 0) + 1; return acc; }, {}),
    edgeChecks,
    phases
  };
  console.log(JSON.stringify(summary, null, 2));
}

async function cleanup(): Promise<void> {
  if (!testRestaurantIds.length) testRestaurantIds = await Restaurant.find({ name: new RegExp(`^LOAD TEST ${runId.slice(0, 8)}`) }, '_id').distinct('_id');
  if (!testRestaurantIds.length) { console.log('No tagged load-test restaurants found; nothing to clean.'); return; }
  const filter = { restaurantId: { $in: testRestaurantIds } };
  const [orders, tables] = await Promise.all([
    Order.deleteMany(filter), DiningTable.find(filter, '_id').lean()
  ]);
  const tableIds = tables.map((table) => table._id);
  const sessions = await CustomerSession.find({ tableId: { $in: tableIds } }, 'customerId').lean();
  const customerIds = sessions.map((s) => s.customerId);
  await Promise.all([
    TableCart.deleteMany({ tableId: { $in: tableIds } }),
    CustomerSession.deleteMany({ tableId: { $in: tableIds } }),
    DiningTable.deleteMany({ _id: { $in: tableIds } }),
    Category.deleteMany(filter),
    MenuItem.deleteMany(filter),
    Customer.deleteMany({ _id: { $in: customerIds } }),
    User.deleteMany({ restaurantId: { $in: testRestaurantIds } }),
    Restaurant.deleteMany({ _id: { $in: testRestaurantIds }, name: /^LOAD TEST / }),
    AuthVerification.deleteMany({ identifier: /^load-/ }),
    EmailQuota.deleteMany({})
  ]);
  console.log(`Removed only load-test fixtures for ${testRestaurantIds.length} tagged restaurant(s); deleted ${orders.deletedCount} orders.`);
}

async function main(): Promise<void> {
  if (env.NODE_ENV === 'production') throw new Error('Refusing: load test requires NODE_ENV=development/test.');
  checkTarget();
  if (cleanupOnly) throw new Error('Cleanup is automatic and in-memory; there are no persistent load-test records to clean.');
  process.env.NODE_ENV = 'test';
  env.NODE_ENV = 'test';
  memoryMongo = await MongoMemoryServer.create();
  await mongoose.connect(memoryMongo.getUri(`mesa-load-${runId.slice(0, 8)}`), { maxPoolSize: 120, serverSelectionTimeoutMS: 8000 });
  console.log('Using disposable in-memory MongoDB. The app .env database will not be accessed.');
  const { createApplication } = await import('./app.js');
  appServer = createApplication(new session.MemoryStore());
  await new Promise<void>((resolve, reject) => {
    const listener = appServer!.httpServer.listen(0, '127.0.0.1', resolve);
    listener.once('error', reject);
  });
  const address = appServer.httpServer.address() as import('node:net').AddressInfo;
  (target as URL).port = String(address.port);
  console.log(`Started local app ${target.origin}; simulating browser HTTP and kitchen socket flows.`);
  const health = await request('/api/health');
  if (!health.response.ok || !health.body.dbConnected) throw new Error('Target health check failed or database is disconnected.');
  let fixtures: Array<{ token: string; menuItemId: string; tableId: string }> = [];
  try {
    fixtures = await seed();
    console.log(`Seeded ${fixtures.length} test tables in 20 tagged restaurants. Run ID: ${runId}`);
    if (edgeOnly) await runEdgeCases(fixtures);
    let guestsCompleted = 0;
    for (const phase of edgeOnly ? [] : phases) {
      const previous = latencies.filter((r) => r.operation === '/api/customer/orders').length;
      const targetGuests = Math.min(phase.guests, fixtures.length * 4) - guestsCompleted;
      let started = 0;
      const workers = Array.from({ length: Math.min(targetGuests, 40) }, async () => {
        while (true) {
          const slot = started++;
          if (slot >= targetGuests) return;
          const index = guestsCompleted + slot;
          await joinGuest(index, fixtures);
          if (phase.durationSeconds > 0) await new Promise((resolve) => setTimeout(resolve, phase.durationSeconds * 1000 / targetGuests));
        }
      });
      await Promise.all(workers);
      guestsCompleted += targetGuests;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      console.log(`Phase ${phase.guests}: ${latencies.filter((r) => r.operation === '/api/customer/orders').length - previous} order attempts, ${errors.length} cumulative errors.`);
      report();
      if (errors.some((e) => e.status === 429 || (e.status && e.status >= 500))) break;
    }
  } finally {
    for (const socket of staffSockets) socket.disconnect();
    report();
    await cleanup();
    if (appServer) await new Promise<void>((resolve) => appServer!.io.close(() => resolve()));
    await mongoose.disconnect();
    await memoryMongo?.stop();
  }
}

main().catch(async (error: unknown) => {
  console.error(`Load test stopped safely: ${error instanceof Error ? error.message : String(error)}`);
  for (const socket of staffSockets) socket.disconnect();
  if (testRestaurantIds.length && mongoose.connection.readyState === 1) await cleanup().catch((cleanupError) => console.error('Scoped cleanup failed:', cleanupError));
  if (appServer) await new Promise<void>((resolve) => appServer!.io.close(() => resolve()));
  await mongoose.disconnect().catch(() => undefined);
  await memoryMongo?.stop();
  process.exitCode = 1;
});
