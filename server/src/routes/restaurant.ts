import { randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { Types } from 'mongoose';
import multer from 'multer';
import QRCode from 'qrcode';
import { z } from 'zod';
import { env } from '../config/env.js';
import { readAlertTimings } from '../utils/operationalAlerts.js';
import { requireAnyPermission, requireRoles, requireStaff } from '../middleware/auth.js';
import { CashMovement, cashMovementTypes } from '../models/CashMovement.js';
import { CustomerSession } from '../models/CustomerSession.js';
import { DiningTable } from '../models/DiningTable.js';
import { MenuItem } from '../models/MenuItem.js';
import { Order, type OrderDoc } from '../models/Order.js';
import { Restaurant, inventoryModes } from '../models/Restaurant.js';
import { ServiceRequest } from '../models/ServiceRequest.js';
import { TableCart } from '../models/TableCart.js';
import { User, getDefaultPermissions, type UserRole } from '../models/User.js';
import { getOrderSocket } from './orders.js';
import { saveMenuImage } from '../services/imageStorage.js';
import { hashPassword } from '../services/password.js';
import { AppError } from '../utils/errors.js';
import { buildTallyDayCloseXml } from '../utils/tallyExport.js';
import { labelSchema, objectIdSchema, phoneSchema } from '../utils/validation.js';
import { tenantFilter } from '../utils/tenant.js';
import { queueCursorFilter, queuePage } from '../utils/queuePagination.js';
import { buildCurrentVisitOrderFilter, evaluateTableClearingEligibility } from '../utils/tableLifecycle.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

export const restaurantRouter = Router();
restaurantRouter.use(requireStaff);

restaurantRouter.get('/dashboard', async (req, res) => {
  const restaurantId = req.staff!.restaurantId;
  const [menuItems, activeTables, newOrders, preparingOrders, completed, topItemsAgg, revenueAgg] = await Promise.all([
    MenuItem.countDocuments({ restaurantId }),
    DiningTable.countDocuments(tenantFilter(restaurantId, { active: true })),
    Order.countDocuments(tenantFilter(restaurantId, { status: 'NEW' })),
    Order.countDocuments(tenantFilter(restaurantId, { status: { $in: ['ACCEPTED', 'PREPARING'] } })),
    Order.find(tenantFilter(restaurantId, { status: { $in: ['DELIVERED', 'REJECTED'] } })).sort({ updatedAt: -1 }).limit(8),
    Order.aggregate([
      { $match: { restaurantId, status: { $ne: 'REJECTED' } } },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.menuItemId',
          name: { $first: '$items.name' },
          totalQuantity: { $sum: '$items.quantity' },
          totalRevenuePaise: { $sum: '$items.subtotalPaise' }
        }
      },
      { $sort: { totalQuantity: -1 } },
      { $limit: 5 }
    ]),
    Order.aggregate([
      { $match: { restaurantId, status: { $ne: 'REJECTED' } } },
      {
        $group: {
          _id: null,
          totalSalesPaise: { $sum: '$totalPaise' },
          completedOrdersCount: { $sum: 1 }
        }
      }
    ])
  ]);
  const recent = completed as unknown as OrderDoc[];
  const labels = new Map((await DiningTable.find({ _id: { $in: recent.map((order) => order.tableId) }, restaurantId }).select('_id label').lean()).map((table) => [String(table._id), table.label]));
  
  const revenueSummary = revenueAgg[0] || { totalSalesPaise: 0, completedOrdersCount: 0 };
  const topSellers = topItemsAgg.map((item) => ({
    menuItemId: String(item._id),
    name: item.name,
    totalQuantity: item.totalQuantity,
    totalRevenuePaise: item.totalRevenuePaise
  }));

  const canViewFinancials = req.staff?.role === 'owner' || Boolean(req.staff?.permissions?.canViewFinancials);

  res.json({
    metrics: {
      menuItems,
      activeTables,
      newOrders,
      preparingOrders,
      totalSalesPaise: canViewFinancials ? revenueSummary.totalSalesPaise : 0,
      totalOrdersCount: revenueSummary.completedOrdersCount,
      financialsHidden: !canViewFinancials
    },
    topSellers: canViewFinancials ? topSellers : topSellers.map((item) => ({ ...item, totalRevenuePaise: 0 })),
    recentlyCompleted: recent.map((order) => ({
      id: String(order._id),
      orderNumber: order.orderNumber,
      status: order.status,
      totalPaise: canViewFinancials ? order.totalPaise : 0,
      updatedAt: order.updatedAt,
      tableLabel: labels.get(String(order.tableId)) ?? 'Table'
    }))
  });
});

