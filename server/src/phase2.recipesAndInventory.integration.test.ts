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
let ensureStarterMasterCatalog: typeof import('./seedMasterCatalog.js').ensureStarterMasterCatalog;
let STARTER_MASTER_CATALOG: typeof import('./data/masterCatalogData.js').STARTER_MASTER_CATALOG;
let computeStarterRecipeNutrition: typeof import('./data/masterRecipeDefaults.js').computeStarterRecipeNutrition;
let MASTER_RECIPE_DEFAULTS: typeof import('./data/masterRecipeDefaults.js').MASTER_RECIPE_DEFAULTS;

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
    ({ seedMasterCatalog, ensureStarterMasterCatalog } = await import('./seedMasterCatalog.js'));
    ({ STARTER_MASTER_CATALOG } = await import('./data/masterCatalogData.js'));
    ({ computeStarterRecipeNutrition, MASTER_RECIPE_DEFAULTS } = await import('./data/masterRecipeDefaults.js'));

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
    const placed = await r1.owner.post('/api/restaurant/orders').send({
      tableId: r1.tableId,
      items: [{ menuItemId: r1.menuItemId, quantity: 2 }]
    }).expect(201);

    const { recoverOrderInventory } = await import('./services/orderInventory.js');
    const {Order}=await import('./models/Order.js');
    const order=await Order.findById(placed.body.order.id).lean();
    expect(order).not.toBeNull();
    await Promise.all([1, 2].map(() => recoverOrderInventory(order!.restaurantId, order!._id)));
    const ingredients = await r1.owner.get('/api/recipes/ingredients').expect(200);
    expect(ingredients.body.ingredients.find((i:{name:string})=>i.name==='Paneer').currentStockQty).toBe(560);
    const summary = await r1.owner.get('/api/recipes/costing-summary').expect(200);
    expect(summary.body.lowStockIngredients.map((i: { name: string }) => i.name)).toContain('Paneer');

    const ledger = await r1.owner.get('/api/recipes/ledger').expect(200);
    expect(ledger.body.entries.some((e: { type: string; deltaBaseQty: number }) =>
      e.type === 'ORDER_CONSUMPTION' && e.deltaBaseQty === -440
    )).toBe(true);
  });

  it('plans whole packs from net demand and keeps buying settings tenant scoped', async () => {
    const { owner } = await setupRestaurant('buying');
    const other = await setupRestaurant('buying-other');
    const { body: { ingredient } } = await owner.post('/api/recipes/ingredients')
      .send({ name: 'Eggs', baseUnit: 'pcs', currentStockQty: 4 }).expect(201);
    const path = '/api/recipes/ingredients/' + ingredient._id + '/threshold';
    const settings = { lowStockThresholdQty: 3, leadTimeDays: 2, safetyStockQty: 1, purchasePackQty: 6 };
    await other.owner.patch(path).send(settings).expect(404);
    await owner.patch(path).send({ ...settings, purchasePackQty: 2.5 }).expect(400);
    await owner.patch(path).send(settings).expect(200);
    await owner.patch(path).send({ lowStockThresholdQty: 4 }).expect(200);
    const { IngredientStockLedger } = await import('./models/RecipeAndInventory.js');
    const entry = { restaurantId: ingredient.restaurantId, restaurantIngredientId: ingredient._id, balanceAfterQty: 4 };
    await IngredientStockLedger.create([
      { ...entry, type: 'ORDER_CONSUMPTION', deltaBaseQty: -90 },
      { ...entry, type: 'ORDER_ROLLBACK', deltaBaseQty: 30 },
      { ...entry, type: 'WASTAGE', deltaBaseQty: -10 }
    ]);
    const overview = await owner.get('/api/recipes/inventory-intelligence').expect(200);
    expect(overview.body.ingredients.find((r: {id:string}) => r.id === ingredient._id))
      .toMatchObject({ ...settings, lowStockThresholdQty: 4, averageDailyUse: 2, reorderQty: 18, packCount: 3 });
  });

  it('reports shortages, serving capacity and reconciles physical stock with a reason', async () => {
    const a = await setupRestaurant('smart-inventory');
    const b = await setupRestaurant('smart-other');
    const item = await a.owner.post('/api/recipes/ingredients').send({name:'Smart Oil',baseUnit:'ml',currentStockQty:0,lowStockThresholdQty:0,costPerBaseUnitPaise:10}).expect(201);
    const id = item.body.ingredient._id;
    await a.owner.put('/api/recipes/menu/'+a.menuItemId).send({yieldServings:1,ingredients:[{restaurantIngredientId:id,quantity:20,unit:'ml',wastagePercent:0}]}).expect(200);
    const readAlerts = async (restaurant: typeof a) => {
      const response = await restaurant.owner.get('/api/restaurant/operational-alerts').expect(200);
      return response.body.alerts.filter((entry: { kind: string }) => entry.kind === 'inventory');
    };
    const alerts = await readAlerts(a);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ id: 'inventory:' + id, sequence: 2, path: '/dashboard/recipes' });
    expect(alerts[0].title).toContain('Smart Oil');
    expect(alerts[0].title).toContain('Paneer Tikka');
    expect(await readAlerts(a)).toEqual(alerts);
    expect(await readAlerts(b)).toHaveLength(0);
    const overview = await a.owner.get('/api/recipes/inventory-intelligence').expect(200);
    expect(overview.body.ingredients.find((x: {id:string})=>x.id===id)).toMatchObject({status:'OUT',currentStockQty:0});
    expect(overview.body.dishes.find((x: {menuItemId:string})=>x.menuItemId===a.menuItemId)).toMatchObject({possibleServings:0});
    await b.owner.post('/api/recipes/ingredients/'+id+'/reconcile').send({countedQty:500,expectedQty:0,note:'Physical count'}).expect(404);
    await a.owner.post('/api/recipes/ingredients/'+id+'/stock').send({type:'PURCHASE',quantity:1,unit:'kg'}).expect(400);
    await a.owner.post('/api/recipes/ingredients/'+id+'/reconcile').send({countedQty:500,expectedQty:0,note:'Physical count'}).expect(200);
    await a.owner.post('/api/recipes/ingredients/'+id+'/reconcile').send({countedQty:100,expectedQty:0,note:'Stale count'}).expect(409);
    expect(await readAlerts(a)).toHaveLength(0);
    const after = await a.owner.get('/api/recipes/inventory-intelligence').expect(200);
    expect(after.body.dishes.find((x: {menuItemId:string})=>x.menuItemId===a.menuItemId))
      .toMatchObject({ possibleServings: 25, inventoryMode: 'SMART_ADVISORY', available: true });
    await a.owner.patch('/api/menu/' + a.menuItemId).send({ dailyStock: 3 }).expect(200);
    await a.owner.patch('/api/restaurant/settings').send({ inventoryMode: 'AUTOMATIC_STRICT' }).expect(200);
    const dashboard = await a.owner.get('/api/recipes/inventory-intelligence').expect(200);
    const menu = await a.owner.get('/api/menu').expect(200);
    const expected = { possibleServings: 25, sellableQty: 3, inventoryMode: 'AUTOMATIC_STRICT', available: true };
    expect(dashboard.body.dishes[0]).toMatchObject(expected);
    expect(menu.body.items[0]).toMatchObject(expected);
    // A standalone server cannot commit an order and stock changes together.
    const blocked = await a.owner.post('/api/restaurant/orders').send({
      tableId: a.tableId, items: [{ menuItemId: a.menuItemId, quantity: 1 }]
    }).expect(503);
    expect(blocked.body.error.code).toBe('STOCK_TRANSACTIONS_REQUIRED');
    expect((await a.owner.get('/api/menu')).body.items[0].sellableQty).toBe(3);
    await a.owner.patch('/api/menu/' + a.menuItemId).send({ available: false }).expect(200);
    const stopped = await a.owner.get('/api/recipes/inventory-intelligence').expect(200);
    expect(stopped.body.dishes[0]).toMatchObject({ available: false, sellableQty: 0, reason: 'MANUAL_OFF' });
    const ledger=await a.owner.get('/api/recipes/ledger').expect(200);
    expect(ledger.body.entries).toEqual(expect.arrayContaining([expect.objectContaining({type:'ADJUSTMENT',deltaBaseQty:500,balanceAfterQty:500,note:'Physical count'})]));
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

  it('covers 100% of prepared starter dishes with recipes and backfills existing DB items safely', async () => {
    const preparedEans = STARTER_MASTER_CATALOG.filter((i) => !i.isPackagedGood).map((i) => i.ean);
    expect(preparedEans.length).toBe(47);

    // Simulate pre-existing DB master item missing defaultRecipe & nutrition
    await MasterMenuItem.updateOne(
      { ean: '3' },
      { $unset: { defaultRecipe: '' }, $set: { 'nutrition.caloriesKcal': null } }
    );

    const pbm = await MasterMenuItem.findOne({ ean: '27' }).lean();
    const sabudana = await MasterMenuItem.findOne({ ean: '3' }).lean();
    const r = await setupRestaurant('backfill-test');
    const cats = await r.owner.get('/api/categories').expect(200);
    const catId = cats.body.categories[0]._id;

    // Create one linked MenuItem with null nutrition (should be backfilled) and one with custom nutrition (must be preserved)
    const unseededItem = await MenuItem.create({
      restaurantId: r.owner ? (await MenuItem.findById(r.menuItemId).lean())!.restaurantId : undefined,
      categoryId: catId,
      name: 'Sabudana Khichdi',
      pricePaise: 11000,
      masterItemId: sabudana!._id,
      nutrition: { caloriesKcal: null }
    });
    const customItem = await MenuItem.create({
      restaurantId: unseededItem.restaurantId,
      categoryId: catId,
      name: 'Custom PBM',
      pricePaise: 32000,
      masterItemId: pbm!._id,
      nutrition: { caloriesKcal: 999, proteinG: 20, carbsG: 30, fatG: 40, fiberG: 5 }
    });

    await ensureStarterMasterCatalog();

    // Verify 100% of prepared dishes have defaultRecipe, valid recipe-computed nutrition, and DB nutrition
    const allPrepared = await MasterMenuItem.find({ ean: { $in: preparedEans } }).lean();
    expect(allPrepared.length).toBe(preparedEans.length);
    for (const item of allPrepared) {
      expect(item.defaultRecipe?.ingredients?.length ?? 0).toBeGreaterThan(0);
      const template = MASTER_RECIPE_DEFAULTS[item.ean];
      expect(template).toBeDefined();
      const recipeNut = computeStarterRecipeNutrition(template!);
      expect(recipeNut.caloriesKcal).toBeGreaterThan(0);
      expect(item.nutrition?.caloriesKcal).toBeGreaterThan(0);
    }

    // Verify linked MenuItem backfill & custom preservation
    const refreshedUnseeded = await MenuItem.findById(unseededItem._id).lean();
    expect(refreshedUnseeded?.nutrition?.caloriesKcal).toBeGreaterThan(0);
    expect(refreshedUnseeded?.pricePaise).toBe(11000);

    const refreshedCustom = await MenuItem.findById(customItem._id).lean();
    expect(refreshedCustom?.nutrition?.caloriesKcal).toBe(999);
    expect(refreshedCustom?.pricePaise).toBe(32000);
  });
});
