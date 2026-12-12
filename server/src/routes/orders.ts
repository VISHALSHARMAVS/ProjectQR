import { randomInt } from 'node:crypto';
import { Router } from 'express';
import type { Server } from 'socket.io';
import { z } from 'zod';
import { requireCustomer, requireCustomerQr, requirePermission, requireStaff } from '../middleware/auth.js';
import { DiningTable } from '../models/DiningTable.js';
import { MenuItem } from '../models/MenuItem.js';
import { Order, orderStatuses, type OrderDoc, type OrderStatus } from '../models/Order.js';
import { Restaurant, type RestaurantDoc } from '../models/Restaurant.js';
import { TableCart } from '../models/TableCart.js';
import { PaytmAdapter, resolvePaymentAdapter } from '../services/paymentAdapters.js';
import { AppError } from '../utils/errors.js';
import { calculateSubtotal, nextOrderStatus, resolveMenuItemLinePricing } from '../utils/orderRules.js';
import { buildCartSnapshotSignature } from '../utils/cartIdentity.js';
import { decrementOrderStock, rollbackOrderStock } from '../utils/stockControl.js';
import { recordMasterOrders } from '../utils/masterCatalogLearner.js';
import { estimateOrderEtaRange, recordCompletedPrepTime } from '../utils/prepTimeLearner.js';
import { recordOrderPairings } from '../utils/cartUpsellLearner.js';
import { deductRecipeInventoryForOrder } from '../utils/recipeEngine.js';
import { enqueuePosEvent } from '../utils/posConnect.js';
import { objectIdSchema } from '../utils/validation.js';
import { tenantFilter } from '../utils/tenant.js';
import { queueCursorFilter, queuePage } from '../utils/queuePagination.js';
import { tryMarkTableForClearing } from '../utils/tableLifecycle.js';

function buildCustomerTabFilter(tabId?: string): Record<string, unknown> {
  const normalized = tabId || 'main';
  return normalized === 'main'
    ? { $or: [{ tabId: 'main' }, { tabId: { $exists: false } }] }
    : { tabId: normalized };
}

const customerOrders = Router();
const restaurantOrders = Router();
let orderSocket: Server | undefined;
const variantSelectionSchema = z.object({
  name: z.string().trim().min(1).max(60),
  pricePaise: z.number().int().min(0)
});

const addonSelectionSchema = z.object({
  name: z.string().trim().min(1).max(60),
  pricePaise: z.number().int().min(0)
});

const createOrderSchema = z.object({
  token: z.string().min(32).max(100),
  idempotencyKey: z.string().trim().min(12).max(80).regex(/^[a-zA-Z0-9_-]+$/),
  items: z.array(z.object({
    menuItemId: objectIdSchema,
    quantity: z.number().int().min(1).max(50),
    selectedVariant: variantSelectionSchema.nullable().optional(),
    selectedAddons: z.array(addonSelectionSchema).optional(),
    notes: z.string().trim().max(250).default(''),
    expectedUnitPricePaise: z.number().int().min(0).optional()
  })).min(1).max(50),
  notes: z.string().trim().max(500).default('')
});
const statusSchema = z.object({ status: z.enum(orderStatuses), rejectionReason: z.string().trim().max(300).default('') });

function makeOrderNumber(): string {
  const date = new Date().toISOString().slice(2, 10).replaceAll('-', '');
  const suffix = randomInt(36 ** 3, 36 ** 4).toString(36).toUpperCase();
  return `PQR-${date}-${suffix}`;
}

function serializeOrder(order: OrderDoc, tableInfo: { label: string; needsClearing?: boolean } | string) {
  const baseLabel = typeof tableInfo === 'string' ? tableInfo : tableInfo.label;
  const needsClearing = typeof tableInfo === 'string' ? false : Boolean(tableInfo.needsClearing);
  const isSeparate = Boolean(order.tabId && order.tabId !== 'main');
  const label = isSeparate ? `${baseLabel} (${order.tabLabel || 'Separate Bill'})` : baseLabel;
  return {
    id: String(order._id),
    orderNumber: order.orderNumber,
    table: { id: String(order.tableId), label, needsClearing },
    tabId: order.tabId || 'main',
    tabLabel: order.tabLabel || 'Main Table',
    items: order.items.map((item) => ({
      menuItemId: String(item.menuItemId),
      name: item.name,
      unitPricePaise: item.unitPricePaise,
      quantity: item.quantity,
      selectedVariant: item.selectedVariant ?? null,
      selectedAddons: item.selectedAddons ?? [],
      notes: item.notes,
      subtotalPaise: item.subtotalPaise
    })),
    status: order.status,
    statusHistory: order.statusHistory,
    subtotalPaise: order.subtotalPaise,
    totalPaise: order.totalPaise,
    paymentStatus: order.paymentStatus ?? 'UNPAID',
    paymentMethod: order.paymentMethod ?? null,
    discountPaise: order.discountPaise ?? 0,
    discountReason: order.discountReason ?? '',
    finalPaidPaise: order.finalPaidPaise ?? (order.paymentStatus === 'PAID' ? order.totalPaise : 0),
    settledAt: order.settledAt ?? null,
    autoConfirmed: Boolean(order.autoConfirmed),
    paymentCheckAvailable: Boolean(order.gatewayOrderId),
    transactionReference: order.transactionReference || '',
    notes: order.notes,
    rejectionReason: order.rejectionReason,
    estimatedMinMinutes: order.estimatedMinMinutes ?? null,
    estimatedMaxMinutes: order.estimatedMaxMinutes ?? null,
    extraPrepMinutes: order.extraPrepMinutes ?? 0,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt
  };
}

