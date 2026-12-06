import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import session from 'express-session';
import supertest from 'supertest';
import { createApplication, type ProjectQrApplication } from './app.js';
import { DiningTable } from './models/DiningTable.js';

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

describe('Hotel Room Service Rate, Charge to Room, Shift Cash Drawer & Void Audit', () => {
  it('applies roomServicePricePaise on ROOM tables, settles ROOM_CHARGE, tracks cash drawer float/payouts, and logs voided orders', async () => {
    const owner = supertest.agent(app!.httpServer);
    const reg = await owner.post('/api/auth/register').send({
      restaurantName: 'Tulsi Hotel',
      ownerName: 'Vishal',
      email: 'tulsi@hotel.test',
      password: 'StrongPassword123'
    });
    expect(reg.status).toBe(201);

    const catRes = await owner.post('/api/categories').send({ name: 'South Indian', displayOrder: 1 });
    expect(catRes.status).toBe(201);

    const itemRes = await owner.post('/api/menu').send({
      categoryId: catRes.body.category._id,
      name: 'Cheese Dosa',
      pricePaise: 15900,
      roomServicePricePaise: 17900
    });
    expect(itemRes.status).toBe(201);
    const itemId = itemRes.body.item._id;

    const dineTableRes = await owner.post('/api/tables').send({ label: 'Table 1', tableType: 'DINE_IN' });
    const roomTableRes = await owner.post('/api/tables').send({ label: 'Room 204', tableType: 'ROOM', roomNumber: '204' });
    expect(dineTableRes.status).toBe(201);
    expect(roomTableRes.status).toBe(201);

    const roomTable = await DiningTable.findById(roomTableRes.body.table.id);
    const guest = supertest.agent(app!.httpServer);
    const joinRes = await guest.post('/api/customer/quick-join').send({
      token: roomTable!.qrToken,
      name: 'Hotel Guest'
    });
    expect(joinRes.status).toBe(200);

    const guestMenuRes = await guest.get('/api/customer/menu').query({ token: roomTable!.qrToken });
    expect(guestMenuRes.status).toBe(200);
    expect(guestMenuRes.body.isRoomService).toBe(true);
    expect(guestMenuRes.body.items[0].pricePaise).toBe(17900);

    const roomOrderRes = await guest.post('/api/customer/orders').send({
      token: roomTable!.qrToken,
      idempotencyKey: 'room_order_key_12345',
      items: [{ menuItemId: itemId, quantity: 1 }]
    });
    expect(roomOrderRes.status).toBe(201);
    expect(roomOrderRes.body.order.totalPaise).toBe(17900);

    const settleRoom = await owner.patch(`/api/restaurant/orders/${roomOrderRes.body.order.id}/settle`).send({
      paymentMethod: 'ROOM_CHARGE',
      roomNumber: '204'
    });
    expect(settleRoom.status).toBe(200);
    expect(settleRoom.body.order.paymentMethod).toBe('ROOM_CHARGE');

    // Dine-in Cash order + Voided order
    const dineOrder = await owner.post('/api/restaurant/orders').send({
      tableId: dineTableRes.body.table.id,
      items: [{ menuItemId: itemId, quantity: 1 }]
    });
    expect(dineOrder.status).toBe(201);
    expect(dineOrder.body.order.totalPaise).toBe(15900);
    await owner.patch(`/api/restaurant/orders/${dineOrder.body.order.id}/settle`).send({ paymentMethod: 'CASH' });

    const voidOrder = await guest.post('/api/customer/orders').send({
      token: roomTable!.qrToken,
      idempotencyKey: 'void_order_key_12345',
      items: [{ menuItemId: itemId, quantity: 1 }]
    });
    expect(voidOrder.status).toBe(201);
    const rejectRes = await owner.patch(`/api/restaurant/orders/${voidOrder.body.order.id}/status`).send({
      status: 'REJECTED',
      rejectionReason: 'Guest changed mind'
    });
    expect(rejectRes.status).toBe(200);

    // Cash drawer float + payout
    const today = new Date().toISOString().slice(0, 10);
    const floatRes = await owner.post('/api/restaurant/day-close/cash-movements').send({
      date: today,
      type: 'OPENING_FLOAT',
      amountPaise: 100000,
      reason: 'Morning till float'
    });
    expect(floatRes.status).toBe(201);
    const payoutRes = await owner.post('/api/restaurant/day-close/cash-movements').send({
      date: today,
      type: 'PAY_OUT',
      amountPaise: 20000,
      reason: 'Ice cubes purchase'
    });
    expect(payoutRes.status).toBe(201);

    const dayCloseRes = await owner.get('/api/restaurant/day-close').query({ date: today });
    expect(dayCloseRes.status).toBe(200);
    const report = dayCloseRes.body.report;
    expect(report.tenders.roomChargePaise).toBe(17900);
    expect(report.tenders.cashPaise).toBe(15900);
    expect(report.cashDrawer.openingFloatPaise).toBe(100000);
    expect(report.cashDrawer.payOutPaise).toBe(20000);
    expect(report.cashDrawer.expectedDrawerCashPaise).toBe(95900);
    expect(report.voidedOrders).toHaveLength(1);
    expect(report.voidedOrders[0].rejectionReason).toBe('Guest changed mind');
    expect(report.voidedOrders[0].rejectedByName).toBe('Vishal');
  }, 30_000);
});
