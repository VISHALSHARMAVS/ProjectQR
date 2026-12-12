import type { NextFunction, Request, Response } from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { requireRoles, requireStaff } from '../middleware/auth.js';
import {
  ExternalPosMapping,
  PosIntegration,
  PosWebhookOutbox,
  posProviders,
  type PosProvider
} from '../models/LivingAndPos.js';
import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
import { AppError } from '../utils/errors.js';
import { recordConsentedRecipePattern } from '../utils/livingCatalogLearner.js';
import { nextOrderStatus } from '../utils/orderRules.js';
import { deliverOutboxEntry, generatePosApiKey, hashPosApiKey } from '../utils/posConnect.js';
import { tenantFilter } from '../utils/tenant.js';
import { objectIdSchema } from '../utils/validation.js';

export const connectRouter = Router();

// ============================================================================
// Partner POS API Authentication (X-Mesa-Api-Key -> single restaurantId)
// ============================================================================
async function requirePartnerPosKey(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const rawKey = typeof req.headers['x-mesa-api-key'] === 'string' ? req.headers['x-mesa-api-key'].trim() : '';
  if (!rawKey || !rawKey.startsWith('mesa_pos_')) {
    return next(new AppError(401, 'POS_API_KEY_REQUIRED', 'Valid X-Mesa-Api-Key header is required.'));
  }
  const keyHash = hashPosApiKey(rawKey);
  const integration = await PosIntegration.findOne({ inboundApiKeyHash: keyHash, enabled: true }).lean();
  if (!integration) {
    return next(new AppError(401, 'INVALID_POS_API_KEY', 'POS API key is invalid or disabled.'));
  }
  (req as Request & { posIntegration?: typeof integration }).posIntegration = integration;
  next();
}

// ============================================================================
// 1. Staff Management Endpoints (Owner / Manager)
// ============================================================================
connectRouter.get('/pos', requireStaff, requireRoles('owner', 'manager'), async (req, res) => {
  const restaurantId = req.staff!.restaurantId;
  const [integrationDoc, mappings, outbox] = await Promise.all([
    PosIntegration.findOne({ restaurantId }).lean(),
    ExternalPosMapping.find({ restaurantId }).sort({ entityType: 1, externalId: 1 }).limit(300).lean(),
    PosWebhookOutbox.find({ restaurantId }).sort({ createdAt: -1 }).limit(30).lean()
  ]);

  res.json({
    integration: integrationDoc
      ? {
          provider: integrationDoc.provider,
          enabled: integrationDoc.enabled,
          webhookUrl: integrationDoc.webhookUrl,
          webhookSecretConfigured: Boolean(integrationDoc.webhookSecret),
          inboundApiKeyPrefix: integrationDoc.inboundApiKeyPrefix || ''
        }
      : {
          provider: 'generic_webhook',
          enabled: false,
          webhookUrl: '',
          webhookSecretConfigured: false,
          inboundApiKeyPrefix: ''
        },
    mappings,
    outbox
  });
});

const updatePosSchema = z.object({
  provider: z.enum(posProviders).default('generic_webhook'),
  enabled: z.boolean().default(false),
  webhookUrl: z.string().trim().max(500).refine((v) => v === '' || /^https?:\/\/.+/i.test(v), 'Webhook URL must start with http:// or https://').default(''),
  webhookSecret: z.string().trim().max(200).optional(),
  rotateApiKey: z.boolean().default(false)
}).strict();

connectRouter.put('/pos', requireStaff, requireRoles('owner', 'manager'), upsertPosHandler);
connectRouter.patch('/pos', requireStaff, requireRoles('owner', 'manager'), upsertPosHandler);

