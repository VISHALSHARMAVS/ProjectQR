import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import session from 'express-session';
import supertest from 'supertest';
import { createApplication, type ProjectQrApplication } from './app.js';

let mongod: MongoMemoryServer | undefined;
let app: ProjectQrApplication | undefined;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  app = createApplication(new session.MemoryStore());
});

beforeEach(async () => {
  await mongoose.connection.db?.dropDatabase();
});

afterAll(async () => {
  if (app) {
    await new Promise<void>((resolve) => app!.io.close(() => resolve()));
  }
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

describe('Category Optimization, Duplicate Merge & Empty Cleanup', () => {
  it('learns category demand, detects duplicates, auto-optimizes order, merges, and cleans empty categories', async () => {
    const owner = supertest.agent(app!.httpServer);
    const reg = await owner.post('/api/auth/register').send({
      restaurantName: 'Category Test Cafe',
      ownerName: 'Vishal',
      email: 'cat@test.cafe',
      password: 'StrongPassword123'
    });
    expect(reg.status).toBe(201);

    const catEmpty = await owner.post('/api/categories').send({ name: 'Lunch', displayOrder: 0 });
    const catB1 = await owner.post('/api/categories').send({ name: 'Breakfast', displayOrder: 1 });
    const catB2 = await owner.post('/api/categories').send({ name: 'Breakfast / Nashta', displayOrder: 2 });
    expect(catEmpty.status).toBe(201);
    expect(catB1.status).toBe(201);
    expect(catB2.status).toBe(201);

    const idEmpty = catEmpty.body.category._id;
    const idB1 = catB1.body.category._id;
    const idB2 = catB2.body.category._id;

    const dish1 = await owner.post('/api/menu').send({ categoryId: idB1, name: 'Upma', pricePaise: 9900 });
    const dish2 = await owner.post('/api/menu').send({ categoryId: idB2, name: 'Poha', pricePaise: 8900 });
    const dish3 = await owner.post('/api/menu').send({ categoryId: idB2, name: 'Masala Dosa', pricePaise: 13900 });
    expect(dish1.status).toBe(201);
    expect(dish2.status).toBe(201);
    expect(dish3.status).toBe(201);

    const tableRes = await owner.post('/api/tables').send({ label: 'Table 1' });
    const orderRes = await owner.post('/api/restaurant/orders').send({
      tableId: tableRes.body.table.id,
      items: [{ menuItemId: dish3.body.item._id, quantity: 3 }]
    });
    expect(orderRes.status).toBe(201);

    // 1. Insights & Duplicate Detection
    const listBefore = await owner.get('/api/categories');
    expect(listBefore.status).toBe(200);
    expect(listBefore.body.insights.byCategoryId[idB2].orderCount).toBe(3);
    expect(listBefore.body.insights.byCategoryId[idB2].revenuePaise).toBe(41700);
    expect(listBefore.body.duplicateSuggestions).toHaveLength(1);
    expect(listBefore.body.duplicateSuggestions[0].sourceId).toBe(idB1);
    expect(listBefore.body.duplicateSuggestions[0].targetId).toBe(idB2);

    // 2. Auto-Optimize Order -> Breakfast / Nashta (#0), Breakfast (#1), Lunch (#2)
    const optRes = await owner.post('/api/categories/auto-optimize');
    expect(optRes.status).toBe(200);
    expect(optRes.body.optimizedCount).toBe(3);

    const listAfterOpt = await owner.get('/api/categories');
    expect(listAfterOpt.body.categories.map((c: { _id: string }) => c._id)).toEqual([idB2, idB1, idEmpty]);

    // 3. Merge Breakfast -> Breakfast / Nashta
    const mergeRes = await owner.post(`/api/categories/${idB1}/merge`).send({ targetId: idB2 });
    expect(mergeRes.status).toBe(200);
    expect(mergeRes.body.movedItemsCount).toBe(1);

    // 4. Cleanup Empty -> deletes Lunch
    const cleanRes = await owner.post('/api/categories/cleanup-empty');
    expect(cleanRes.status).toBe(200);
    expect(cleanRes.body.deletedCount).toBe(1);

    const finalList = await owner.get('/api/categories');
    expect(finalList.body.categories).toHaveLength(1);
    expect(finalList.body.categories[0]._id).toBe(idB2);
    expect(finalList.body.insights.byCategoryId[idB2].dishCount).toBe(3);
  }, 15_000);
});