async function tableInfoMap(orders: OrderDoc[]): Promise<Map<string, { label: string; needsClearing: boolean }>> {
  const ids = [...new Set(orders.map((order) => String(order.tableId)))];
  const restaurantId = orders[0]?.restaurantId;
  if (!restaurantId) return new Map();
  const tables = await DiningTable.find({ _id: { $in: ids }, restaurantId }).select('_id label needsClearing').lean();
  return new Map(tables.map((table) => [String(table._id), { label: table.label, needsClearing: Boolean(table.needsClearing) }]));
}

customerOrders.use(requireCustomer, requireCustomerQr);
customerOrders.post('/', async (req, res) => {
  const startedAt = performance.now();
  const parsed = createOrderSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check your order details.');
  const { sessionId, restaurantId, tableId, customerId } = req.customer!;
  const ids = parsed.data.items.map((item) => item.menuItemId);
  const [duplicate, table, restaurant, menuItems, activeKitchenOrders] = await Promise.all([
    Order.findOne({ customerSessionId: sessionId, idempotencyKey: parsed.data.idempotencyKey }),
    DiningTable.findOne(tenantFilter(restaurantId, { _id: tableId, active: true })).select('_id label tableType roomNumber needsClearing active currentVisitId').lean(),
    Restaurant.findOne({ _id: restaurantId, active: true }).select('_id active').lean(),
    MenuItem.find(tenantFilter(restaurantId, { _id: { $in: ids }, available: true })).lean(),
    Order.countDocuments({ restaurantId, status: { $in: ['NEW', 'ACCEPTED', 'PREPARING'] } })
  ]);
  if (duplicate) {
    return res.status(200).json({ order: serializeOrder(duplicate as unknown as OrderDoc, { label: table?.label ?? 'Table', needsClearing: Boolean(table?.needsClearing) }) });
  }
  if (!table) throw new AppError(403, 'TABLE_INACTIVE', 'This table is no longer accepting orders. Ask a staff member for help.');
  if (!restaurant) throw new AppError(403, 'RESTAURANT_INACTIVE', 'This restaurant is not currently accepting orders.');

  const itemMap = new Map(menuItems.map((item) => [String(item._id), item]));
  const unavailable = parsed.data.items.filter((item) => !itemMap.has(item.menuItemId));
  if (unavailable.length) throw new AppError(409, 'ITEM_UNAVAILABLE', 'One or more items are no longer available. Review your cart and try again.');

  const isRoomService = table.tableType === 'ROOM';
  const snapshotItems = parsed.data.items.map((requested) => {
    const menuItem = itemMap.get(requested.menuItemId)!;
    const { unitPricePaise, validatedVariant, validatedAddons } = resolveMenuItemLinePricing(
      menuItem,
      requested.selectedVariant,
      requested.selectedAddons,
      isRoomService
    );

    return {
      menuItemId: menuItem._id,
      ean: menuItem.ean || '',
      name: menuItem.name,
      unitPricePaise,
      quantity: requested.quantity,
      selectedVariant: validatedVariant,
      selectedAddons: validatedAddons,
      notes: requested.notes,
      subtotalPaise: unitPricePaise * requested.quantity
    };
  });

  const priceChanges = parsed.data.items.flatMap((requested, index) => {
    const calc = snapshotItems[index];
    return requested.expectedUnitPricePaise !== undefined && calc && requested.expectedUnitPricePaise !== calc.unitPricePaise
      ? [{ menuItemId: requested.menuItemId, name: calc.name, expectedPricePaise: requested.expectedUnitPricePaise, currentPricePaise: calc.unitPricePaise }]
      : [];
  });
  if (priceChanges.length) throw new AppError(409, 'PRICE_CHANGED', 'Some prices changed. Review your cart before placing the order.');

  const tabId = req.customer!.tabId || 'main';
  const tabLabel = req.customer!.tabLabel || 'Main Table';
  const visitId = table.currentVisitId ?? null;
  const requestSignature = buildCartSnapshotSignature(snapshotItems);
  const staleBefore = new Date(Date.now() - 30_000);

  let claimedCartId: import('mongoose').Types.ObjectId | null = null;
  let claimedGeneration: number | null = null;
  let checkoutClaimKey: string | null = null;

  const existingCart = await TableCart.findOne({ restaurantId, tableId, tabId }).lean();
  if (existingCart && (existingCart.items?.length ?? 0) > 0) {
    const gen = existingCart.generation ?? 1;
    const candidateClaimKey = `${restaurantId}:${tableId}:${tabId}:${visitId || 'legacy'}:gen-${gen}`;
    const claimedCart = await TableCart.findOneAndUpdate(
      {
        _id: existingCart._id,
        'items.0': { $exists: true },
        $and: [
          { $or: [{ generation: gen }, { generation: { $exists: false } }] },
          {
            $or: [
              { activeCheckout: null },
              { activeCheckout: { $exists: false } },
              { 'activeCheckout.claimedAt': { $lt: staleBefore } }
            ]
          }
        ]
      },
      {
        $set: {
          activeCheckout: {
            claimKey: candidateClaimKey,
            idempotencyKey: parsed.data.idempotencyKey,
            sessionId,
            claimedAt: new Date()
          }
        }
      },
      { returnDocument: 'after' }
    ).lean();

    if (!claimedCart) {
      throw new AppError(409, 'CART_ALREADY_ORDERED', 'This shared cart is already being submitted by your tablemate.');
    }
    claimedCartId = claimedCart._id as import('mongoose').Types.ObjectId;
    claimedGeneration = gen;
    checkoutClaimKey = candidateClaimKey;
  } else if (
    existingCart?.lastCompletedCheckout &&
    (existingCart.generation ?? 1) === existingCart.lastCompletedCheckout.generation + 1 &&
    existingCart.lastCompletedCheckout.snapshotSignature === requestSignature &&
    Date.now() - new Date(existingCart.lastCompletedCheckout.completedAt).getTime() < 5_000
  ) {
    throw new AppError(409, 'CART_ALREADY_ORDERED', 'This shared cart was just ordered by your tablemate.');
  }

  let decrementedStock: Awaited<ReturnType<typeof decrementOrderStock>> = [];
  let order: InstanceType<typeof Order>;
  try {
    decrementedStock = await decrementOrderStock({
      restaurantId,
      items: parsed.data.items,
      menuItemMap: itemMap as Map<string, { _id: import('mongoose').Types.ObjectId; name: string; dailyStock: number | null }>,
      socket: orderSocket
    });

    const tableGuard = await DiningTable.findOneAndUpdate(
      {
        _id: table._id,
        restaurantId,
        active: true,
        ...(visitId !== null ? { currentVisitId: visitId } : {})
      },
      { $inc: { stateVersion: 1 }, $set: { needsClearing: false, clearingNeededAt: null } },
      { returnDocument: 'after' }
    );
    if (!tableGuard) {
      throw new AppError(409, 'TABLE_VACATED', 'This table visit was closed. Please scan the table QR code again.');
    }

    const eta = estimateOrderEtaRange(menuItems, activeKitchenOrders);
    const subtotalPaise = calculateSubtotal(snapshotItems.map((item) => ({ pricePaise: item.unitPricePaise, quantity: item.quantity })));
    order = new Order({
      restaurantId, tableId, visitId, customerId, customerSessionId: sessionId,
      tabId,
      tabLabel,
      idempotencyKey: parsed.data.idempotencyKey,
      checkoutClaimKey,
      orderNumber: makeOrderNumber(),
      items: snapshotItems,
      subtotalPaise,
      totalPaise: subtotalPaise,
      notes: parsed.data.notes,
      status: 'NEW',
      statusHistory: [{ status: 'NEW', at: new Date(), note: '' }],
      estimatedMinMinutes: eta.estimatedMinMinutes,
      estimatedMaxMinutes: eta.estimatedMaxMinutes,
      extraPrepMinutes: 0
    });
    await order.save();
  } catch (error) {
    if (decrementedStock.length) {
      await rollbackOrderStock(restaurantId, decrementedStock, orderSocket);
    }
    if (claimedCartId && checkoutClaimKey) {
      await TableCart.updateOne(
        { _id: claimedCartId, 'activeCheckout.claimKey': checkoutClaimKey },
        { $set: { activeCheckout: null } }
      );
    }
    const duplicateError = error && typeof error === 'object' && 'code' in error && error.code === 11000;
    if (!duplicateError) throw error;
    const existing = await Order.findOne(
      checkoutClaimKey
        ? { $or: [{ customerSessionId: sessionId, idempotencyKey: parsed.data.idempotencyKey }, { restaurantId, checkoutClaimKey }] }
        : { customerSessionId: sessionId, idempotencyKey: parsed.data.idempotencyKey }
    );
    if (!existing) throw error;
    if (String(existing.customerSessionId) !== String(sessionId)) {
      throw new AppError(409, 'CART_ALREADY_ORDERED', 'This shared cart was already ordered by your tablemate.');
    }
    return res.status(200).json({ order: serializeOrder(existing as unknown as OrderDoc, { label: table.label, needsClearing: Boolean(table.needsClearing) }) });
  }

  const savedAfter = performance.now() - startedAt;
  const response = serializeOrder(order as unknown as OrderDoc, { label: table.label, needsClearing: Boolean(table.needsClearing) });
  orderSocket?.to(`restaurant:${restaurantId}`).emit('order:new', response);
  void enqueuePosEvent({
    restaurantId,
    eventType: 'order.created',
    eventId: `order.created:${order.id}`,
    payload: response as unknown as Record<string, unknown>
  });
  const publishedAfter = performance.now() - startedAt;
  void recordMasterOrders(
    parsed.data.items.map((requested) => ({
      masterItemId: itemMap.get(requested.menuItemId)?.masterItemId ?? null,
      quantity: requested.quantity
    }))
  );
  void recordOrderPairings(restaurantId, parsed.data.items.map((i) => i.menuItemId));
  void deductRecipeInventoryForOrder({
    restaurantId,
    orderId: order._id,
    items: snapshotItems.map((i) => ({ menuItemId: i.menuItemId, quantity: i.quantity }))
  }).catch(error => console.error('[Mesa] Recipe inventory deduction failed for order', String(order._id), error));

  if (claimedCartId && checkoutClaimKey && claimedGeneration !== null) {
    await TableCart.updateOne(
      { _id: claimedCartId, 'activeCheckout.claimKey': checkoutClaimKey },
      {
        $set: {
          items: [],
          activeCheckout: null,
          lastCompletedCheckout: {
            generation: claimedGeneration,
            orderId: order._id,
            snapshotSignature: requestSignature,
            completedAt: new Date()
          }
        },
        $inc: { generation: 1 }
      }
    );
  } else {
    await TableCart.findOneAndUpdate(
      { tableId, tabId, restaurantId },
      { $set: { items: [], activeCheckout: null }, $inc: { generation: 1 } }
    );
  }
  if (tabId === 'main') {
    orderSocket?.to(`table:${tableId}`).emit('table-cart:updated', { items: [] });
  } else {
    orderSocket?.to(`tab:${tableId}:${tabId}`).emit('table-cart:updated', { items: [] });
  }
  orderSocket?.to(`tab:${tableId}:${tabId}`).emit('order:status', { id: order.id, orderNumber: order.orderNumber, status: order.status, updatedAt: order.updatedAt });
  res.set('Server-Timing', `order_saved;dur=${savedAfter.toFixed(1)}, order_published;dur=${publishedAfter.toFixed(1)}, order_handler;dur=${(performance.now() - startedAt).toFixed(1)}`);
  res.status(201).json({ order: response });
});