async function upsertPosHandler(req: Request, res: Response) {
  const parsed = updatePosSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid POS configuration.');

  const restaurantId = req.staff!.restaurantId;
  const existing = await PosIntegration.findOne({ restaurantId });

  let generatedRawKey: string | null = null;
  let keyHash = existing?.inboundApiKeyHash || '';
  let keyPrefix = existing?.inboundApiKeyPrefix || '';

  if (parsed.data.rotateApiKey || !keyHash) {
    const generated = generatePosApiKey();
    generatedRawKey = generated.rawKey;
    keyHash = generated.hash;
    keyPrefix = generated.prefix;
  }

  const updateFields: Record<string, unknown> = {
    provider: parsed.data.provider,
    enabled: parsed.data.enabled,
    webhookUrl: parsed.data.webhookUrl,
    inboundApiKeyHash: keyHash,
    inboundApiKeyPrefix: keyPrefix
  };
  if (parsed.data.webhookSecret) {
    updateFields.webhookSecret = parsed.data.webhookSecret;
  }

  const saved = await PosIntegration.findOneAndUpdate(
    { restaurantId },
    { $set: updateFields },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  res.json({
    integration: {
      provider: saved.provider,
      enabled: saved.enabled,
      webhookUrl: saved.webhookUrl,
      webhookSecretConfigured: Boolean(saved.webhookSecret),
      inboundApiKeyPrefix: saved.inboundApiKeyPrefix || ''
    },
    ...(generatedRawKey ? { newApiKey: generatedRawKey } : {})
  });
}

const mappingSchema = z.object({
  provider: z.enum(posProviders).default('generic_webhook'),
  entityType: z.enum(['MENU_ITEM', 'TABLE']),
  mesaId: objectIdSchema,
  externalId: z.string().trim().min(1).max(120),
  externalName: z.string().trim().max(120).default('')
}).strict();

connectRouter.post('/pos/mappings', requireStaff, requireRoles('owner', 'manager'), async (req, res) => {
  const parsed = mappingSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid POS mapping.');

  const mapping = await ExternalPosMapping.findOneAndUpdate(
    {
      restaurantId: req.staff!.restaurantId,
      provider: parsed.data.provider,
      entityType: parsed.data.entityType,
      mesaId: parsed.data.mesaId
    },
    {
      $set: {
        externalId: parsed.data.externalId,
        externalName: parsed.data.externalName
      }
    },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  res.status(201).json({ mapping });
});

connectRouter.delete('/pos/mappings/:id', requireStaff, requireRoles('owner', 'manager'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid mapping ID.');
  await ExternalPosMapping.deleteOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id }));
  res.status(204).end();
});

connectRouter.post('/pos/outbox/:id/retry', requireStaff, requireRoles('owner', 'manager'), async (req, res) => {
  if (!objectIdSchema.safeParse(req.params.id).success) throw new AppError(400, 'INVALID_ID', 'Invalid outbox ID.');
  const entry = await PosWebhookOutbox.findOne(tenantFilter(req.staff!.restaurantId, { _id: req.params.id })).lean();
  if (!entry) throw new AppError(404, 'NOT_FOUND', 'Outbox event not found.');
  const result = await deliverOutboxEntry(entry._id);
  res.json(result);
});

// ============================================================================
// 2. Phase 3: Living Recipe & Instruction Pattern Contribution (Opt-in)
// ============================================================================
const suggestPatternSchema = z.object({
  menuItemId: objectIdSchema,
  ingredientNames: z.array(z.string().trim().min(1).max(120)).min(1).max(50),
  instructions: z.string().trim().max(2000).default('')
}).strict();

connectRouter.post('/living/suggest', requireStaff, requireRoles('owner', 'manager'), async (req, res) => {
  const parsed = suggestPatternSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Provide menuItemId and ingredientNames.');
  const result = await recordConsentedRecipePattern({
    restaurantId: req.staff!.restaurantId,
    menuItemId: parsed.data.menuItemId,
    ingredientNames: parsed.data.ingredientNames,
    instructions: parsed.data.instructions
  });
  res.json(result);
});