async function computeDayCloseReport(restaurantId: Types.ObjectId, dateParam: string) {
  const restaurant = await Restaurant.findById(restaurantId).select('name gstin gstPercentage');
  if (!restaurant) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found.');

  let targetDate = new Date();
  if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    const [y, m, d] = dateParam.split('-').map(Number);
    targetDate = new Date(Date.UTC(y!, m! - 1, d!));
  }

  const startOfDay = new Date(Date.UTC(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate(), 0, 0, 0, 0));
  const endOfDay = new Date(Date.UTC(targetDate.getUTCFullYear(), targetDate.getUTCMonth(), targetDate.getUTCDate(), 23, 59, 59, 999));

  const orders = await Order.find({
    restaurantId,
    $or: [
      { settledAt: { $gte: startOfDay, $lte: endOfDay } },
      { settledAt: null, createdAt: { $gte: startOfDay, $lte: endOfDay } }
    ]
  }).sort({ createdAt: -1 }) as unknown as OrderDoc[];

  const tableLabels = new Map(
    (await DiningTable.find({ _id: { $in: orders.map((o) => o.tableId) }, restaurantId }).select('_id label').lean())
      .map((t) => [String(t._id), t.label])
  );

  let grossSalesPaise = 0;
  let totalDiscountsPaise = 0;
  let netSalesPaise = 0;
  let paidOrders = 0;
  let unpaidOrders = 0;
  let rejectedOrders = 0;
  let totalItemsSold = 0;

  const tenders = {
    cashPaise: 0,
    upiPaise: 0,
    cardPaise: 0,
    roomChargePaise: 0,
    otherPaise: 0,
    unpaidPaise: 0
  };

  const voidedOrders: Array<{
    id: string;
    orderNumber: string;
    tableLabel: string;
    totalPaise: number;
    rejectionReason: string;
    rejectedByName: string;
    rejectedAt: string;
    createdAt: string;
  }> = [];

  const settledOrdersList: Array<{
    id: string;
    orderNumber: string;
    tableLabel: string;
    totalPaise: number;
    discountPaise: number;
    finalPaidPaise: number;
    paymentStatus: string;
    paymentMethod: string | null;
    roomNumber?: string;
    settledAt: string | null;
    createdAt: string;
  }> = [];

  for (const o of orders) {
    if (o.status === 'REJECTED') {
      rejectedOrders += 1;
      voidedOrders.push({
        id: String(o._id),
        orderNumber: o.orderNumber,
        tableLabel: tableLabels.get(String(o.tableId)) ?? 'Table',
        totalPaise: o.totalPaise,
        rejectionReason: o.rejectionReason || 'No reason recorded',
        rejectedByName: o.rejectedByName || 'Staff',
        rejectedAt: (o.rejectedAt ?? o.updatedAt).toISOString(),
        createdAt: o.createdAt.toISOString()
      });
      continue;
    }

    const itemsCount = o.items.reduce((acc, it) => acc + it.quantity, 0);
    totalItemsSold += itemsCount;

    if (o.paymentStatus === 'PAID') {
      paidOrders += 1;
      grossSalesPaise += o.totalPaise;
      const discount = o.discountPaise || 0;
      totalDiscountsPaise += discount;
      const paid = o.finalPaidPaise ?? Math.max(0, o.totalPaise - discount);
      netSalesPaise += paid;

      const method = o.paymentMethod || 'OTHER';
      if (method === 'CASH') tenders.cashPaise += paid;
      else if (method === 'UPI') tenders.upiPaise += paid;
      else if (method === 'CARD') tenders.cardPaise += paid;
      else if (method === 'ROOM_CHARGE') tenders.roomChargePaise += paid;
      else tenders.otherPaise += paid;

      settledOrdersList.push({
        id: String(o._id),
        orderNumber: o.orderNumber,
        tableLabel: tableLabels.get(String(o.tableId)) ?? 'Table',
        totalPaise: o.totalPaise,
        discountPaise: discount,
        finalPaidPaise: paid,
        paymentStatus: 'PAID',
        paymentMethod: o.paymentMethod ?? 'OTHER',
        ...(o.roomNumber ? { roomNumber: o.roomNumber } : {}),
        settledAt: o.settledAt ? o.settledAt.toISOString() : o.updatedAt.toISOString(),
        createdAt: o.createdAt.toISOString()
      });
    } else {
      unpaidOrders += 1;
      tenders.unpaidPaise += o.totalPaise;
      settledOrdersList.push({
        id: String(o._id),
        orderNumber: o.orderNumber,
        tableLabel: tableLabels.get(String(o.tableId)) ?? 'Table',
        totalPaise: o.totalPaise,
        discountPaise: 0,
        finalPaidPaise: 0,
        paymentStatus: 'UNPAID',
        paymentMethod: null,
        settledAt: null,
        createdAt: o.createdAt.toISOString()
      });
    }
  }

  const gstPercentage = restaurant.gstPercentage ?? 5;
  const taxableAmountPaise = gstPercentage > 0
    ? Math.round((netSalesPaise * 100) / (100 + gstPercentage))
    : netSalesPaise;
  const totalGstPaise = netSalesPaise - taxableAmountPaise;
  const cgstPaise = Math.round(totalGstPaise / 2);
  const sgstPaise = totalGstPaise - cgstPaise;
  const averageOrderValuePaise = paidOrders > 0 ? Math.round(netSalesPaise / paidOrders) : 0;

  const reportDate = startOfDay.toISOString().slice(0, 10);
  const movements = await CashMovement.find({ restaurantId, date: reportDate }).sort({ createdAt: 1 }).lean();
  let openingFloatPaise = 0;
  let payInPaise = 0;
  let payOutPaise = 0;
  let safeDropPaise = 0;
  for (const mv of movements) {
    if (mv.type === 'OPENING_FLOAT') openingFloatPaise += mv.amountPaise;
    else if (mv.type === 'PAY_IN') payInPaise += mv.amountPaise;
    else if (mv.type === 'PAY_OUT') payOutPaise += mv.amountPaise;
    else if (mv.type === 'SAFE_DROP') safeDropPaise += mv.amountPaise;
  }
  const expectedDrawerCashPaise = openingFloatPaise + tenders.cashPaise + payInPaise - payOutPaise - safeDropPaise;

  return {
    date: reportDate,
    restaurantName: restaurant.name,
    gstin: restaurant.gstin || '',
    gstPercentage,
    grossSalesPaise,
    totalDiscountsPaise,
    netSalesPaise,
    taxableAmountPaise,
    cgstPaise,
    sgstPaise,
    tenders,
    cashDrawer: {
      openingFloatPaise,
      payInPaise,
      payOutPaise,
      safeDropPaise,
      expectedDrawerCashPaise
    },
    cashMovements: movements.map((m) => ({
      id: String(m._id),
      type: m.type,
      amountPaise: m.amountPaise,
      reason: m.reason,
      recordedByName: m.recordedByName,
      createdAt: m.createdAt.toISOString()
    })),
    voidedOrders,
    orderCounts: {
      totalOrders: paidOrders + unpaidOrders,
      paidOrders,
      unpaidOrders,
      rejectedOrders,
      totalItemsSold,
      averageOrderValuePaise
    },
    settledOrders: settledOrdersList
  };
}

const cashMovementSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  type: z.enum(cashMovementTypes),
  amountPaise: z.number().int().min(1).max(100000000),
  reason: z.string().trim().min(2).max(200)
});

restaurantRouter.post('/day-close/cash-movements', requireAnyPermission('canCloseRegister', 'canViewFinancials'), async (req, res) => {
  const parsed = cashMovementSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Enter a valid cash drawer entry.');

  const date = parsed.data.date || new Date().toISOString().slice(0, 10);
  const movement = await CashMovement.create({
    restaurantId: req.staff!.restaurantId,
    date,
    type: parsed.data.type,
    amountPaise: parsed.data.amountPaise,
    reason: parsed.data.reason,
    recordedByUserId: req.staff!.id,
    recordedByName: req.staff!.name
  });

  res.status(201).json({
    movement: {
      id: String(movement._id),
      date: movement.date,
      type: movement.type,
      amountPaise: movement.amountPaise,
      reason: movement.reason,
      recordedByName: movement.recordedByName,
      createdAt: movement.createdAt.toISOString()
    }
  });
});

restaurantRouter.get('/day-close', requireAnyPermission('canCloseRegister', 'canViewFinancials'), async (req, res) => {
  const dateParam = typeof req.query.date === 'string' ? req.query.date : '';
  const report = await computeDayCloseReport(req.staff!.restaurantId, dateParam);
  res.json({ report });
});