customerOrders.get('/', async (req, res) => {
  const filter: Record<string, unknown> = {
    tableId: req.customer!.tableId,
    restaurantId: req.customer!.restaurantId,
    createdAt: { $gt: new Date(Date.now() - 12 * 60 * 60 * 1000) },
    ...buildCustomerTabFilter(req.customer!.tabId)
  };
  const orders = await Order.find(filter).sort({ createdAt: -1 }).limit(30) as unknown as OrderDoc[];
  const tableInfos = await tableInfoMap(orders);
  res.json({ orders: orders.map((order) => serializeOrder(order, tableInfos.get(String(order.tableId)) ?? { label: 'Table', needsClearing: false })) });
});

customerOrders.get('/:id', async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid order identifier.');
  const order = await Order.findOne({
    _id: req.params.id,
    tableId: req.customer!.tableId,
    restaurantId: req.customer!.restaurantId,
    ...buildCustomerTabFilter(req.customer!.tabId)
  }) as unknown as OrderDoc | null;
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  const table = await DiningTable.findOne({ _id: order.tableId, restaurantId: order.restaurantId }).select('label needsClearing');
  res.json({ order: serializeOrder(order, { label: table?.label ?? 'Table', needsClearing: Boolean(table?.needsClearing) }) });
});

customerOrders.post('/:id/payment-intent', async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid order identifier.');

  const filter: Record<string, unknown> = {
    _id: req.params.id,
    tableId: req.customer!.tableId,
    restaurantId: req.customer!.restaurantId,
    ...buildCustomerTabFilter(req.customer!.tabId)
  };

  const order = await Order.findOne(filter) as unknown as OrderDoc | null;
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  if (order.paymentStatus === 'PAID') {
    throw new AppError(409, 'ALREADY_PAID', 'This order has already been paid.');
  }
  if (order.status === 'REJECTED') {
    throw new AppError(409, 'ORDER_REJECTED', 'Cannot initiate payment for a rejected order.');
  }

  const restaurant = await Restaurant.findById(req.customer!.restaurantId) as unknown as RestaurantDoc | null;
  if (!restaurant) throw new AppError(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found.');

  if (!restaurant.upiPaymentsEnabled || !['razorpay', 'cashfree', 'paytm'].includes(restaurant.paymentGateway || '')) {
    throw new AppError(403, 'UPI_PAYMENTS_DISABLED', 'Online UPI payment is not enabled for this restaurant. Please ask the waiter for your bill.');
  }

  const adapter = restaurant.paymentGateway === 'paytm' ? new PaytmAdapter() : resolvePaymentAdapter(restaurant);
  const paymentIntent = await adapter.createPaymentIntent(order, restaurant);

  if (paymentIntent.gatewayOrderId && order.gatewayOrderId !== paymentIntent.gatewayOrderId) {
    await Order.updateOne({ _id: order._id }, { $set: { gatewayOrderId: paymentIntent.gatewayOrderId } });
  }

  res.json({ paymentIntent });
});

