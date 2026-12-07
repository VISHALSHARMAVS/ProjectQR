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

let MenuItem: typeof import('./models/MenuItem.js').MenuItem;
let MasterMenuItem: typeof import('./models/MasterMenuItem.js').MasterMenuItem;
let seedMasterCatalog: typeof import('./seedMasterCatalog.js').seedMasterCatalog;

function agent() {
  return supertest.agent(app!.httpServer);
}

async function setupRestaurant(seed: string) {
  const owner = agent();
  await owner.post('/api/auth/register').send({
    restaurantName: `Phase2 ${seed}`,
    ownerName: 'Owner',
    email: `phase2-${seed}-${Date.now()}@example.com`,
    password: 'Password12345!'
  }).expect(201);
  const cat = await owner.post('/api/categories').send({ name: 'Mains', displayOrder: 0 }).expect(201);
  const dish = await owner.post('/api/menu').send({
    categoryId: cat.body.category._id,
    name: 'Paneer Tikka',
    pricePaise: 25000
  }).expect(201);
  const table = await owner.post('/api/tables').send({ label: 'T1', capacity: 4 }).expect(201);
  return { owner, menuItemId: String(dish.body.item._id), tableId: String(table.body.table.id) };
}

describe('Phase 2: Recipes, Ingredient Stock Ledger, Auto-Nutrition & Food Costing', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ binary: { checkMD5: true } });
    const uri = mongo.getUri('mesa_phase2');
    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'mesa-phase2-'));
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('MONGODB_URI', uri);
    vi.stubEnv('COOKIE_SECURE', 'false');
    vi.stubEnv('EMAIL_MODE', 'mock');
    vi.stubEnv('OTP_MODE', 'mock');
    vi.stubEnv('CLIENT_ORIGIN', 'http://localhost:5173');
    vi.stubEnv('SESSION_SECRET', 'phase2-session-secret-0000000000000000');
    vi.stubEnv('UPLOAD_DIR', uploadDirectory);
    vi.stubEnv('PUBLIC_APP_URL', 'http://localhost:5173');

    const { connectDatabase } = await import('./config/database.js');
    const { createApplication } = await import('./app.js');
    ({ MenuItem } = await import('./models/MenuItem.js'));
    ({ MasterMenuItem } = await import('./models/MasterMenuItem.js'));
    ({ seedMasterCatalog } = await import('./seedMasterCatalog.js'));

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

  it('computes wastage-adjusted food cost, margin, nutrition, deducts stock on order, and isolates tenants', async () => {
    const r1 = await setupRestaurant('costing');
    const r2 = await setupRestaurant('other-tenant');

    // Add raw ingredients: Paneer (40 paise/g, 265 kcal/100g) & Oil (20 paise/ml, 884 kcal/100ml)
    const paneer = await r1.owner.post('/api/recipes/ingredients').send({
      name: 'Paneer',
      baseUnit: 'g',
      currentStockQty: 1000,
      lowStockThresholdQty: 750,
      costPerBaseUnitPaise: 40,
      nutritionPer100: { caloriesKcal: 265, proteinG: 18, carbsG: 1.2, fatG: 20.8, fiberG: 0 }
    }).expect(201);

    const oil = await r1.owner.post('/api/recipes/ingredients').send({
      name: 'Sunflower Oil',
      baseUnit: 'ml',
      currentStockQty: 500,
      lowStockThresholdQty: 100,
      costPerBaseUnitPaise: 20,
      nutritionPer100: { caloriesKcal: 884, proteinG: 0, carbsG: 0, fatG: 100, fiberG: 0 }
    }).expect(201);

    const paneerId = String(paneer.body.ingredient._id);
    const oilId = String(oil.body.ingredient._id);

    // Cross-tenant access blocked
    await r2.owner.put(`/api/recipes/menu/${r1.menuItemId}`).send({
      yieldServings: 1,
      ingredients: [{ restaurantIngredientId: paneerId, quantity: 200, unit: 'g', wastagePercent: 0 }]
    }).expect(404);

    // Save recipe: 200g Paneer (10% wastage -> 220g * 40 = 8800p) + 20ml Oil (0% -> 20 * 20 = 400p) => 9200p (₹92.00)
    const recipeRes = await r1.owner.put(`/api/recipes/menu/${r1.menuItemId}`).send({
      yieldServings: 1,
      instructions: 'Marinate paneer in curd & spices, grill on tandoor.',
      syncNutritionToMenu: true,
      ingredients: [
        { restaurantIngredientId: paneerId, quantity: 200, unit: 'g', wastagePercent: 10 },
        { restaurantIngredientId: oilId, quantity: 20, unit: 'ml', wastagePercent: 0 }
      ]
    }).expect(200);

    expect(recipeRes.body.costing).toEqual({
      sellingPricePaise: 25000,
      computedCostPaise: 9200,
      grossMarginPaise: 15800,
      foodCostPercent: 36.8
    });
    expect(recipeRes.body.recipe.computedNutritionPerServing.caloriesKcal).toBe(Math.round(265 * 2 + 884 * 0.2));

    // Synced nutrition onto MenuItem
    const menuDoc = await MenuItem.findById(r1.menuItemId).lean();
    expect(menuDoc?.nutrition?.caloriesKcal).toBe(707);

    // Place an order for 2 plates -> auto-deducts 2 * 220g = 440g Paneer (1000 -> 560g, triggering low stock <= 750g!)
    await r1.owner.post('/api/restaurant/orders').send({
      tableId: r1.tableId,
      items: [{ menuItemId: r1.menuItemId, quantity: 2 }]
    }).expect(201);

    // Wait briefly for fire-and-forget recipe stock deduction
    await new Promise((r) => setTimeout(r, 200));

    const summary = await r1.owner.get('/api/recipes/costing-summary').expect(200);
    expect(summary.body.lowStockIngredients.map((i: { name: string }) => i.name)).toContain('Paneer');

    const ledger = await r1.owner.get('/api/recipes/ledger').expect(200);
    expect(ledger.body.entries.some((e: { type: string; deltaBaseQty: number }) =>
      e.type === 'ORDER_CONSUMPTION' && e.deltaBaseQty === -440
    )).toBe(true);
  });

  it('adopts a Master Menu starter recipe in 1 click and auto-creates missing kitchen ingredients', async () => {
    await seedMasterCatalog();
    const pbm = await MasterMenuItem.findOne({ ean: '27' }).lean();
    expect(pbm?.defaultRecipe?.ingredients?.length).toBeGreaterThan(0);

    const r1 = await setupRestaurant('starter-adopt');
    const imported = await r1.owner.post('/api/master-menu/import').send({
      items: [{ masterItemId: String(pbm!._id), pricePaise: 28000 }]
    }).expect(201);
    expect(imported.body.importedCount).toBe(1);

    const menuRes = await r1.owner.get('/api/menu').expect(200);
    const pbmMenu = (menuRes.body.items as { _id: string; name: string }[]).find((i) => i.name === 'Paneer Butter Masala')!;

    const readBefore = await r1.owner.get(`/api/recipes/menu/${pbmMenu._id}`).expect(200);
    expect(readBefore.body.masterStarterRecipe?.ingredients?.length).toBeGreaterThan(0);

    const adopted = await r1.owner.post(`/api/recipes/menu/${pbmMenu._id}/adopt-starter`).send({}).expect(200);
    expect(adopted.body.createdIngredientsCount).toBeGreaterThanOrEqual(5);
    expect(adopted.body.recipe.nutritionSource).toBe('STANDARD_ESTIMATE');
    expect(adopted.body.costing.computedCostPaise).toBeGreaterThan(0);
  });
});
