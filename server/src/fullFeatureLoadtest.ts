import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import session from 'express-session';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { io as createSocket, type Socket } from 'socket.io-client';
import { env } from './config/env.js';

interface JsonBody {
  mockOtp?: string;
  url?: string;
  dbConnected?: boolean;
  restaurant?: { id?: string; name?: string };
  category?: { _id?: string };
  item?: { _id?: string };
  table?: { id?: string; pin?: string };
  order?: { id?: string; orderNumber?: string; status?: string };
  orders?: Array<{ id?: string }>;
  review?: { id?: string };
  request?: { id?: string };
  summary?: { totalReviews?: number };
  report?: { orderCounts?: { paidOrders?: number } };
  paymentIntent?: { mode?: string };
  error?: { code?: string; message?: string };
  [key: string]: unknown;
}

interface RestaurantAgent {
  index: number;
  restaurantId: string;
  email: string;
  password: string;
  ownerCookie: string;
  staffCookie: string;
  staffPhone: string;
  categoryId: string;
  menuItemId: string;
  tables: Array<{ tableId: string; token: string }>;
  socket: Socket;
  receivedOrderEvents: number;
  receivedBillEvents: number;
  receivedReviewAlerts: number;
  targetCustomers: number;
}

const runId = randomUUID();
const latencies: Array<{ op: string; ms: number; status: number }> = [];
const failures: Array<{ op: string; status?: number; message: string }> = [];
let baseUrl = 'http://127.0.0.1:4000';

async function apiCall(
  op: string,
  path: string,
  options: RequestInit = {},
  cookie?: string
): Promise<{ status: number; ok: boolean; body: JsonBody; cookie?: string; ms: number }> {
  const started = performance.now();
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  if (cookie) headers.set('cookie', cookie);

  const response = await fetch(new URL(path, baseUrl), { ...options, headers });
  const ms = performance.now() - started;
  const text = await response.text();
  let body = {} as JsonBody;
  try {
    const parsed: unknown = text ? JSON.parse(text) : {};
    body = (parsed && typeof parsed === 'object' ? parsed : { raw: parsed }) as JsonBody;
  } catch {
    body = { raw: text } as unknown as JsonBody;
  }
  latencies.push({ op, ms, status: response.status });
  if (!response.ok) {
    failures.push({
      op,
      status: response.status,
      message: body.error?.code || body.error?.message || `HTTP ${response.status}`
    });
  }
  const setCookie = response.headers.get('set-cookie');
  return {
    status: response.status,
    ok: response.ok,
    body,
    cookie: setCookie?.split(';', 1)[0],
    ms
  };
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  return Math.round((sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] ?? 0) * 10) / 10;
}

// Unequal realistic customer distribution summing to exactly 1000 across 20 restaurants:
// 4 busy flagship restaurants (100 each = 400), 10 medium (45 each = 450), 6 quiet (25 each = 150)
const UNEQUAL_WEIGHTS = [
  100, 100, 100, 100,
  45, 45, 45, 45, 45, 45, 45, 45, 45, 45,
  25, 25, 25, 25, 25, 25
];