customerOrders.get('/:id/payment-status', async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid order identifier.');
  const order = await Order.findOne({
    _id: req.params.id,
    tableId: req.customer!.tableId,
    restaurantId: req.customer!.restaurantId,
    ...buildCustomerTabFilter(req.customer!.tabId)
  }) as unknown as OrderDoc | null;
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  if (order.paymentStatus === 'PAID') return res.json({ status: 'TXN_SUCCESS', paymentStatus: 'PAID' });

  const restaurant = await Restaurant.findById(req.customer!.restaurantId) as unknown as RestaurantDoc | null;
  if (!restaurant?.upiPaymentsEnabled || restaurant.paymentGateway !== 'paytm' || !order.gatewayOrderId) {
    return res.json({ status: 'PENDING', paymentStatus: order.paymentStatus });
  }
  const status = await new PaytmAdapter().getTransactionStatus(order.gatewayOrderId, restaurant);
  if (status.mid !== restaurant.gatewayKeyId || status.orderId !== order.gatewayOrderId) {
    throw new AppError(502, 'GATEWAY_STATUS_MISMATCH', 'Paytm returned a payment status that does not match this order.');
  }
  const amountPaise = typeof status.txnAmount === 'string' && /^\d+(\.\d{1,2})?$/.test(status.txnAmount)
    ? Math.round(Number(status.txnAmount) * 100)
    : -1;
  if (status.resultInfo?.resultStatus === 'TXN_SUCCESS') {
    if (status.paymentMode !== 'UPI' || amountPaise !== order.totalPaise || !status.txnId) {
      throw new AppError(502, 'GATEWAY_PAYMENT_MISMATCH', 'Paytm payment details do not match this order. Contact restaurant staff.');
    }
    await settleOrderRecord({
      orderId: order._id,
      restaurantId: order.restaurantId,
      paymentMethod: 'UPI',
      autoConfirmed: true,
      transactionReference: status.bankTxnId || status.rrnCode || status.txnId,
      gatewayOrderId: order.gatewayOrderId,
      gatewayPaymentId: status.txnId
    });
    return res.json({ status: 'TXN_SUCCESS', paymentStatus: 'PAID' });
  }
  res.json({ status: status.resultInfo?.resultStatus || 'PENDING', paymentStatus: order.paymentStatus });
});