restaurantRouter.get('/day-close/tally-xml', requireAnyPermission('canCloseRegister', 'canViewFinancials'), async (req, res) => {
  const dateParam = typeof req.query.date === 'string' ? req.query.date : '';
  const report = await computeDayCloseReport(req.staff!.restaurantId, dateParam);
  if (report.netSalesPaise <= 0) {
    throw new AppError(400, 'NO_PAID_SALES', 'No paid sales to export to Tally XML for this date.');
  }

  const xml = buildTallyDayCloseXml({
    date: report.date,
    restaurantName: report.restaurantName,
    gstin: report.gstin,
    gstPercentage: report.gstPercentage,
    netSalesPaise: report.netSalesPaise,
    taxableAmountPaise: report.taxableAmountPaise,
    cgstPaise: report.cgstPaise,
    sgstPaise: report.sgstPaise,
    paidOrders: report.orderCounts.paidOrders,
    tenders: report.tenders
  });

  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="mesa-tally-${report.date}.xml"`);
  res.send(xml);
});

const settingsSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  logoUrl: z.string().trim().max(2048).refine((value) => !value || value.startsWith('/uploads/') || /^https:\/\//i.test(value), 'Use an HTTPS URL or uploaded image').optional(),
  brandColor: z.string().trim().regex(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/, 'Provide a valid hex color code (e.g. #315b43)').optional(),
  bannerUrl: z.string().trim().max(2048).refine((value) => !value || value.startsWith('/uploads/') || /^https:\/\//i.test(value), 'Use an HTTPS URL or uploaded image').optional(),
  welcomeTagline: z.string().trim().max(200).optional(),
  address: z.string().trim().max(300).optional(),
  contactPhone: z.string().trim().max(30).optional(),
  contactEmail: z.union([z.literal(''), z.email().trim().toLowerCase()]).optional(),
  gstin: z.string().trim().max(15).optional(),
  gstPercentage: z.number().min(0).max(28).optional(),
  upiId: z.string().trim().max(100).optional(),
  requireCustomerOtp: z.boolean().optional(),
  googleReviewUrl: z.string().trim().max(2048).optional(),
  upiPaymentsEnabled: z.boolean().optional(),
  paymentGateway: z.enum(['direct_upi', 'razorpay', 'cashfree', 'paytm', 'custom']).optional(),
  gatewayEnvironment: z.enum(['sandbox', 'production']).optional(),
  gatewayWebsiteName: z.string().trim().min(1).max(40).optional(),
  gatewayKeyId: z.string().trim().max(200).optional(),
  gatewayKeySecret: z.string().trim().max(200).optional(),
  webhookSecret: z.string().trim().max(200).optional(),
  enableDishReviews: z.boolean().optional(),
  showNutritionOnMenu: z.boolean().optional(),
  showServingSizeOnMenu: z.boolean().optional(),
  inventoryMode: z.enum(inventoryModes).optional(),
  defaultLanguage: z.enum(['en', 'hi', 'mr']).optional()
}).strict();

function safeSettingsResponse(restaurant: Record<string, unknown>) {
  const paymentCredentialsConfigured = Boolean(restaurant.gatewayKeyId && restaurant.gatewayKeySecret);
  const webhookSecretConfigured = Boolean(restaurant.webhookSecret);
  delete restaurant.gatewayKeySecret;
  delete restaurant.webhookSecret;
  const callbackPath = restaurant.paymentGateway === 'paytm' ? '/api/webhooks/paytm' : '/api/webhooks/payment';
  return {
    restaurant: {
      ...restaurant,
      inventoryMode: restaurant.inventoryMode ?? 'SMART_ADVISORY',
      paymentCredentialsConfigured,
      webhookSecretConfigured,
      paymentCallbackUrl: `${env.PUBLIC_APP_URL.replace(/\/$/, '')}${callbackPath}`
    }
  };
}

restaurantRouter.get('/settings', async (req, res) => {
  const restaurant = await Restaurant.findById(req.staff!.restaurantId)
    .select('name slug description logoUrl brandColor bannerUrl welcomeTagline address contactPhone contactEmail gstin gstPercentage upiId requireCustomerOtp googleReviewUrl upiPaymentsEnabled paymentGateway gatewayEnvironment gatewayWebsiteName gatewayKeyId gatewayKeySecret webhookSecret enableDishReviews showNutritionOnMenu showServingSizeOnMenu defaultLanguage inventoryMode active')
    .lean() as (Record<string, unknown> | null);
  if (!restaurant) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found.');
  res.json(safeSettingsResponse(restaurant));
});
restaurantRouter.patch('/settings', requireRoles('owner'), async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) throw new AppError(400, 'INVALID_INPUT', parsed.success ? 'Provide at least one setting.' : parsed.error.issues[0]?.message ?? 'Invalid settings.');
  const current = await Restaurant.findById(req.staff!.restaurantId).select('paymentGateway gatewayEnvironment gatewayWebsiteName gatewayKeyId gatewayKeySecret webhookSecret upiPaymentsEnabled');
  if (!current) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found.');
  const nextGateway = parsed.data.paymentGateway ?? current.paymentGateway;
  const nextGatewayEnvironment = parsed.data.gatewayEnvironment ?? current.gatewayEnvironment ?? 'sandbox';
  const willEnableUpi = parsed.data.upiPaymentsEnabled ?? current.upiPaymentsEnabled ?? false;
  if (willEnableUpi) {
    if (!['razorpay', 'cashfree', 'paytm'].includes(nextGateway || '')) {
      throw new AppError(400, 'PAYMENT_PROVIDER_UNSUPPORTED', 'Choose Paytm, Razorpay, or Cashfree for payment verification.');
    }
    const keyId = parsed.data.gatewayKeyId ?? current.gatewayKeyId;
    const keySecret = parsed.data.gatewayKeySecret || current.gatewayKeySecret;
    const webhookSecret = parsed.data.webhookSecret || current.webhookSecret;
    const websiteName = parsed.data.gatewayWebsiteName ?? current.gatewayWebsiteName;
    if (!keyId || !keySecret || (nextGateway === 'paytm' && !websiteName) || (nextGateway !== 'paytm' && !webhookSecret)) {
      throw new AppError(400, 'PAYMENT_CONFIGURATION_INCOMPLETE', 'Add the provider ID and secret. Razorpay and Cashfree also need their webhook signing secret.');
    }
    if (nextGateway === 'paytm' && nextGatewayEnvironment === 'production' && websiteName === 'WEBSTAGING') {
      throw new AppError(400, 'PAYMENT_CONFIGURATION_INCOMPLETE', 'Enter the production website name shown in your Paytm dashboard.');
    }
  }
  // Blank secret inputs mean "keep the existing secret"; credentials are never echoed back.
  const updates = { ...parsed.data };
  if (!updates.gatewayKeySecret) delete updates.gatewayKeySecret;
  if (!updates.webhookSecret) delete updates.webhookSecret;
  const restaurant = await Restaurant.findByIdAndUpdate(req.staff!.restaurantId, updates, { returnDocument: 'after', runValidators: true })
    .select('name slug description logoUrl brandColor bannerUrl welcomeTagline address contactPhone contactEmail gstin gstPercentage upiId requireCustomerOtp googleReviewUrl upiPaymentsEnabled paymentGateway gatewayEnvironment gatewayWebsiteName gatewayKeyId gatewayKeySecret webhookSecret enableDishReviews showNutritionOnMenu showServingSizeOnMenu defaultLanguage inventoryMode active')
    .lean() as (Record<string, unknown> | null);
  if (!restaurant) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found.');
  res.json(safeSettingsResponse(restaurant));
});

restaurantRouter.post('/logo', requireRoles('owner'), upload.fields([{ name: 'logo', maxCount: 1 }, { name: 'image', maxCount: 1 }]), async (req, res) => {
  const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
  const file = files?.logo?.[0] || files?.image?.[0];
  if (!file) throw new AppError(400, 'IMAGE_REQUIRED', 'Choose an image file to upload.');
  const logoUrl = await saveMenuImage(file.buffer);
  const restaurant = await Restaurant.findByIdAndUpdate(
    req.staff!.restaurantId,
    { logoUrl },
    { returnDocument: 'after' }
  ).select('name slug description logoUrl brandColor bannerUrl welcomeTagline address contactPhone contactEmail active');
  if (!restaurant) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found.');
  res.json({ restaurant, logoUrl });
});

restaurantRouter.post('/banner', requireRoles('owner'), upload.fields([{ name: 'banner', maxCount: 1 }, { name: 'image', maxCount: 1 }]), async (req, res) => {
  const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
  const file = files?.banner?.[0] || files?.image?.[0];
  if (!file) throw new AppError(400, 'IMAGE_REQUIRED', 'Choose an image file to upload.');
  const bannerUrl = await saveMenuImage(file.buffer);
  const restaurant = await Restaurant.findByIdAndUpdate(
    req.staff!.restaurantId,
    { bannerUrl },
    { returnDocument: 'after' }
  ).select('name slug description logoUrl brandColor bannerUrl welcomeTagline address contactPhone contactEmail active');
  if (!restaurant) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found.');
  res.json({ restaurant, bannerUrl });
});

restaurantRouter.get('/service-requests', async (req, res) => {
  const filter = tenantFilter(req.staff!.restaurantId, { status: 'PENDING' });
  const size = 30;
  const [rows, pendingCount] = await Promise.all([
    ServiceRequest.find({ ...filter, ...queueCursorFilter(req.query.cursor, 1) })
      .sort({ createdAt: 1, _id: 1 }).limit(size + 1).lean(),
    ServiceRequest.countDocuments(filter)
  ]);
  const { items: requests, nextCursor } = queuePage(rows, size);
  const tables = new Map(
    (await DiningTable.find({ _id: { $in: requests.map((r) => r.tableId) }, restaurantId: req.staff!.restaurantId }).select('_id label').lean())
      .map((t) => [String(t._id), t.label])
  );
  res.json({
    nextCursor,
    pendingCount,
    requests: requests.map((r) => ({
      id: String(r._id),
      type: r.type,
      tableLabel: tables.get(String(r.tableId)) ?? 'Table',
      notes: r.notes,
      createdAt: r.createdAt
    }))
  });
});

restaurantRouter.patch('/service-requests/:id/resolve', async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid request identifier.');
  const request = await ServiceRequest.findOneAndUpdate(
    tenantFilter(req.staff!.restaurantId, { _id: req.params.id }),
    { $set: { status: 'RESOLVED', resolvedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!request) throw new AppError(404, 'NOT_FOUND', 'Service request not found.');
  getOrderSocket()?.to(`restaurant:${req.staff!.restaurantId}`).emit('service-request:resolved', { id: String(request._id) });
  res.json({ success: true, id: String(request._id) });
});

export const tablesRouter = Router();
tablesRouter.use(requireStaff);

tablesRouter.get('/live-status', async (req, res) => {
  const restaurantId = req.staff!.restaurantId;

  const alertSettings = await Restaurant.findById(restaurantId).select('operationalAlertTimings').lean();
  const clearingThreshold = readAlertTimings(alertSettings?.operationalAlertTimings).clearing[2];
  // 1. Fetch all tables
  const tables = await DiningTable.find(tenantFilter(restaurantId))
    .sort({ label: 1, createdAt: 1 })
    .select('-qrToken')
    .lean();

  const tableIds = tables.map((t) => t._id);

  // 2. Fetch active assistance requests (PENDING)
  const pendingRequests = await ServiceRequest.find({
    restaurantId,
    tableId: { $in: tableIds },
    status: 'PENDING'
  }).sort({ createdAt: -1 }).lean();

  const requestByTable = new Map<string, { id: string; type: string; notes?: string; createdAt: Date }>();
  for (const reqItem of pendingRequests) {
    const tid = String(reqItem.tableId);
    if (!requestByTable.has(tid)) {
      requestByTable.set(tid, {
        id: String(reqItem._id),
        type: reqItem.type,
        notes: reqItem.notes,
        createdAt: reqItem.createdAt
      });
    }
  }

  // 3. Fetch active orders (NEW, ACCEPTED, PREPARING, READY) & active customer occupancy
  const now = new Date();
  const [activeOrders, activeSessionCounts] = await Promise.all([
    Order.find({
      restaurantId,
      tableId: { $in: tableIds },
      status: { $in: ['NEW', 'ACCEPTED', 'PREPARING', 'READY'] }
    }).sort({ createdAt: -1 }).lean(),
    CustomerSession.aggregate<{ _id: Types.ObjectId; count: number }>([
      {
        $match: {
          restaurantId: new Types.ObjectId(String(restaurantId)),
          tableId: { $in: tableIds },
          revokedAt: null,
          expiresAt: { $gt: now }
        }
      },
      { $group: { _id: '$tableId', count: { $sum: 1 } } }
    ])
  ]);

  const occupancyByTable = new Map<string, number>(
    activeSessionCounts.map((entry) => [String(entry._id), entry.count])
  );

  const ordersByTable = new Map<string, typeof activeOrders>();
  for (const ord of activeOrders) {
    const tid = String(ord.tableId);
    if (!ordersByTable.has(tid)) {
      ordersByTable.set(tid, []);
    }
    ordersByTable.get(tid)!.push(ord);
  }

  // 4. Construct live status summary per table (natural numeric sort: Table 1, Table 2, ..., Table 10)
  const sortedTables = [...tables].sort((a, b) =>
    a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' })
  );

  const tableStatuses = sortedTables.map((table) => {
    const tid = String(table._id);
    const pendingRequest = requestByTable.get(tid);
    const tableOrders = ordersByTable.get(tid) || [];
    const activeGuestsCount = occupancyByTable.get(tid) ?? 0;

    // Derive status
    let state: 'VACANT' | 'NEEDS_CLEARING' | 'SEATED' | 'PREPARING' | 'READY' | 'HELP_NEEDED' | 'BILL_REQUESTED' = 'VACANT';

    if (pendingRequest?.type === 'BILL') {
      state = 'BILL_REQUESTED';
    } else if (pendingRequest) {
      state = 'HELP_NEEDED';
    } else if (tableOrders.some((o) => o.status === 'READY')) {
      state = 'READY';
    } else if (tableOrders.some((o) => ['ACCEPTED', 'PREPARING'].includes(o.status))) {
      state = 'PREPARING';
    } else if (tableOrders.some((o) => o.status === 'NEW') || activeGuestsCount > 0) {
      state = 'SEATED';
    } else if (table.needsClearing) {
      state = 'NEEDS_CLEARING';
    }

    const totalActiveBillPaise = tableOrders.reduce((sum, o) => sum + o.totalPaise, 0);
    const clearingNeededAt = table.clearingNeededAt ?? null;
    const clearingWaitMinutes = table.needsClearing && clearingNeededAt
      ? Math.max(0, Math.floor((Date.now() - new Date(clearingNeededAt).getTime()) / 60_000))
      : 0;

    return {
      id: String(table._id),
      label: table.label,
      capacity: table.capacity ?? null,
      activeGuestsCount,
      active: table.active,
      needsClearing: Boolean(table.needsClearing),
      clearingNeededAt,
      clearingWaitMinutes,
      isOverdueClearing: Boolean(table.needsClearing && clearingWaitMinutes >= clearingThreshold),
      avgTurnaroundMinutes: table.avgTurnaroundMinutes ?? null,
      state,
      pendingRequest: pendingRequest ? {
        id: pendingRequest.id,
        type: pendingRequest.type,
        notes: pendingRequest.notes,
        createdAt: pendingRequest.createdAt
      } : null,
      orders: tableOrders.map((o) => ({
        id: String(o._id),
        orderNumber: o.orderNumber,
        status: o.status,
        totalPaise: o.totalPaise,
        items: o.items.map((i) => ({ name: i.name, quantity: i.quantity, subtotalPaise: i.subtotalPaise })),
        createdAt: o.createdAt
      })),
      totalBillPaise: totalActiveBillPaise
    };
  });

  res.json({ tables: tableStatuses });
});

const tableCapacitySchema = z.number().int().min(1).max(50).nullable().optional();

tablesRouter.get('/', async (req, res) => {
  const tables = await DiningTable.find(tenantFilter(req.staff!.restaurantId)).select('-qrToken').lean();
  tables.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }));
  res.json({ tables });
});
tablesRouter.post('/', requireRoles('owner', 'manager', 'staff'), async (req, res) => {
  const parsed = z.object({
    label: labelSchema,
    capacity: tableCapacitySchema,
    tableType: z.enum(['DINE_IN', 'ROOM']).optional().default('DINE_IN'),
    roomNumber: z.string().trim().max(20).optional().default('')
  }).strict().safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Enter a table label.');
  const table = await DiningTable.create({
    restaurantId: req.staff!.restaurantId,
    label: parsed.data.label,
    tableType: parsed.data.tableType,
    roomNumber: parsed.data.roomNumber,
    capacity: parsed.data.capacity ?? null,
    qrToken: randomBytes(24).toString('base64url')
  });
  res.status(201).json({
    table: {
      id: table.id,
      label: table.label,
      tableType: table.tableType ?? 'DINE_IN',
      roomNumber: table.roomNumber ?? '',
      capacity: table.capacity ?? null,
      active: table.active,
      createdAt: table.createdAt
    }
  });
});
tablesRouter.patch('/:id', requireRoles('owner', 'manager', 'staff'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid table identifier.');
  const parsed = z.object({
    label: labelSchema.optional(),
    active: z.boolean().optional(),
    capacity: tableCapacitySchema,
    tableType: z.enum(['DINE_IN', 'ROOM']).optional(),
    roomNumber: z.string().trim().max(20).optional()
  }).strict().safeParse(req.body);
  if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) throw new AppError(400, 'INVALID_INPUT', 'Provide a valid table label, capacity, or active state.');
  const table = await DiningTable.findOneAndUpdate(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }), parsed.data, { returnDocument: 'after', runValidators: true }).select('-qrToken');
  if (!table) throw new AppError(404, 'NOT_FOUND', 'Table not found.');
  res.json({ table });
});
tablesRouter.delete('/:id', requireRoles('owner', 'manager', 'staff'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid table identifier.');
  const table = await DiningTable.findOneAndUpdate(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }), { active: false }, { returnDocument: 'after', runValidators: true }).select('-qrToken');
  if (!table) throw new AppError(404, 'NOT_FOUND', 'Table not found.');
  res.status(204).end();
});
tablesRouter.post('/:id/vacate', async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid table identifier.');
  const table = await DiningTable.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }));
  if (!table) throw new AppError(404, 'NOT_FOUND', 'Table not found.');

  // 1. Learn dining turnaround time (EMA) from earliest order in this sitting
  const now = new Date();
  const earliestVisitOrder = await Order.findOne(
    buildCurrentVisitOrderFilter(req.staff!.restaurantId, table)
  ).sort({ createdAt: 1 }).select('createdAt').lean();

  let turnaroundUpdate: { avgTurnaroundMinutes?: number; turnaroundSampleCount?: number } = {};
  if (earliestVisitOrder) {
    const durationMins = (now.getTime() - new Date(earliestVisitOrder.createdAt).getTime()) / 60_000;
    if (durationMins >= 5 && durationMins <= 360) {
      const prevSamples = table.turnaroundSampleCount ?? 0;
      const prevAvg = table.avgTurnaroundMinutes ?? durationMins;
      const nextAvg = prevSamples === 0
        ? Math.round(durationMins)
        : Math.round((prevAvg * 0.75) + (durationMins * 0.25));
      turnaroundUpdate = {
        avgTurnaroundMinutes: Math.min(600, Math.max(1, nextAvg)),
        turnaroundSampleCount: prevSamples + 1
      };
    }
  }

  // 2. Atomically mark table clean, rotate visitId, bump stateVersion, and reset Table PIN defense
  const vacatedTable = await DiningTable.findOneAndUpdate(
    tenantFilter(req.staff!.restaurantId, { _id: table._id }),
    {
      $set: {
        needsClearing: false,
        clearingNeededAt: null,
        clearedAt: now,
        clearedBy: req.staff!.id as unknown as import('mongoose').Types.ObjectId,
        currentPin: null,
        currentPinExpiresAt: null,
        currentVisitId: randomUUID(),
        ...turnaroundUpdate
      },
      $inc: { stateVersion: 1 }
    },
    { returnDocument: 'after' }
  );
  if (!vacatedTable) throw new AppError(404, 'NOT_FOUND', 'Table not found.');

  // 2. Revoke all active customer sessions for this table
  await CustomerSession.updateMany(
    { tableId: table._id, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );

  // 3. Clear all shared table carts and separate tabs
  await TableCart.deleteMany({ tableId: table._id });

  // 4. Resolve any outstanding service requests for this table
  await ServiceRequest.updateMany(
    { tableId: table._id, status: 'PENDING' },
    { $set: { status: 'RESOLVED', resolvedAt: new Date() } }
  );

  // 5. Broadcast real-time socket events
  const socket = getOrderSocket();
  socket?.to(`table:${table._id}`).emit('table:vacated', {
    tableId: String(table._id),
    tableLabel: table.label,
    message: 'This dining visit has been completed. The table is now clear.'
  });
  socket?.to(`restaurant:${req.staff!.restaurantId}`).emit('table:vacated', {
    tableId: String(table._id),
    tableLabel: table.label,
    clearedAt: vacatedTable.clearedAt
  });
  setTimeout(() => {
    socket?.in(`table:${table._id}`).disconnectSockets(true);
  }, 50).unref?.();

  res.json({
    success: true,
    table: {
      id: String(table._id),
      label: table.label,
      state: 'VACANT',
      needsClearing: false
    }
  });
});
tablesRouter.post('/:id/mark-clearing', async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid table identifier.');
  const existing = await DiningTable.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }))
    .select('_id label currentVisitId clearedAt needsClearing stateVersion')
    .lean();
  if (!existing) throw new AppError(404, 'NOT_FOUND', 'Table not found.');

  const eligibility = await evaluateTableClearingEligibility(req.staff!.restaurantId, existing);
  if (!eligibility.eligible) {
    throw new AppError(409, 'TABLE_NOT_ELIGIBLE_FOR_CLEARING', 'Cannot mark table for clearing while orders in the current visit are active or unpaid.');
  }

  const casFilter: Record<string, unknown> = {
    ...tenantFilter(req.staff!.restaurantId, { _id: existing._id }),
    ...(existing.currentVisitId !== undefined ? { currentVisitId: existing.currentVisitId } : {}),
    ...(typeof existing.stateVersion === 'number'
      ? { stateVersion: existing.stateVersion }
      : { $or: [{ stateVersion: 0 }, { stateVersion: { $exists: false } }] })
  };
  const table = await DiningTable.findOneAndUpdate(
    casFilter,
    { $set: { needsClearing: true, clearingNeededAt: new Date() }, $inc: { stateVersion: 1 } },
    { returnDocument: 'after' }
  );
  if (!table) throw new AppError(409, 'TABLE_STATE_CHANGED', 'Table state changed concurrently. Refresh and try again.');

  const socket = getOrderSocket();
  socket?.to(`restaurant:${req.staff!.restaurantId}`).emit('table:clearing_needed', {
    tableId: String(table._id),
    tableLabel: table.label,
    needsClearing: true
  });

  res.json({
    success: true,
    table: {
      id: String(table._id),
      label: table.label,
      state: 'NEEDS_CLEARING',
      needsClearing: true
    }
  });
});
export function resolvePublicAppUrl(req: import('express').Request): string {
  const host = req.get('host');
  if (host) {
    if (host.startsWith('projectqr-preview.') || host.startsWith('mesa-preview.')) {
      return 'https://trymesa.onrender.com';
    }
    const proto = req.get('x-forwarded-proto') || (req.secure ? 'https' : 'http');
    return `${proto}://${host}`;
  }
  return env.PUBLIC_APP_URL.replace(/\/$/, '');
}

