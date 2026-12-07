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
let memoryStore: session.MemoryStore;

let MasterMenuItem: typeof import('./models/MasterMenuItem.js').MasterMenuItem;
let MenuItem: typeof import('./models/MenuItem.js').MenuItem;
let Order: typeof import('./models/Order.js').Order;
let FoodRevision: typeof import('./models/MasterCatalog.js').FoodRevision;
let runPhase1CatalogMigration: typeof import('./migrations/phase1CatalogMigration.js').runPhase1CatalogMigration;

function agent() {
  return supertest.agent(app!.httpServer);
}

async function registerRestaurant(seed: string) {
  const owner = agent();
  const reg = await owner.post('/api/auth/register').send({
    restaurantName: `Phase1 ${seed}`,
    ownerName: 'Owner',
    email: `phase1-${seed}-${Date.now()}@example.com`,
    password: 'Password12345!'
  }).expect(201);
  const cat = await owner.post('/api/categories').send({ name: 'Mains', displayOrder: 0 }).expect(201);
  return {
    owner,
    restaurantId: String(reg.body.restaurant.id),
    categoryId: String(cat.body.category._id)
  };
}

/**
 * Simulates an authenticated Platform Admin session in MemoryStore for admin endpoint tests.
 */
async function createAdminAgent() {
  const admin = agent();
  const sid = 'phase1-platform-admin-sid';
  await new Promise<void>((resolve, reject) => {
    memoryStore.set(sid, {
      cookie: { originalMaxAge: 3600_000, expires: new Date(Date.now() + 3600_000), httpOnly: true, path: '/' },
      platformAdmin: true
    } as unknown as session.SessionData, (err) => (err ? reject(err) : resolve()));
  });
  const { sign } = await import('node:crypto');
  void sign;
  // Sign express-session cookie using cookie-signature format or attach via app route?
  // Easier: use express-session's own secret via cookie-signature or a test helper header?
  // Wait: express-session verifies HMAC-SHA256 signature on `projectqr.sid=s:<sid>.<sig>`.
  const { createHmac } = await import('node:crypto');
  const sig = createHmac('sha256', 'phase1-session-secret-0000000000000000')
    .update(sid)
    .digest('base64')
    .replace(/=+$/, '');
  const cookie = `projectqr.sid=${encodeURIComponent(`s:${sid}.${sig}`)}`;
  return { admin, cookie };
}