customerOrders.post('/:id/auto-confirm', async (_req, _res) => {
  throw new AppError(410, 'CUSTOMER_CONFIRMATION_REMOVED', 'Customer payment confirmation is not accepted. Payment must be verified by the payment provider or restaurant staff.');
});

restaurantOrders.use(requireStaff);
const actionableStatuses = ['NEW', 'ACCEPTED', 'PREPARING', 'READY'] as const;
const staffOrderStatus = z.enum([...orderStatuses, 'ACTIVE']);

restaurantOrders.get('/', async (req, res) => {
  const parsedStatus = staffOrderStatus.safeParse(req.query.status);
  if (req.query.status !== undefined && !parsedStatus.success) throw new AppError(400, 'INVALID_STATUS', 'Choose a valid order status.');
  const restaurantId = req.staff!.restaurantId;
  const status = parsedStatus.data;
  const direction = status === 'ACTIVE' || actionableStatuses.some((value) => value === status) ? 1 : -1;
  const filter = tenantFilter(restaurantId, {
    ...(status && { status: status === 'ACTIVE' ? { $in: actionableStatuses } : status }),
    ...queueCursorFilter(req.query.cursor, direction)
  });
  const size = 100;
  const [rows, counts] = await Promise.all([
    Order.find(filter).sort({ createdAt: direction, _id: direction }).limit(size + 1),
    Promise.all(actionableStatuses.map(async (value) => [
      value, await Order.countDocuments(tenantFilter(restaurantId, { status: value }))
    ] as const))
  ]);
  const { items, nextCursor } = queuePage(rows as unknown as OrderDoc[], size);
  const tableInfos = await tableInfoMap(items);
  res.json({
    orders: items.map((order) => serializeOrder(order, tableInfos.get(String(order.tableId)) ?? { label: 'Table', needsClearing: false })),
    nextCursor,
    pendingCounts: Object.fromEntries(counts)
  });
});