async function setupRestaurantAgent(index: number): Promise<RestaurantAgent> {
  const suffix = `${runId.slice(0, 6)}${String(index).padStart(2, '0')}`;
  const email = `rest-${suffix}@spiceqa.in`;
  const password = `MesaLoadPass${index}1`;

  // 1. 2-step Email OTP Registration
  const reqReg = await apiCall('auth:register-request', '/api/auth/register-request', {
    method: 'POST',
    body: JSON.stringify({
      restaurantName: `Restaurant ${index + 1} (${suffix})`,
      ownerName: `Owner ${index + 1}`,
      email,
      password,
      website: ''
    })
  });
  if (!reqReg.ok || !reqReg.body.mockOtp) {
    throw new Error(`Restaurant ${index} register-request failed: ${JSON.stringify(reqReg.body)}`);
  }

  const verReg = await apiCall('auth:register-verify', '/api/auth/register-verify', {
    method: 'POST',
    body: JSON.stringify({ email, code: reqReg.body.mockOtp })
  }, reqReg.cookie);
  if (verReg.status !== 201 || !verReg.cookie || !verReg.body.restaurant?.id) {
    throw new Error(`Restaurant ${index} register-verify failed: ${JSON.stringify(verReg.body)}`);
  }
  const ownerCookie = verReg.cookie;
  const restaurantId = verReg.body.restaurant.id;

  // 2. Settings (Language, Google Review URL, Dish Reviews, Razorpay test config for payment-intent)
  const langs = ['en', 'hi', 'mr'] as const;
  await apiCall('restaurant:settings', '/api/restaurant/settings', {
    method: 'PATCH',
    body: JSON.stringify({
      defaultLanguage: langs[index % 3],
      googleReviewUrl: `https://g.page/r/mesa-${suffix}/review`,
      enableDishReviews: true
    })
  }, ownerCookie);

  // 3. Create Phone-Only Staff & Test Staff Login
  const staffPhone = `98${String(10000000 + index).slice(0, 8)}`;
  const staffPass = `StaffPass${index}1`;
  await apiCall('restaurant:create-staff', '/api/restaurant/staff', {
    method: 'POST',
    body: JSON.stringify({
      name: `Captain ${index + 1}`,
      phone: staffPhone,
      password: staffPass,
      role: 'manager'
    })
  }, ownerCookie);

  const staffLogin = await apiCall('auth:staff-login', '/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: staffPhone, password: staffPass })
  });
  const staffCookie = staffLogin.cookie || ownerCookie;

  // 4. Create Category & Menu Item with Hindi/Marathi translations, variants, addons & availability toggle
  const catRes = await apiCall('catalog:create-category', '/api/categories', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Signature Mains',
      description: 'Freshly prepared',
      translations: {
        hi: { name: 'खास पकवान', description: 'ताज़ा तैयार' },
        mr: { name: 'खास पदार्थ', description: 'ताजे तयार' }
      }
    })
  }, ownerCookie);
  const categoryId = catRes.body.category?._id || '';

  const itemRes = await apiCall('catalog:create-item', '/api/menu', {
    method: 'POST',
    body: JSON.stringify({
      categoryId,
      name: 'Paneer Tikka Masala',
      description: 'Char-grilled cottage cheese',
      pricePaise: 25000,
      variants: [{ name: 'Half', pricePaise: 18000 }, { name: 'Full', pricePaise: 25000 }],
      addons: [{ name: 'Extra Butter', pricePaise: 3000 }],
      dietary: 'VEG',
      isBestseller: true,
      translations: {
        hi: { name: 'पनीर टिक्का मसाला', description: 'तंदूरी पनीर' },
        mr: { name: 'पनीर टिक्का मसाला', description: 'तंदुरी पनीर' }
      }
    })
  }, ownerCookie);
  const menuItemId = itemRes.body.item?._id || '';

  await apiCall('catalog:toggle-availability', `/api/menu/${menuItemId}/availability`, {
    method: 'PATCH',
    body: JSON.stringify({ available: true })
  }, ownerCookie);

  // 5. Create 10 Tables per Restaurant (capacity 15 so unequal bursts fit cleanly) + Generate QRs
  const tables: Array<{ tableId: string; token: string }> = [];
  for (let t = 1; t <= 10; t++) {
    const tbl = await apiCall('tables:create', '/api/tables', {
      method: 'POST',
      body: JSON.stringify({ label: `Table ${t}`, capacity: 15 })
    }, ownerCookie);
    const tableId = tbl.body.table?.id || '';
    const qr = await apiCall('tables:qr', `/api/tables/${tableId}/qr`, { method: 'POST' }, ownerCookie);
    const token = new URL(qr.body.url || '').pathname.split('/').pop() || '';
    tables.push({ tableId, token });
  }

  // 6. Connect Kitchen/Restaurant Socket.IO
  const socket = createSocket(baseUrl, { extraHeaders: { cookie: ownerCookie }, transports: ['websocket'], reconnection: false });
  const agent: RestaurantAgent = {
    index,
    restaurantId,
    email,
    password,
    ownerCookie,
    staffCookie,
    staffPhone,
    categoryId,
    menuItemId,
    tables,
    socket,
    receivedOrderEvents: 0,
    receivedBillEvents: 0,
    receivedReviewAlerts: 0,
    targetCustomers: UNEQUAL_WEIGHTS[index] ?? 50
  };

  socket.on('order:new', () => { agent.receivedOrderEvents++; });
  socket.on('service:request', () => { agent.receivedBillEvents++; });
  socket.on('review:alert', () => { agent.receivedReviewAlerts++; });

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Socket timeout for restaurant ${index}`)), 10_000);
    socket.once('connect', () => { clearTimeout(timer); resolve(); });
    socket.once('connect_error', (err) => { clearTimeout(timer); reject(err); });
  });

  return agent;
}

async function runCustomerJourney(
  customerGlobalIndex: number,
  agent: RestaurantAgent,
  tableSlot: number,
  tablePinCache: Map<string, Promise<string>>
): Promise<void> {
  const table = agent.tables[tableSlot]!;
  const tableKey = `${agent.index}:${tableSlot}`;

  // 1. Scan QR
  await apiCall('customer:scan', `/api/public/tables/${table.token}`);

  // 2. Quick-Join (first guest at table creates host PIN; others join with PIN or separateTab)
  let pinPromise = tablePinCache.get(tableKey);
  let customerCookie: string | undefined;

  if (!pinPromise) {
    let resolvePin!: (pin: string) => void;
    pinPromise = new Promise<string>((r) => { resolvePin = r; });
    tablePinCache.set(tableKey, pinPromise);
    const hostJoin = await apiCall('customer:quick-join', '/api/customer/quick-join', {
      method: 'POST',
      body: JSON.stringify({ token: table.token, name: `Guest ${customerGlobalIndex}` })
    });
    resolvePin(hostJoin.body.table?.pin || '');
    customerCookie = hostJoin.cookie;
  } else {
    const pin = await pinPromise;
    const useSeparateTab = customerGlobalIndex % 5 === 0;
    const join = await apiCall('customer:quick-join', '/api/customer/quick-join', {
      method: 'POST',
      body: JSON.stringify({
        token: table.token,
        name: `Guest ${customerGlobalIndex}`,
        ...(useSeparateTab ? { separateTab: true } : { pin })
      })
    });
    customerCookie = join.cookie;
  }

  if (!customerCookie) return;

  // 3. Fetch Menu + Highlights
  await apiCall('customer:menu', `/api/customer/menu?token=${table.token}`, {}, customerCookie);

  // 4. Add to Cart & Read Cart
  await apiCall('customer:cart-add', '/api/customer/cart/items', {
    method: 'POST',
    body: JSON.stringify({
      token: table.token,
      menuItemId: agent.menuItemId,
      quantity: 1,
      selectedVariant: { name: 'Full', pricePaise: 25000 },
      selectedAddons: [{ name: 'Extra Butter', pricePaise: 3000 }],
      notes: 'Medium spicy'
    })
  }, customerCookie);
  await apiCall('customer:cart-get', `/api/customer/cart?token=${table.token}`, {}, customerCookie);

  // 5. Place Order
  const orderRes = await apiCall('customer:order-create', '/api/customer/orders', {
    method: 'POST',
    body: JSON.stringify({
      token: table.token,
      idempotencyKey: `lt-${runId.slice(0, 8)}-${String(customerGlobalIndex).padStart(4, '0')}`,
      items: [{
        menuItemId: agent.menuItemId,
        quantity: 1,
        selectedVariant: { name: 'Full', pricePaise: 25000 },
        selectedAddons: [{ name: 'Extra Butter', pricePaise: 3000 }],
        expectedUnitPricePaise: 28000
      }],
      notes: 'Load test order'
    })
  }, customerCookie);
  const orderId = orderRes.body.order?.id;

  // 6. Track Order
  if (orderId) {
    await apiCall('customer:order-track', `/api/customer/orders/${orderId}?token=${table.token}`, {}, customerCookie);
  }

  // 7. Ask for Bill (Cash or Card) + Water Service Request
  await apiCall('customer:ask-bill', '/api/customer/service-request', {
    method: 'POST',
    body: JSON.stringify({
      token: table.token,
      type: 'BILL',
      notes: customerGlobalIndex % 2 === 0 ? 'Payment method: Cash' : 'Payment method: Card'
    })
  }, customerCookie);

  // 8. Submit Review (mix of 5-star and 2-star + dish ratings) & Google Review click
  if (orderId) {
    const rating = customerGlobalIndex % 10 === 0 ? 2 : 5;
    const revRes = await apiCall('customer:review', '/api/customer/reviews', {
      method: 'POST',
      body: JSON.stringify({
        token: table.token,
        orderId,
        rating,
        tags: rating <= 3 ? ['SLOW_SERVICE'] : [],
        comment: rating <= 3 ? 'Slightly slow during rush' : 'Great food!',
        dishRatings: [{ menuItemId: agent.menuItemId, name: 'Paneer Tikka Masala', liked: rating >= 4 }]
      })
    }, customerCookie);
    if (revRes.body.review?.id && customerGlobalIndex % 3 === 0) {
      await apiCall('customer:google-click', `/api/customer/reviews/${revRes.body.review.id}/google-click?token=${table.token}`, {
        method: 'PATCH',
        body: '{}'
      }, customerCookie);
    }
  }

  // 9. Customer Logout
  await apiCall('customer:logout', '/api/customer/logout', { method: 'POST' }, customerCookie);
}

async function runRestaurantOperations(agent: RestaurantAgent): Promise<void> {
  // Fetch orders, advance a batch through kitchen workflow, settle bills, check reviews & day-close, vacate tables
  const ordersRes = await apiCall('restaurant:list-orders', '/api/restaurant/orders', {}, agent.staffCookie);
  const orders = (ordersRes.body.orders || []).slice(0, 10);
  for (const ord of orders) {
    if (!ord.id) continue;
    await apiCall('restaurant:order-status', `/api/restaurant/orders/${ord.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'ACCEPTED' })
    }, agent.staffCookie);
    await apiCall('restaurant:order-status', `/api/restaurant/orders/${ord.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'PREPARING' })
    }, agent.staffCookie);
    await apiCall('restaurant:order-status', `/api/restaurant/orders/${ord.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'READY' })
    }, agent.staffCookie);
    await apiCall('restaurant:order-settle', `/api/restaurant/orders/${ord.id}/settle`, {
      method: 'PATCH',
      body: JSON.stringify({ paymentMethod: 'CASH' })
    }, agent.staffCookie);
  }

  await apiCall('restaurant:reviews', '/api/restaurant/reviews', {}, agent.staffCookie);
  await apiCall('restaurant:day-close', '/api/restaurant/day-close', {}, agent.staffCookie);

  // Test Forgot + Reset password on owner account at end
  const forgot = await apiCall('auth:forgot-password', '/api/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ identifier: agent.email })
  });
  if (forgot.body.mockOtp) {
    await apiCall('auth:reset-password', '/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ identifier: agent.email, code: forgot.body.mockOtp, newPassword: `${agent.password}New` })
    });
  }
}

