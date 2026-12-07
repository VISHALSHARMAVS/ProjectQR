import { createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import session from 'express-session';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let mongo: MongoMemoryServer | undefined;
let app: import('./app.js').ProjectQrApplication | undefined;
let uploadDirectory: string | undefined;

let MasterMenuItem: typeof import('./models/MasterMenuItem.js').MasterMenuItem;
let MenuItem: typeof import('./models/MenuItem.js').MenuItem;
let CatalogReviewQueue: typeof import('./models/MasterCatalog.js').CatalogReviewQueue;
let PosWebhookOutbox: typeof import('./models/LivingAndPos.js').PosWebhookOutbox;

function agent() {
  return supertest.agent(app!.httpServer);
}

async function setupRestaurant(seed: string) {
  const owner = agent();
  await owner.post('/api/auth/register').send({
    restaurantName: `P34 ${seed}`,
    ownerName: 'Owner',
    email: `p34-${seed}-${Date.now()}@example.com`,
    password: 'Password12345!'
  }).expect(201);
  const cat = await owner.post('/api/categories').send({ name: 'Mains', displayOrder: 0 }).expect(201);
  const dish = await owner.post('/api/menu').send({
    categoryId: cat.body.category._id,
    name: 'Butter Chicken',
    pricePaise: 32000
  }).expect(201);
  const table = await owner.post('/api/tables').send({ label: 'T1', capacity: 4 }).expect(201);
  return {
    owner,
    menuItemId: String(dish.body.item._id),
    tableId: String(table.body.table.id)
  };
}

describe('Phase 3 & Phase 4: Living Recipe Consensus & Mesa Connect POS Ecosystem', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ binary: { checkMD5: true } });
    const uri = mongo.getUri('mesa_phase34');
    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'mesa-p34-'));
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('MONGODB_URI', uri);
    vi.stubEnv('COOKIE_SECURE', 'false');
    vi.stubEnv('EMAIL_MODE', 'mock');
    vi.stubEnv('OTP_MODE', 'mock');
    vi.stubEnv('CLIENT_ORIGIN', 'http://localhost:5173');
    vi.stubEnv('SESSION_SECRET', 'phase34-session-secret-000000000000000');
    vi.stubEnv('UPLOAD_DIR', uploadDirectory);
    vi.stubEnv('PUBLIC_APP_URL', 'http://localhost:5173');

    const { connectDatabase } = await import('./config/database.js');
    const { createApplication } = await import('./app.js');
    ({ MasterMenuItem } = await import('./models/MasterMenuItem.js'));
    ({ MenuItem } = await import('./models/MenuItem.js'));
    ({ CatalogReviewQueue } = await import('./models/MasterCatalog.js'));
    ({ PosWebhookOutbox } = await import('./models/LivingAndPos.js'));

    await connectDatabase();
    app = createApplication(new session.MemoryStore());
    await new Promise<void>((resolve) => app!.httpServer.listen(0, '127.0.0.1', () => resolve()));
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => {
      if (!app?.httpServer.listening) return resolve();
      app.httpServer.close(() => resolve());
    });
    await mongoose.disconnect();
    await mongo?.stop();
    if (uploadDirectory) await rm(uploadDirectory, { recursive: true, force: true });
    vi.unstubAllEnvs();
  }, 30_000);

  it('Phase 3: aggregates consented recipe patterns and queues for review at 3-restaurant consensus', async () => {
    const master = await MasterMenuItem.create({
      ean: 'DIN-901',
      name: 'Butter Chicken',
      defaultCategoryName: 'Mains',
      dietary: 'NON_VEG',
      suggestedPricePaise: 32000
    });

    const [r1, r2, r3] = await Promise.all([
      setupRestaurant('living-1'),
      setupRestaurant('living-2'),
      setupRestaurant('living-3')
    ]);

    for (const r of [r1, r2, r3]) {
      await r.owner.post(`/api/catalog-intel/menu/${r.menuItemId}/link`).send({ masterFoodId: String(master._id) }).expect(200);
    }

    const patternPayload = {
      ingredientNames: ['Chicken', 'Tomato', 'Butter', 'Kasuri Methi'],
      instructions: 'Simmer tomato makhani gravy with butter and finish with kasuri methi.'
    };

    // Same restaurant submitting twice stays count = 1
    const s1a = await r1.owner.post('/api/connect/living/suggest').send({ menuItemId: r1.menuItemId, ...patternPayload }).expect(200);
    const s1b = await r1.owner.post('/api/connect/living/suggest').send({ menuItemId: r1.menuItemId, ...patternPayload }).expect(200);
    expect(s1a.body.adoptionCount).toBe(1);
    expect(s1b.body.adoptionCount).toBe(1);
    expect(s1b.body.queuedForReview).toBe(false);

    const s2 = await r2.owner.post('/api/connect/living/suggest').send({ menuItemId: r2.menuItemId, ...patternPayload }).expect(200);
    expect(s2.body.adoptionCount).toBe(2);
    expect(s2.body.queuedForReview).toBe(false);

    // 3rd independent restaurant triggers CatalogReviewQueue candidate
    const s3 = await r3.owner.post('/api/connect/living/suggest').send({ menuItemId: r3.menuItemId, ...patternPayload }).expect(200);
    expect(s3.body.adoptionCount).toBe(3);
    expect(s3.body.queuedForReview).toBe(true);

    const queued = await CatalogReviewQueue.findOne({ targetId: master._id, 'payload.kind': 'LIVING_RECIPE_CONSENSUS' }).lean();
    expect(queued?.status).toBe('PENDING');
  });

  it('Phase 4: dispatches signed POS webhooks, enforces API key isolation, and syncs menu & order status', async () => {
    const r1 = await setupRestaurant('pos-1');
    const r2 = await setupRestaurant('pos-2');

    // Configure POS integration on r1
    const cfg = await r1.owner.patch('/api/connect/pos').send({
      provider: 'petpooja',
      enabled: true,
      webhookUrl: 'https://pos.example.local/webhook',
      webhookSecret: 'pos_wh_secret_123',
      rotateApiKey: true
    }).expect(200);
    const apiKey = String(cfg.body.newApiKey);
    expect(apiKey).toMatch(/^mesa_pos_/);

    // Secret is never echoed back on GET
    const readCfg = await r1.owner.get('/api/connect/pos').expect(200);
    expect(readCfg.body.integration.webhookSecretConfigured).toBe(true);
    expect(readCfg.body.integration).not.toHaveProperty('webhookSecret');

    // Map table & menu item to external Petpooja IDs
    await r1.owner.post('/api/connect/pos/mappings').send({
      provider: 'petpooja', entityType: 'TABLE', mesaId: r1.tableId, externalId: 'PP-TBL-01', externalName: 'Table 1'
    }).expect(201);
    await r1.owner.post('/api/connect/pos/mappings').send({
      provider: 'petpooja', entityType: 'MENU_ITEM', mesaId: r1.menuItemId, externalId: 'PP-ITEM-99', externalName: 'Butter Chicken'
    }).expect(201);

    // Stub fetch to capture signed outbound POS webhook
    const captured: { url: string; sig: string; body: string }[] = [];
    const origFetch = global.fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) === 'https://pos.example.local/webhook') {
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        captured.push({ url: String(input), sig: hdrs['X-Mesa-Signature'] || '', body: String(init?.body || '') });
        return Response.json({ ok: true });
      }
      return origFetch(input);
    }));

    let orderId = '';
    try {
      const ord = await r1.owner.post('/api/restaurant/orders').send({
        tableId: r1.tableId,
        items: [{ menuItemId: r1.menuItemId, quantity: 1 }]
      }).expect(201);
      orderId = String(ord.body.order.id);
      await new Promise((r) => setTimeout(r, 150));
    } finally {
      vi.unstubAllGlobals();
    }

    expect(captured.length).toBeGreaterThanOrEqual(1);
    const parsedOut = JSON.parse(captured[0]!.body) as { eventType: string; externalTableId: string };
    expect(parsedOut.eventType).toBe('order.created');
    expect(parsedOut.externalTableId).toBe('PP-TBL-01');

    // Verify HMAC signature on outbound webhook
    const [tPart, v1Part] = captured[0]!.sig.split(',');
    const ts = tPart!.slice(2);
    const expectedHmac = createHmac('sha256', 'pos_wh_secret_123').update(`${ts}.${captured[0]!.body}`).digest('hex');
    expect(v1Part!.slice(3)).toBe(expectedHmac);

    const outbox = await PosWebhookOutbox.findOne({ eventId: `order.created:${orderId}` }).lean();
    expect(outbox?.status).toBe('DELIVERED');

    // Inbound Partner API security: missing/bad key rejected
    await agent().get('/api/connect/partner/orders').expect(401);
    await agent().get('/api/connect/partner/orders').set('X-Mesa-Api-Key', 'mesa_pos_invalid').expect(401);

    // Valid key pulls mapped order
    const pulled = await agent().get('/api/connect/partner/orders').set('X-Mesa-Api-Key', apiKey).expect(200);
    expect(pulled.body.orders[0].items[0].externalItemId).toBe('PP-ITEM-99');

    // Inbound menu-sync updates price & availability by externalId
    await agent().post('/api/connect/partner/menu-sync')
      .set('X-Mesa-Api-Key', apiKey)
      .send({ updates: [{ externalId: 'PP-ITEM-99', pricePaise: 35000, available: false }] })
      .expect(200);
    expect((await MenuItem.findById(r1.menuItemId).lean())).toMatchObject({ pricePaise: 35000, available: false });

    // Inbound order-status updates kitchen state & blocks cross-restaurant order
    await agent().post('/api/connect/partner/order-status')
      .set('X-Mesa-Api-Key', apiKey)
      .send({ mesaOrderId: orderId, status: 'PREPARING' })
      .expect(200);
    const r2Order = await r2.owner.post('/api/restaurant/orders').send({
      tableId: r2.tableId, items: [{ menuItemId: r2.menuItemId, quantity: 1 }]
    }).expect(201);
    await agent().post('/api/connect/partner/order-status')
      .set('X-Mesa-Api-Key', apiKey)
      .send({ mesaOrderId: String(r2Order.body.order.id), status: 'PREPARING' })
      .expect(404);
  });
});