const staffCreateOrderSchema = z.object({
  tableId: objectIdSchema,
  items: z.array(z.object({
    menuItemId: objectIdSchema,
    quantity: z.number().int().min(1).max(50),
    selectedVariant: variantSelectionSchema.nullable().optional(),
    selectedAddons: z.array(addonSelectionSchema).optional(),
    notes: z.string().trim().max(250).default('')
  })).min(1).max(50),
  notes: z.string().trim().max(500).default('')
});

restaurantOrders.post('/', requirePermission('canPunchOrders'), async (req, res) => {
  const parsed = staffCreateOrderSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check order details.');

  const restaurantId = req.staff!.restaurantId;
  const table = await DiningTable.findOne(tenantFilter(restaurantId, { _id: parsed.data.tableId, active: true }));
  if (!table) throw new AppError(404, 'TABLE_NOT_FOUND', 'Dining table not found or inactive.');

  const ids = parsed.data.items.map((item) => item.menuItemId);
  const menuItems = await MenuItem.find(tenantFilter(restaurantId, { _id: { $in: ids } }));
  const itemMap = new Map(menuItems.map((item) => [String(item._id), item]));
  const missing = parsed.data.items.filter((item) => !itemMap.has(item.menuItemId));
  if (missing.length) throw new AppError(400, 'ITEM_NOT_FOUND', 'One or more items do not belong to this restaurant.');

  const isRoomService = table.tableType === 'ROOM';
  const snapshotItems = parsed.data.items.map((requested) => {
    const menuItem = itemMap.get(requested.menuItemId)!;
    const { unitPricePaise, validatedVariant, validatedAddons } = resolveMenuItemLinePricing(
      menuItem,
      requested.selectedVariant,
      requested.selectedAddons,
      isRoomService
    );

    return {
      menuItemId: menuItem._id,
      ean: menuItem.ean || '',
      name: menuItem.name,
      unitPricePaise,
      quantity: requested.quantity,
      selectedVariant: validatedVariant,
      selectedAddons: validatedAddons,
      notes: requested.notes,
      subtotalPaise: unitPricePaise * requested.quantity
    };
  });

  const decrementedStock = await decrementOrderStock({
    restaurantId,
    items: parsed.data.items,
    menuItemMap: itemMap as unknown as Map<string, { _id: import('mongoose').Types.ObjectId; name: string; dailyStock: number | null }>,
    socket: orderSocket
  });

  const subtotalPaise = calculateSubtotal(snapshotItems.map((item) => ({ pricePaise: item.unitPricePaise, quantity: item.quantity })));
  const activeKitchenOrders = await Order.countDocuments({ restaurantId, status: { $in: ['NEW', 'ACCEPTED', 'PREPARING'] } });
  const staffEta = estimateOrderEtaRange(menuItems, activeKitchenOrders);
  const staffName = req.staff?.name || 'Staff';
  const order = new Order({
    restaurantId,
    tableId: table._id,
    visitId: table.currentVisitId ?? null,
    createdByStaffId: req.staff?.id || null,
    idempotencyKey: `staff-${Date.now()}-${randomInt(10000, 99999)}`,
    orderNumber: makeOrderNumber(),
    items: snapshotItems,
    subtotalPaise,
    totalPaise: subtotalPaise,
    notes: parsed.data.notes ? `[Waiter Punch] ${parsed.data.notes}` : '[Waiter Punch]',
    status: 'ACCEPTED',
    statusHistory: [
      { status: 'NEW', at: new Date(), note: `Punched by ${staffName}` },
      { status: 'ACCEPTED', at: new Date(), note: 'Accepted by staff' }
    ],
    estimatedMinMinutes: staffEta.estimatedMinMinutes,
    estimatedMaxMinutes: staffEta.estimatedMaxMinutes,
    extraPrepMinutes: 0
  });

  await DiningTable.updateOne(
    { _id: table._id, restaurantId },
    { $inc: { stateVersion: 1 }, $set: { needsClearing: false, clearingNeededAt: null } }
  );
  try {
    await order.save();
  } catch (error) {
    await rollbackOrderStock(restaurantId, decrementedStock, orderSocket);
    throw error;
  }
  const response = serializeOrder(order as unknown as OrderDoc, { label: table.label, needsClearing: Boolean(table.needsClearing) });
  void recordMasterOrders(
    parsed.data.items.map((requested) => ({
      masterItemId: itemMap.get(requested.menuItemId)?.masterItemId ?? null,
      quantity: requested.quantity
    }))
  );
  void recordOrderPairings(restaurantId, parsed.data.items.map((i) => i.menuItemId));
  void deductRecipeInventoryForOrder({
    restaurantId,
    orderId: order._id,
    items: snapshotItems.map((i) => ({ menuItemId: i.menuItemId, quantity: i.quantity }))
  }).catch(error => console.error('[Mesa] Recipe inventory deduction failed for order', String(order._id), error));

  orderSocket?.to(`restaurant:${restaurantId}`).emit('order:new', response);
  void enqueuePosEvent({
    restaurantId,
    eventType: 'order.created',
    eventId: `order.created:${order.id}`,
    payload: response as unknown as Record<string, unknown>
  });
  orderSocket?.to(`tab:${table._id}:main`).emit('order:status', { id: order.id, orderNumber: order.orderNumber, status: order.status, updatedAt: order.updatedAt });

  res.status(201).json({ order: response });
});