tablesRouter.post('/:id/qr', requireRoles('owner', 'manager', 'staff'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid table identifier.');
  const table = await DiningTable.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }));
  if (!table) throw new AppError(404, 'NOT_FOUND', 'Table not found.');
  const restaurant = await Restaurant.findById(req.staff!.restaurantId).select('name brandColor logoUrl welcomeTagline');
  if (!restaurant) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found.');
  const baseUrl = resolvePublicAppUrl(req);
  const url = `${baseUrl}/order/${table.qrToken}`;
  const brandDark = restaurant.brandColor && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(restaurant.brandColor)
    ? restaurant.brandColor
    : '#171714';
  const dataUrl = await QRCode.toDataURL(url, {
    width: 640,
    margin: 2,
    errorCorrectionLevel: 'H',
    color: { dark: brandDark, light: '#FFFFFF' }
  });
  res.json({
    qrCode: dataUrl,
    url,
    restaurantName: restaurant.name,
    tableLabel: table.label,
    brandColor: brandDark,
    logoUrl: restaurant.logoUrl || '',
    welcomeTagline: restaurant.welcomeTagline || ''
  });
});

const permissionSchema = z.object({
  canViewFinancials: z.boolean().optional(),
  canEditMenu: z.boolean().optional(),
  canManageStock: z.boolean().optional(),
  canSettleBills: z.boolean().optional(),
  canPunchOrders: z.boolean().optional(),
  canManageReviews: z.boolean().optional(),
  canCloseRegister: z.boolean().optional()
});