// ============================================================================
// 3. Inbound Partner POS API (Authenticated via X-Mesa-Api-Key)
// ============================================================================
connectRouter.get('/partner/orders', requirePartnerPosKey, async (req, res) => {
  const integration = (req as Request & { posIntegration: { restaurantId: import('mongoose').Types.ObjectId; provider: PosProvider } }).posIntegration;
  const [orders, mappings] = await Promise.all([
    Order.find({ restaurantId: integration.restaurantId }).sort({ createdAt: -1 }).limit(50).lean(),
    ExternalPosMapping.find({ restaurantId: integration.restaurantId, provider: integration.provider }).lean()
  ]);
  const extMap = new Map(mappings.map((m) => [String(m.mesaId), m.externalId]));

  res.json({
    orders: orders.map((o) => ({
      mesaOrderId: String(o._id),
      orderNumber: o.orderNumber,
      status: o.status,
      paymentStatus: o.paymentStatus,
      totalPaise: o.totalPaise,
      externalTableId: extMap.get(String(o.tableId)) || null,
      items: o.items.map((i) => ({
        mesaMenuItemId: String(i.menuItemId),
        externalItemId: extMap.get(String(i.menuItemId)) || null,
        name: i.name,
        quantity: i.quantity,
        subtotalPaise: i.subtotalPaise
      })),
      createdAt: o.createdAt
    }))
  });
});

const partnerMenuSyncSchema = z.object({
  updates: z.array(z.object({
    externalId: z.string().trim().min(1).max(120),
    available: z.boolean().optional(),
    pricePaise: z.number().int().min(0).max(100_000_000).optional(),
    dailyStock: z.number().int().min(0).max(100_000).nullable().optional()
  })).min(1).max(200)
}).strict();

connectRouter.post('/partner/menu-sync', requirePartnerPosKey, async (req, res) => {
  const parsed = partnerMenuSyncSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid menu sync payload.');

  const integration = (req as Request & { posIntegration: { restaurantId: import('mongoose').Types.ObjectId; provider: PosProvider } }).posIntegration;
  const mappings = await ExternalPosMapping.find({
    restaurantId: integration.restaurantId,
    provider: integration.provider,
    entityType: 'MENU_ITEM'
  }).lean();
  const mesaByExt = new Map(mappings.map((m) => [m.externalId, m.mesaId]));

  let updatedCount = 0;
  const unmatchedExternalIds: string[] = [];

  for (const item of parsed.data.updates) {
    const mesaId = mesaByExt.get(item.externalId);
    if (!mesaId) {
      unmatchedExternalIds.push(item.externalId);
      continue;
    }
    const setFields: Record<string, unknown> = {};
    if (item.available !== undefined) setFields.available = item.available;
    if (item.pricePaise !== undefined) setFields.pricePaise = item.pricePaise;
    if (item.dailyStock !== undefined) setFields.dailyStock = item.dailyStock;
    if (Object.keys(setFields).length) {
      await MenuItem.updateOne({ _id: mesaId, restaurantId: integration.restaurantId }, { $set: setFields });
      updatedCount++;
    }
  }

  res.json({ updatedCount, unmatchedExternalIds });
});

const partnerOrderStatusSchema = z.object({
  mesaOrderId: objectIdSchema,
  status: z.enum(['ACCEPTED', 'PREPARING', 'READY', 'DELIVERED'])
}).strict();

connectRouter.post('/partner/order-status', requirePartnerPosKey, async (req, res) => {
  const parsed = partnerOrderStatusSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', 'Provide valid mesaOrderId and status.');

  const integration = (req as Request & { posIntegration: { restaurantId: import('mongoose').Types.ObjectId } }).posIntegration;
  const order = await Order.findOne({ _id: parsed.data.mesaOrderId, restaurantId: integration.restaurantId });
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found for this restaurant.');

  const nextStatus = nextOrderStatus(order.status, parsed.data.status);
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, restaurantId: integration.restaurantId, status: order.status },
    {
      $set: { status: nextStatus, ...(order.inventoryState === 'RESERVED' ? { inventoryState: 'CONSUMED' } : {}) },
      $push: { statusHistory: { status: nextStatus, at: new Date(), note: 'Updated via Partner POS API' } }
    },
    { returnDocument: 'after' }
  ).lean();
  if (!updated) throw new AppError(409, 'ORDER_CHANGED', 'Order status changed concurrently.');

  res.json({ orderId: String(updated._id), status: updated.status });
});