async function markTableForClearing(order: Pick<OrderDoc, 'restaurantId' | 'tableId' | 'status' | 'paymentStatus'>, at: Date): Promise<void> {
  await tryMarkTableForClearing(order, at, orderSocket ?? null);
}

restaurantOrders.patch('/:id/status', async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid order identifier.');
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Choose a valid status.');
  const current = await Order.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id })) as unknown as OrderDoc | null;
  if (!current) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  const status = nextOrderStatus(current.status, parsed.data.status as OrderStatus);
  if (status === 'REJECTED' && !parsed.data.rejectionReason) throw new AppError(400, 'REJECTION_REASON_REQUIRED', 'Add a short reason for rejecting this order.');
  const now = new Date();
  const updated = await Order.findOneAndUpdate(
    tenantFilter(req.staff!.restaurantId, { _id: current._id, status: current.status }),
    {
      $set: {
        status,
        ...(status === 'REJECTED'
          ? {
            rejectionReason: parsed.data.rejectionReason,
            rejectedByUserId: req.staff!.id,
            rejectedByName: req.staff!.name,
            rejectedAt: now
          }
          : {})
      },
      $push: { statusHistory: { status, at: now, note: status === 'REJECTED' ? parsed.data.rejectionReason : '' } }
    },
    { returnDocument: 'after' }
  ) as unknown as OrderDoc | null;
  if (!updated) throw new AppError(409, 'ORDER_CHANGED', 'This order changed. Refresh the order and try again.');
  if (status === 'READY') {
    void recordCompletedPrepTime(updated, now);
  }
  await markTableForClearing(updated, now);
  const table = await DiningTable.findOne({ _id: updated.tableId, restaurantId: updated.restaurantId }).select('label needsClearing');
  const response = serializeOrder(updated, { label: table?.label ?? 'Table', needsClearing: Boolean(table?.needsClearing) });
  const event = { id: response.id, orderNumber: response.orderNumber, status: response.status, updatedAt: response.updatedAt, ...(status === 'REJECTED' ? { rejectionReason: response.rejectionReason } : {}) };
  orderSocket?.to(`restaurant:${req.staff!.restaurantId}`).emit('order:status', event);
  orderSocket?.to(`tab:${updated.tableId}:${updated.tabId || 'main'}`).emit('order:status', event);
  res.json({ order: response });
});

restaurantOrders.patch('/:id/eta', async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid order identifier.');
  const parsed = z.object({ addMinutes: z.number().int().min(1).max(60).default(5) }).safeParse(req.body ?? {});
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Provide a valid rush delay in minutes (1–60).');

  const updated = await Order.findOneAndUpdate(
    tenantFilter(req.staff!.restaurantId, { _id: req.params.id, status: { $in: ['NEW', 'ACCEPTED', 'PREPARING'] } }),
    {
      $inc: {
        extraPrepMinutes: parsed.data.addMinutes,
        estimatedMinMinutes: parsed.data.addMinutes,
        estimatedMaxMinutes: parsed.data.addMinutes
      }
    },
    { returnDocument: 'after' }
  ) as unknown as OrderDoc | null;
  if (!updated) throw new AppError(409, 'ORDER_NOT_ACTIVE', 'Only active kitchen orders can have extra rush time added.');

  const table = await DiningTable.findOne({ _id: updated.tableId, restaurantId: updated.restaurantId }).select('label needsClearing');
  const response = serializeOrder(updated, { label: table?.label ?? 'Table', needsClearing: Boolean(table?.needsClearing) });
  const event = { id: response.id, orderNumber: response.orderNumber, status: response.status, updatedAt: response.updatedAt };
  orderSocket?.to(`restaurant:${req.staff!.restaurantId}`).emit('order:status', event);
  orderSocket?.to(`tab:${updated.tableId}:${updated.tabId || 'main'}`).emit('order:status', event);
  res.json({ order: response });
});