export const staffRouter = Router();
staffRouter.use(requireStaff, requireRoles('owner'));

staffRouter.get('/', async (req, res) => {
  const users = await User.find(tenantFilter(req.staff!.restaurantId))
    .select('name email phone role permissions active createdAt')
    .sort({ createdAt: 1 })
    .lean();
  res.json({
    users: users.map((u) => ({
      ...u,
      id: String(u._id),
      permissions: (u.permissions && Object.keys(u.permissions).length > 0)
        ? u.permissions
        : getDefaultPermissions(u.role as UserRole)
    }))
  });
});

staffRouter.post('/', async (req, res) => {
  const parsed = z.object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100, 'Name cannot exceed 100 characters'),
    email: z.union([z.literal(''), z.string().email('Please enter a valid email address').trim().toLowerCase()]).optional(),
    phone: z.union([z.literal(''), phoneSchema]).optional(),
    password: z.string().min(8, 'Password must be at least 8 characters').refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes'),
    role: z.preprocess(
      (val) => typeof val === 'string' ? val.trim().toLowerCase() : val,
      z.enum(['manager', 'cashier', 'waiter', 'kitchen', 'staff'], { message: "Role must be 'manager', 'cashier', 'waiter', 'kitchen', or 'staff'" })
    ),
    permissions: permissionSchema.optional()
  }).safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Check the staff details.');

  const cleanEmail = parsed.data.email?.trim() ? parsed.data.email.trim().toLowerCase() : undefined;
  const cleanPhone = parsed.data.phone?.trim() ? parsed.data.phone.trim() : undefined;
  if (!cleanEmail && !cleanPhone) {
    throw new AppError(400, 'INVALID_INPUT', 'Provide at least an email address or a mobile number for the staff member.');
  }

  if (cleanEmail && await User.exists({ email: cleanEmail })) {
    throw new AppError(409, 'EMAIL_IN_USE', 'An account with that email already exists.');
  }
  if (cleanPhone && await User.exists({ phone: cleanPhone })) {
    throw new AppError(409, 'PHONE_IN_USE', 'An account with that mobile number already exists.');
  }

  const role = parsed.data.role as UserRole;
  const permissions = {
    ...getDefaultPermissions(role),
    ...(parsed.data.permissions || {})
  };

  const user = await User.create({
    restaurantId: req.staff!.restaurantId,
    name: parsed.data.name,
    ...(cleanEmail ? { email: cleanEmail } : {}),
    ...(cleanPhone ? { phone: cleanPhone } : {}),
    passwordHash: await hashPassword(parsed.data.password),
    role,
    permissions
  });

  res.status(201).json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email ?? '',
      phone: user.phone ?? '',
      role: user.role,
      permissions: user.permissions,
      active: user.active,
      createdAt: user.createdAt
    }
  });
});

