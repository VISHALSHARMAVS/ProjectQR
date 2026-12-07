import { model, Schema, Types } from 'mongoose';
import { decryptPaymentSecret, encryptPaymentSecret } from '../utils/paymentSecrets.js';

export const posProviders = ['generic_webhook', 'petpooja', 'urbanpiper', 'posist'] as const;
export type PosProvider = typeof posProviders[number];

// Phase 3: Consented Recipe & Instruction Pattern Aggregation
const masterRecipePatternSchema = new Schema({
  masterFoodId: { type: Schema.Types.ObjectId, ref: 'MasterMenuItem', required: true, index: true },
  patternHash: { type: String, required: true },
  normalizedIngredients: { type: [String], default: [] },
  sampleInstructions: { type: String, trim: true, maxlength: 2000, default: '' },
  adoptedByRestaurantIds: { type: [Schema.Types.ObjectId], ref: 'Restaurant', default: [] },
  adoptionCount: { type: Number, default: 1, min: 1 },
  promotedToQueueId: { type: Schema.Types.ObjectId, ref: 'CatalogReviewQueue', default: null }
}, { timestamps: true });

masterRecipePatternSchema.index({ masterFoodId: 1, patternHash: 1 }, { unique: true });

// Phase 4: Per-Restaurant POS Integration Config
const posIntegrationSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, unique: true },
  provider: { type: String, enum: posProviders, default: 'generic_webhook' },
  enabled: { type: Boolean, default: false },
  webhookUrl: { type: String, trim: true, maxlength: 500, default: '' },
  webhookSecret: { type: String, trim: true, default: '', set: encryptPaymentSecret, get: decryptPaymentSecret },
  inboundApiKeyHash: { type: String, trim: true, default: '', index: true },
  inboundApiKeyPrefix: { type: String, trim: true, default: '' }
}, { timestamps: true });

// Phase 4: External POS ID Mappings (MenuItem & DiningTable)
const externalPosMappingSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  provider: { type: String, enum: posProviders, required: true, default: 'generic_webhook' },
  entityType: { type: String, enum: ['MENU_ITEM', 'TABLE'], required: true },
  mesaId: { type: Schema.Types.ObjectId, required: true },
  externalId: { type: String, required: true, trim: true, maxlength: 120 },
  externalName: { type: String, trim: true, maxlength: 120, default: '' }
}, { timestamps: true });

externalPosMappingSchema.index({ restaurantId: 1, provider: 1, entityType: 1, externalId: 1 }, { unique: true });
externalPosMappingSchema.index({ restaurantId: 1, provider: 1, entityType: 1, mesaId: 1 }, { unique: true });

// Phase 4: Durable Webhook Outbox
const posWebhookOutboxSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  provider: { type: String, enum: posProviders, required: true, default: 'generic_webhook' },
  eventType: { type: String, enum: ['order.created', 'order.status_changed', 'order.settled', 'table.vacated'], required: true },
  eventId: { type: String, required: true, unique: true },
  payload: { type: Schema.Types.Mixed, required: true },
  status: { type: String, enum: ['PENDING', 'DELIVERED', 'FAILED'], default: 'PENDING', index: true },
  attempts: { type: Number, default: 0, min: 0 },
  lastError: { type: String, trim: true, maxlength: 400, default: '' },
  nextAttemptAt: { type: Date, default: Date.now },
  deliveredAt: { type: Date, default: null }
}, { timestamps: true });

posWebhookOutboxSchema.index({ restaurantId: 1, createdAt: -1 });

export const MasterRecipePattern = model('MasterRecipePattern', masterRecipePatternSchema);
export const PosIntegration = model('PosIntegration', posIntegrationSchema);
export const ExternalPosMapping = model('ExternalPosMapping', externalPosMappingSchema);
export const PosWebhookOutbox = model('PosWebhookOutbox', posWebhookOutboxSchema);

export type PosEntityType = 'MENU_ITEM' | 'TABLE';
export type PosMappingDoc = {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  provider: PosProvider;
  entityType: PosEntityType;
  mesaId: Types.ObjectId;
  externalId: string;
  externalName?: string;
};