const settleSchema = z.object({
  paymentMethod: z.enum(['CASH', 'UPI', 'CARD', 'ROOM_CHARGE', 'OTHER']),
  roomNumber: z.string().trim().max(20).optional().default(''),
  discountPaise: z.number().int().min(0).default(0),
  discountReason: z.string().trim().max(100).default('')
});

export async function settleOrderRecord(params: {
  orderId: string | import('mongoose').Types.ObjectId;
  restaurantId: string | import('mongoose').Types.ObjectId;
  paymentMethod: 'CASH' | 'UPI' | 'CARD' | 'ROOM_CHARGE' | 'OTHER';
  roomNumber?: string;
  settledBy?: import('mongoose').Types.ObjectId | null;
  autoConfirmed?: boolean;
  transactionReference?: string;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  discountPaise?: number;
  discountReason?: string;
}): Promise<{ order: ReturnType<typeof serializeOrder> }> {
  const current = await Order.findOne({ _id: params.orderId, restaurantId: params.restaurantId }) as unknown as OrderDoc | null;
  if (!current) throw new AppError(404, 'NOT_FOUND', 'Order not found.');
  if (current.status === 'REJECTED') throw new AppError(400, 'INVALID_STATE', 'Cannot settle a rejected order.');

  const discountPaise = params.discountPaise ?? 0;
  if (discountPaise > current.totalPaise) throw new AppError(400, 'INVALID_DISCOUNT', 'Discount cannot exceed order total.');

  const finalPaidPaise = Math.max(0, current.totalPaise - discountPaise);
  const now = new Date();

  const updated = await Order.findOneAndUpdate(
    { _id: current._id, restaurantId: params.restaurantId, paymentStatus: 'UNPAID', status: { $ne: 'REJECTED' } },
    {
      $set: {
        paymentStatus: 'PAID',
        paymentMethod: params.paymentMethod,
        ...(params.roomNumber ? { roomNumber: params.roomNumber } : {}),
        discountPaise,
        discountReason: params.discountReason ?? '',
        finalPaidPaise,
        settledAt: now,
        settledBy: params.settledBy ?? null,
        autoConfirmed: Boolean(params.autoConfirmed),
        ...(params.transactionReference ? { transactionReference: params.transactionReference } : {}),
        ...(params.gatewayOrderId ? { gatewayOrderId: params.gatewayOrderId } : {}),
        ...(params.gatewayPaymentId ? { gatewayPaymentId: params.gatewayPaymentId } : {})
      }
    },
    { returnDocument: 'after' }
  ) as unknown as OrderDoc | null;

  if (!updated) throw new AppError(409, 'ORDER_CHANGED', 'This order could not be updated or was already settled.');

  await markTableForClearing(updated, now);

  const table = await DiningTable.findOne({ _id: updated.tableId, restaurantId: updated.restaurantId }).select('label needsClearing');
  const response = serializeOrder(updated, { label: table?.label ?? 'Table', needsClearing: Boolean(table?.needsClearing) });

  orderSocket?.to(`restaurant:${params.restaurantId}`).emit('order:settled', response);
  void enqueuePosEvent({
    restaurantId: params.restaurantId,
    eventType: 'order.settled',
    eventId: `order.settled:${response.id}`,
    payload: response as unknown as Record<string, unknown>
  });
  orderSocket?.to(`restaurant:${params.restaurantId}`).emit('order:status', {
    id: response.id,
    orderNumber: response.orderNumber,
    status: response.status,
    updatedAt: response.updatedAt
  });
  const tabRoom = `tab:${updated.tableId}:${updated.tabId || 'main'}`;
  orderSocket?.to(tabRoom).emit('order:settled', {
    id: response.id,
    orderNumber: response.orderNumber,
    status: response.status,
    paymentStatus: response.paymentStatus,
    updatedAt: response.updatedAt
  });
  orderSocket?.to(tabRoom).emit('order:status', {
    id: response.id,
    orderNumber: response.orderNumber,
    status: response.status,
    updatedAt: response.updatedAt
  });

  return { order: response };
}

restaurantOrders.patch('/:id/settle', requirePermission('canSettleBills'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid order identifier.');
  const parsed = settleSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid settlement details.');

  const result = await settleOrderRecord({
    orderId: req.params.id as string,
    restaurantId: req.staff!.restaurantId,
    paymentMethod: parsed.data.paymentMethod,
    roomNumber: parsed.data.roomNumber,
    discountPaise: parsed.data.discountPaise,
    discountReason: parsed.data.discountReason,
    settledBy: req.staff!.id,
    autoConfirmed: false
  });

  res.json(result);
});

export function mountOrderRoutes(app: import('express').Express, io: Server): void {
  orderSocket = io;
  app.use('/api/customer/orders', customerOrders);
  app.use('/api/restaurant/orders', restaurantOrders);
}

export function getOrderSocket(): Server | undefined {
  return orderSocket;
}
