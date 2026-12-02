import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import session from 'express-session';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

type App = import('./app.js').ProjectQrApplication;

let mongo: MongoMemoryServer | undefined;
let app: App | undefined;
let uploadDirectory: string | undefined;

describe('EAN & Master Menu Catalog Integration', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    process.env.NODE_ENV = 'test';
    process.env.MONGODB_URI = mongo.getUri('projectqr-master-catalog-test');
    process.env.CLIENT_ORIGIN = 'http://localhost:5173';
    process.env.PUBLIC_APP_URL = 'http://localhost:5173';
    process.env.SESSION_SECRET = 'master-catalog-test-session-secret-32';
    process.env.OTP_SECRET = 'master-catalog-test-otp-secret-key-32';
    process.env.OTP_MODE = 'mock';

    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), 'projectqr-master-test-'));
    process.env.UPLOAD_DIR = uploadDirectory;

    const [{ connectDatabase }, { createApplication }] = await Promise.all([
      import('./config/database.js'),
      import('./app.js')
    ]);
    await connectDatabase();
    app = createApplication(new session.MemoryStore());
  }, 120_000);

  afterAll(async () => {
    await mongoose.disconnect().catch(() => {});
    if (mongo) await mongo.stop();
    if (uploadDirectory) await rm(uploadDirectory, { recursive: true, force: true }).catch(() => {});
  });

  it('seeds Master Catalog idempotently, supports EAN lookup, copy-on-import, and tenant isolation', async () => {
    const { seedMasterCatalog } = await import('./seedMasterCatalog.js');
    const { MasterMenuItem } = await import('./models/MasterMenuItem.js');
    const { MenuItem } = await import('./models/MenuItem.js');
    const { Restaurant } = await import('./models/Restaurant.js');
    const { User } = await import('./models/User.js');
    const { hashPassword } = await import('./services/password.js');

    // 1. Idempotent seeding
    const firstSeed = await seedMasterCatalog();
    expect(firstSeed.total).toBeGreaterThanOrEqual(25);
    expect(firstSeed.upserted).toBe(firstSeed.total);

    const secondSeed = await seedMasterCatalog();
    expect(secondSeed.upserted).toBe(0);

    // 2. Unauthenticated access rejected
    const anon = supertest.agent(app!.app);
    await anon.get('/api/master-menu').expect(401);

    // 3. Create two independent restaurants + owners
    const [restA, restB] = await Restaurant.create([
      { name: 'Hotel Ashwin', slug: 'hotel-ashwin-ean-test', active: true },
      { name: 'Cafe Breeze', slug: 'cafe-breeze-ean-test', active: true }
    ]);
    const passwordHash = await hashPassword('Pass@12345');
    await User.create([
      { restaurantId: restA!._id, name: 'Owner A', email: 'ownera@ean.test', passwordHash, role: 'owner', active: true },
      { restaurantId: restB!._id, name: 'Owner B', email: 'ownerb@ean.test', passwordHash, role: 'owner', active: true }
    ]);

    const agentA = supertest.agent(app!.app);
    await agentA.post('/api/auth/login').send({ email: 'ownera@ean.test', password: 'Pass@12345' }).expect(200);

    const agentB = supertest.agent(app!.app);
    await agentB.post('/api/auth/login').send({ email: 'ownerb@ean.test', password: 'Pass@12345' }).expect(200);

    // 4. Filter master catalog & EAN lookup
    const listRes = await agentA.get('/api/master-menu?cuisineTag=packaged').expect(200);
    expect(listRes.body.items.length).toBeGreaterThanOrEqual(4);
    expect(listRes.body.items.every((i: { alreadyInMenu: boolean }) => i.alreadyInMenu === false)).toBe(true);

    const eanRes = await agentA.get('/api/master-menu/ean/8901764012273').expect(200);
    expect(eanRes.body.source).toBe('master');
    expect(eanRes.body.masterItem.name).toContain('Coca-Cola');

    // 5. Copy-on-import with custom price override and auto-category creation
    const dishOneMaster = await MasterMenuItem.findOne({ ean: '1' }).lean();
    const cokeMaster = await MasterMenuItem.findOne({ ean: '8901764012273' }).lean();
    expect(dishOneMaster).toBeTruthy();
    expect(cokeMaster).toBeTruthy();

    const importRes = await agentA.post('/api/master-menu/import').send({
      items: [
        { masterItemId: String(dishOneMaster!._id), pricePaise: 29500, description: 'Custom Ashwin Misal Pav', servingLabel: '250g' },
        { masterItemId: String(cokeMaster!._id) }
      ]
    }).expect(201);

    expect(importRes.body.importedCount).toBe(2);
    expect(importRes.body.createdCategoriesCount).toBe(2);

    // 6. Re-importing same items is safely skipped
    const dupImport = await agentA.post('/api/master-menu/import').send({
      items: [{ masterItemId: String(dishOneMaster!._id) }]
    }).expect(201);
    expect(dupImport.body.importedCount).toBe(0);
    expect(dupImport.body.skippedCount).toBe(1);

    // 7. Dish Identification Number lookup now resolves from Restaurant A's own menu
    const eanAfter = await agentA.get('/api/master-menu/ean/8901764012273').expect(200);
    expect(eanAfter.body.source).toBe('restaurant');
    expect(eanAfter.body.menuItem.ean).toBe('8901764012273');

    // 8. Editing Restaurant A's cloned item does not affect Master Catalog or Restaurant B, and Dish ID cannot be changed
    const clonedDishOne = await MenuItem.findOne({ restaurantId: restA!._id, ean: '1' }).lean();
    expect(clonedDishOne?.pricePaise).toBe(29500);
    expect(clonedDishOne?.description).toBe('Custom Ashwin Misal Pav');
    expect(clonedDishOne?.servingLabel).toBe('250g');
    expect(clonedDishOne?.nutrition?.caloriesKcal).toBe(165);
    await agentA.patch(`/api/menu/${clonedDishOne!._id}`).send({ ean: '9999' }).expect(409);
    await agentA.patch(`/api/menu/${clonedDishOne!._id}`).send({ ean: '1', pricePaise: 35000 }).expect(200);

    const masterAfterEdit = await MasterMenuItem.findOne({ ean: '1' }).lean();
    expect(masterAfterEdit?.suggestedPricePaise).toBe(dishOneMaster!.suggestedPricePaise);
    // Self-improving algorithm: import (+10 score, 29500) + price edit (35000) calibrated avgAdoptedPricePaise
    expect(masterAfterEdit?.importCount).toBe(1);
    expect(masterAfterEdit?.popularityScore).toBeGreaterThanOrEqual(10);
    expect(masterAfterEdit?.priceSampleCount).toBe(2);
    expect(masterAfterEdit?.avgAdoptedPricePaise).toBe(32250);

    // 9. Ordering a master-linked dish increments orderCount and popularityScore
    const { recordMasterOrders } = await import('./utils/masterCatalogLearner.js');
    await recordMasterOrders([{ masterItemId: dishOneMaster!._id, quantity: 3 }]);
    const masterAfterOrder = await MasterMenuItem.findOne({ ean: '1' }).lean();
    expect(masterAfterOrder?.orderCount).toBe(3);
    expect(masterAfterOrder?.popularityScore).toBe(16);

    const restBEan = await agentB.get('/api/master-menu/ean/1').expect(200);
    expect(restBEan.body.source).toBe('master');
  }, 30_000);
});