async function main(): Promise<void> {
  process.env.NODE_ENV = 'test';
  env.NODE_ENV = 'test';
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(`mesa-full-load-${runId.slice(0, 8)}`), { maxPoolSize: 150, serverSelectionTimeoutMS: 10_000 });

  const { createApplication } = await import('./app.js');
  const appServer = createApplication(new session.MemoryStore());
  await new Promise<void>((resolve, reject) => {
    const listener = appServer.httpServer.listen(0, '127.0.0.1', resolve);
    listener.once('error', reject);
  });
  const addr = appServer.httpServer.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const startedAt = performance.now();
  const agents: RestaurantAgent[] = [];

  try {
    // Seed 20 restaurants concurrently in 4 batches of 5
    for (let i = 0; i < 20; i += 5) {
      const batch = await Promise.all([0, 1, 2, 3, 4].map((offset) => setupRestaurantAgent(i + offset)));
      agents.push(...batch);
    }

    // Build 1000 customer tasks with unequal distribution across the 20 restaurants & 10 tables each
    const customerTasks: Array<{ globalIndex: number; agent: RestaurantAgent; tableSlot: number }> = [];
    let globalIndex = 0;
    for (const agent of agents) {
      for (let c = 0; c < agent.targetCustomers; c++) {
        customerTasks.push({
          globalIndex: globalIndex++,
          agent,
          tableSlot: c % 10
        });
      }
    }

    const tablePinCache = new Map<string, Promise<string>>();
    let cursor = 0;
    const CONCURRENCY = 50;
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (true) {
          const idx = cursor++;
          if (idx >= customerTasks.length) return;
          const task = customerTasks[idx]!;
          await runCustomerJourney(task.globalIndex, task.agent, task.tableSlot, tablePinCache);
        }
      })
    );

    // Run restaurant-side fulfillment, billing, reviews, day-close, and forgot/reset password across all 20 restaurants
    await Promise.all(agents.map((agent) => runRestaurantOperations(agent)));

    await new Promise((r) => setTimeout(r, 800));
    const durationSec = Math.round(((performance.now() - startedAt) / 1000) * 100) / 100;

    const totalSocketOrders = agents.reduce((sum, a) => sum + a.receivedOrderEvents, 0);
    const totalSocketBills = agents.reduce((sum, a) => sum + a.receivedBillEvents, 0);
    const totalSocketAlerts = agents.reduce((sum, a) => sum + a.receivedReviewAlerts, 0);
    const orderCreateLatencies = latencies.filter((l) => l.op === 'customer:order-create').map((l) => l.ms);
    const menuLatencies = latencies.filter((l) => l.op === 'customer:menu').map((l) => l.ms);
    const allMs = latencies.map((l) => l.ms);

    const report = {
      restaurants: agents.length,
      tablesPerRestaurant: 10,
      totalTables: agents.length * 10,
      totalCustomersSimulated: customerTasks.length,
      unequalDistributionPerRestaurant: agents.map((a) => a.targetCustomers),
      totalHttpRequests: latencies.length,
      totalFailures: failures.length,
      failuresByOp: failures.reduce<Record<string, number>>((acc, f) => {
        const k = `${f.op} (${f.status ?? 'net'}: ${f.message})`;
        acc[k] = (acc[k] ?? 0) + 1;
        return acc;
      }, {}),
      durationSeconds: durationSec,
      requestsPerSecond: Math.round((latencies.length / durationSec) * 10) / 10,
      latencyMs: {
        allRequests: { p50: percentile(allMs, 0.5), p95: percentile(allMs, 0.95), p99: percentile(allMs, 0.99), max: percentile(allMs, 1) },
        orderCreate: { p50: percentile(orderCreateLatencies, 0.5), p95: percentile(orderCreateLatencies, 0.95), p99: percentile(orderCreateLatencies, 0.99) },
        menuFetch: { p50: percentile(menuLatencies, 0.5), p95: percentile(menuLatencies, 0.95), p99: percentile(menuLatencies, 0.99) }
      },
      socketEventsReceived: {
        orderNew: totalSocketOrders,
        billRequests: totalSocketBills,
        negativeReviewAlerts: totalSocketAlerts
      }
    };

    console.log(JSON.stringify(report, null, 2));
  } finally {
    for (const a of agents) a.socket.disconnect();
    await new Promise<void>((resolve) => appServer.io.close(() => resolve()));
    await mongoose.disconnect();
    await mongod.stop();
  }
}

main().catch((err) => {
  console.error('Full feature load test failed:', err);
  process.exit(1);
});