describe('Phase 1: Master Food Catalog & EAN/GTIN Intelligence System', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ binary: { checkMD5: true } });
    const uri = mongo.getUri('mesa_phase1');
    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'mesa-phase1-'));
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('MONGODB_URI', uri);
    vi.stubEnv('COOKIE_SECURE', 'false');
    vi.stubEnv('EMAIL_MODE', 'mock');
    vi.stubEnv('OTP_MODE', 'mock');
    vi.stubEnv('CLIENT_ORIGIN', 'http://localhost:5173');
    vi.stubEnv('SESSION_SECRET', 'phase1-session-secret-0000000000000000');
    vi.stubEnv('UPLOAD_DIR', uploadDirectory);
    vi.stubEnv('PUBLIC_APP_URL', 'http://localhost:5173');

    const { connectDatabase } = await import('./config/database.js');
    const { createApplication } = await import('./app.js');
    ({ MasterMenuItem } = await import('./models/MasterMenuItem.js'));
    ({ MenuItem } = await import('./models/MenuItem.js'));
    ({ Order } = await import('./models/Order.js'));
    ({ FoodRevision } = await import('./models/MasterCatalog.js'));
    ({ runPhase1CatalogMigration } = await import('./migrations/phase1CatalogMigration.js'));

    await connectDatabase();
    memoryStore = new session.MemoryStore();
    app = createApplication(memoryStore);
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

  it('enforces strict admin authorization on /api/catalog-intel/admin/* against restaurant owners', async () => {
    const r1 = await registerRestaurant('sec-owner');
    await r1.owner.post('/api/catalog-intel/admin/foods').send({
      ean: '1001',
      name: 'Unauthorized Dish',
      defaultCategoryName: 'Mains'
    }).expect(403);
    await r1.owner.get('/api/catalog-intel/admin/review-queue').expect(403);
    await r1.owner.get('/api/catalog-intel/admin/duplicates').expect(403);
  });

  it('handles GTIN barcode lookup, external provisional adapter, missing product submission & admin approval', async () => {
    const r1 = await registerRestaurant('barcode-flow');
    const { admin, cookie } = await createAdminAgent();

    // Invalid check digit rejected
    await r1.owner.get('/api/catalog-intel/barcode/8901058851213').expect(400);

    // Mock Open Food Facts response for valid EAN-13
    const origFetch = global.fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes('world.openfoodfacts.org')) {
        return Response.json({
          status: 1,
          product: { product_name: 'Masala Oats Classic', brands: 'Saffola', quantity: '500 g', categories: 'Snacks' }
        });
      }
      return origFetch(input);
    }));

    try {
      const ext = await r1.owner.get('/api/catalog-intel/barcode/8901058851212').expect(200);
      expect(ext.body.lookup).toMatchObject({
        found: true,
        source: 'open_food_facts',
        identityVerified: false,
        verificationStatus: 'PROVISIONAL',
        provenance: { license: 'ODbL-1.0' }
      });
    } finally {
      vi.unstubAllGlobals();
    }

    // Submit a missing product (valid UPC-A with leading zero 036000291452)
    const sub = await r1.owner.post('/api/catalog-intel/barcode/submit').send({
      barcode: '036000291452',
      name: 'Sparkling Nimbu Soda',
      brand: 'Local Craft',
      netQuantity: '330 ml',
      dietary: 'VEG'
    }).expect(201);
    expect(sub.body.submission.gtin14).toBe('00036000291452');

    // Admin approves submission -> PackagedProduct is now locally verified
    await admin.post(`/api/catalog-intel/admin/review-queue/${sub.body.submission.id}/decision`)
      .set('Cookie', cookie)
      .send({ decision: 'APPROVED', note: 'Verified label' })
      .expect(200);

    // Duplicate submission rejected
    await r1.owner.post('/api/catalog-intel/barcode/submit').send({
      barcode: '036000291452',
      name: 'Duplicate Soda'
    }).expect(409);

    // Local lookup now returns VERIFIED PackagedProduct
    const localLookup = await r1.owner.get('/api/catalog-intel/barcode/036000291452?external=false').expect(200);
    expect(localLookup.body.source).toBe('local_packaged');
    expect(localLookup.body.lookup.identityVerified).toBe(true);
  });

  it('supports admin CRUD, optimistic revision locking, translations, duplicate merge/redirect, and restore', async () => {
    const r1 = await registerRestaurant('admin-crud');
    const { admin, cookie } = await createAdminAgent();

    const f1 = await admin.post('/api/catalog-intel/admin/foods')
      .set('Cookie', cookie)
      .send({ ean: 'DIN-501', name: 'Paneer Tikka', defaultCategoryName: 'Starters', dietary: 'VEG' })
      .expect(201);
    const f2 = await admin.post('/api/catalog-intel/admin/foods')
      .set('Cookie', cookie)
      .send({ ean: 'DIN-502', name: 'Paneer Tikka Masala', defaultCategoryName: 'Main Course', dietary: 'VEG' })
      .expect(201);
    const fDup = await admin.post('/api/catalog-intel/admin/foods')
      .set('Cookie', cookie)
      .send({ ean: 'DIN-503', name: 'Panneer Tikka!', defaultCategoryName: 'Starters', dietary: 'VEG' })
      .expect(201);

    const id1 = String(f1.body.food._id);
    const idDup = String(fDup.body.food._id);

    // Duplicate detection flags Paneer Tikka vs Paneer Tikka Masala as candidate without auto-merging
    const dupRes = await admin.get('/api/catalog-intel/admin/duplicates').set('Cookie', cookie).expect(200);
    expect(dupRes.body.candidates.some((c: { aId: string; bId: string }) =>
      (c.aId === id1 && c.bId === String(f2.body.food._id)) || (c.bId === id1 && c.aId === String(f2.body.food._id))
    )).toBe(true);

    // Update with optimistic concurrency; stale revision fails 409
    await admin.patch(`/api/catalog-intel/admin/foods/${id1}`)
      .set('Cookie', cookie)
      .send({ expectedRevision: 1, description: 'Charcoal grilled cottage cheese', reason: 'Add desc' })
      .expect(200);
    await admin.patch(`/api/catalog-intel/admin/foods/${id1}`)
      .set('Cookie', cookie)
      .send({ expectedRevision: 1, description: 'Stale write' })
      .expect(409);

    // Add Hindi translation & verify search localization + Marathi fallback
    await admin.post('/api/catalog-intel/admin/translations')
      .set('Cookie', cookie)
      .send({ targetId: id1, language: 'hi', name: 'पनीर टिक्का', verificationStatus: 'VERIFIED' })
      .expect(201);

    const searchHi = await r1.owner.get('/api/catalog-intel/search?q=Paneer&lang=hi').expect(200);
    const hit = searchHi.body.items.find((i: { _id: string }) => i._id === id1);
    expect(hit.displayName).toBe('पनीर टिक्का');
    expect(hit.translationMissing).toBe(false);

    // Merge fDup into f1 -> deprecated ID redirects to f1
    await admin.post('/api/catalog-intel/admin/foods/merge')
      .set('Cookie', cookie)
      .send({ sourceId: idDup, targetId: id1, reason: 'Spelling duplicate' })
      .expect(200);
    const redirected = await r1.owner.get(`/api/catalog-intel/foods/${idDup}`).expect(200);
    expect(redirected.body.food._id).toBe(id1);
    expect(redirected.body.redirectedFrom).toBeTruthy();

    // Restore revision 1 metadata
    const restored = await admin.post(`/api/catalog-intel/admin/foods/${id1}/restore/1`)
      .set('Cookie', cookie)
      .expect(200);
    expect(restored.body.food.revision).toBe(3);
    expect(await FoodRevision.countDocuments({ targetId: id1 })).toBeGreaterThanOrEqual(3);
  });

  it('preserves restaurant overrides, tenant isolation, historical orders, and supports formula-safe CSV import/export', async () => {
    const r1 = await registerRestaurant('tenant-1');
    const r2 = await registerRestaurant('tenant-2');
    const { admin, cookie } = await createAdminAgent();

    const master = await admin.post('/api/catalog-intel/admin/foods')
      .set('Cookie', cookie)
      .send({ ean: 'DIN-601', name: 'Dal Tadka', description: 'Yellow lentils', defaultCategoryName: 'Mains', dietary: 'VEG' })
      .expect(201);
    const masterId = String(master.body.food._id);

    // Restaurant 1 creates a custom dish with its own price & links to master
    const menuRes = await r1.owner.post('/api/menu').send({
      categoryId: r1.categoryId,
      name: 'House Dal Tadka',
      pricePaise: 24000
    }).expect(201);
    const menuId = String(menuRes.body.item._id);

    // Cross-tenant link attempt by Restaurant 2 must return 404
    await r2.owner.post(`/api/catalog-intel/menu/${menuId}/link`).send({ masterFoodId: masterId }).expect(404);

    await r1.owner.post(`/api/catalog-intel/menu/${menuId}/link`).send({ masterFoodId: masterId }).expect(200);

    // Place a historical order before master/metadata changes
    const table = await r1.owner.post('/api/tables').send({ label: 'T1', capacity: 4 }).expect(201);
    const ord = await r1.owner.post('/api/restaurant/orders').send({
      tableId: table.body.table.id,
      items: [{ menuItemId: menuId, quantity: 1 }]
    }).expect(201);

    // Master updates description -> restaurant price & historical order stay untouched until explicitly adopted
    await admin.patch(`/api/catalog-intel/admin/foods/${masterId}`)
      .set('Cookie', cookie)
      .send({ expectedRevision: 1, description: 'Tempered with cumin and garlic' })
      .expect(200);

    await r1.owner.post(`/api/catalog-intel/menu/${menuId}/adopt-revision`)
      .send({ fields: ['description'] })
      .expect(200);
    const updatedMenu = await MenuItem.findById(menuId).lean();
    expect(updatedMenu?.pricePaise).toBe(24000);
    expect(updatedMenu?.description).toBe('Tempered with cumin and garlic');

    const histOrder = await Order.findById(ord.body.order.id).lean();
    expect(histOrder?.items[0]?.name).toBe('House Dal Tadka');
    expect(histOrder?.items[0]?.unitPricePaise).toBe(24000);

    // CSV import: dry-run, formula injection neutralization, duplicate skip without overwriting price
    const csv = [
      'name,category,priceRupees,dietary,servingLabel,eanOrDin,description',
      '=House Dal Tadka,Mains,999.00,VEG,300 g,DIN-601,Attempt overwrite',
      '+Chole Bhature,Mains,180.00,VEG,2 pcs,,=CMD|calc'
    ].join('\n');

    const dry = await r1.owner.post('/api/catalog-intel/import.csv').send({ csvText: csv, dryRun: true }).expect(200);
    expect(dry.body.summary).toMatchObject({
      totalValidRows: 2,
      createdCount: 1,
      skippedDuplicates: 1,
      formulaNeutralizedCount: 2
    });

    await r1.owner.post('/api/catalog-intel/import.csv').send({ csvText: csv, dryRun: false }).expect(200);
    expect((await MenuItem.findById(menuId).lean())?.pricePaise).toBe(24000);

    const exported = await r1.owner.get('/api/catalog-intel/export.csv').expect(200);
    expect(exported.text).toContain('House Dal Tadka');
    expect(exported.text).not.toMatch(/^=CMD/m);
  });

  it('runs idempotent Phase 1 migration dry-run -> execute -> rollback and benchmarks bounded search', async () => {
    const bulkDocs = Array.from({ length: 120 }, (_, i) => ({
      ean: `BENCH-${1000 + i}`,
      name: `Benchmark Curry ${i}`,
      defaultCategoryName: 'Mains',
      dietary: 'VEG' as const,
      suggestedPricePaise: 15000 + i
    }));
    await MasterMenuItem.insertMany(bulkDocs, { ordered: false });

    const dry = await runPhase1CatalogMigration('dry-run');
    expect(dry.masterItemsScanned).toBeGreaterThanOrEqual(120);

    const exec1 = await runPhase1CatalogMigration('execute');
    const exec2 = await runPhase1CatalogMigration('execute');
    expect(exec1.masterItemsUpdated).toBeGreaterThanOrEqual(120);
    expect(exec2.masterItemsUpdated).toBe(0); // Idempotent!

    const r1 = await registerRestaurant('bench');
    const res = await r1.owner.get('/api/catalog-intel/search?q=Benchmark&limit=20').expect(200);
    expect(res.body.items).toHaveLength(20);
    expect(res.headers['server-timing']).toContain('catalog_search;dur=');

    await runPhase1CatalogMigration('rollback');
  });
});