staffRouter.patch('/:id', async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid staff account identifier.');
  const parsed = z.object({
    active: z.boolean().optional(),
    name: z.string().trim().min(2).max(100).optional(),
    role: z.enum(['manager', 'cashier', 'waiter', 'kitchen', 'staff']).optional(),
    permissions: permissionSchema.optional()
  }).safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Check staff updates.');

  const existing = await User.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id, role: { $ne: 'owner' } }));
  if (!existing) throw new AppError(404, 'NOT_FOUND', 'Staff account not found or cannot be modified.');

  if (parsed.data.name !== undefined) existing.name = parsed.data.name;
  if (parsed.data.active !== undefined) existing.active = parsed.data.active;
  if (parsed.data.role !== undefined) {
    existing.role = parsed.data.role as UserRole;
    if (!parsed.data.permissions) {
      existing.permissions = getDefaultPermissions(existing.role);
    }
  }
  if (parsed.data.permissions !== undefined) {
    existing.permissions = {
      ...(existing.permissions || getDefaultPermissions(existing.role)),
      ...parsed.data.permissions
    };
  }

  await existing.save();

  res.json({
    user: {
      id: String(existing._id),
      name: existing.name,
      email: existing.email,
      role: existing.role,
      permissions: existing.permissions,
      active: existing.active,
      createdAt: (existing as unknown as { createdAt: Date }).createdAt
    }
  });
});

staffRouter.delete('/:id', async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid staff account identifier.');
  const user = await User.findOneAndDelete(tenantFilter(req.staff!.restaurantId, { _id: req.params.id, role: { $ne: 'owner' } }));
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Staff account not found or cannot be deleted.');
  res.json({ success: true, message: 'Staff account removed successfully.' });
});
