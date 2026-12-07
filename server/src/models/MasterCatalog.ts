import { model, Schema, Types } from 'mongoose';
import { generateIngredientId } from '../utils/foodIdentity.js';
import { normalizeFoodName } from '../utils/foodNormalization.js';

export const verificationStatuses = [
  'VERIFIED',
  'PROVISIONAL',
  'RESTAURANT_SUBMITTED',
  'IMPORTED',
  'DEPRECATED',
  'REJECTED'
] as const;
export type VerificationStatus = typeof verificationStatuses[number];

const provenanceSchema = new Schema({
  sourceName: { type: String, trim: true, default: 'mesa_curated' },
  sourceIdentifier: { type: String, trim: true, default: '' },
  sourceUrl: { type: String, trim: true, default: '' },
  retrievedAt: { type: Date, default: null },
  license: { type: String, trim: true, default: '' },
  confidenceNote: { type: String, trim: true, default: '' },
  reviewerId: { type: String, trim: true, default: '' },
  reviewedAt: { type: Date, default: null }
}, { _id: false });

// 1. Canonical Raw Ingredients (separate from dishes and packaged products)
const masterIngredientSchema = new Schema({
  ingredientId: { type: String, required: true, unique: true, trim: true, uppercase: true, default: () => generateIngredientId() },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  normalizedName: { type: String, trim: true, default: '', index: true },
  aliases: { type: [String], default: [] },
  category: { type: String, trim: true, maxlength: 80, default: 'General' },
  dietary: { type: String, enum: ['VEG', 'NON_VEG', 'EGG'], default: 'VEG' },
  linkedPackagedProductIds: { type: [Schema.Types.ObjectId], ref: 'PackagedProduct', default: [] },
  verificationStatus: { type: String, enum: verificationStatuses, default: 'VERIFIED', index: true },
  provenance: { type: provenanceSchema, default: () => ({ sourceName: 'mesa_curated' }) },
  revision: { type: Number, default: 1, min: 1 },
  active: { type: Boolean, default: true, index: true }
}, { timestamps: true });

masterIngredientSchema.pre('save', function () {
  if (!this.normalizedName && this.name) this.normalizedName = normalizeFoodName(this.name);
});
masterIngredientSchema.index({ name: 'text', normalizedName: 1 });

// 2. Packaged Products (GTIN-validated)
const packagedProductSchema = new Schema({
  gtin14: { type: String, required: true, unique: true, trim: true, match: /^\d{14}$/ },
  rawBarcode: { type: String, required: true, trim: true },
  barcodeFormat: { type: String, enum: ['GTIN_8', 'GTIN_12', 'GTIN_13', 'GTIN_14'], required: true },
  barcodeValid: { type: Boolean, required: true, default: true },
  identityVerified: { type: Boolean, required: true, default: false },
  brand: { type: String, trim: true, maxlength: 120, default: '' },
  name: { type: String, required: true, trim: true, maxlength: 160 },
  normalizedName: { type: String, trim: true, default: '', index: true },
  netQuantity: { type: String, trim: true, maxlength: 60, default: '' },
  categoryName: { type: String, trim: true, maxlength: 80, default: 'Packaged Beverages & Snacks' },
  dietary: { type: String, enum: ['VEG', 'NON_VEG', 'EGG'], default: 'VEG' },
  masterFoodId: { type: Schema.Types.ObjectId, ref: 'MasterMenuItem', default: null },
  verificationStatus: { type: String, enum: verificationStatuses, default: 'PROVISIONAL', index: true },
  provenance: { type: provenanceSchema, default: () => ({ sourceName: 'manual' }) },
  revision: { type: Number, default: 1, min: 1 },
  active: { type: Boolean, default: true, index: true }
}, { timestamps: true });

packagedProductSchema.pre('save', function () {
  if (!this.normalizedName && this.name) this.normalizedName = normalizeFoodName(this.name);
});
packagedProductSchema.index({ rawBarcode: 1 });

// 3. Unified Food Identifier Registry (GTIN, MESA_FOOD, INGREDIENT, LEGACY_DIN)
const foodIdentifierSchema = new Schema({
  namespace: { type: String, enum: ['GTIN', 'MESA_FOOD', 'INGREDIENT', 'LEGACY_DIN'], required: true },
  value: { type: String, required: true, trim: true, uppercase: true },
  gtin14: { type: String, trim: true, default: '' },
  targetType: { type: String, enum: ['MasterFood', 'MasterIngredient', 'PackagedProduct'], required: true },
  targetId: { type: Schema.Types.ObjectId, required: true, index: true },
  isPrimary: { type: Boolean, default: true },
  status: { type: String, enum: ['ACTIVE', 'DEPRECATED', 'REDIRECT'], default: 'ACTIVE' }
}, { timestamps: true });
foodIdentifierSchema.index({ namespace: 1, value: 1 }, { unique: true });
foodIdentifierSchema.index({ gtin14: 1 }, { partialFilterExpression: { gtin14: { $gt: '' } } });

// 4. Food Aliases (regional, transliteration, brand/generic)
const foodAliasSchema = new Schema({
  targetType: { type: String, enum: ['MasterFood', 'MasterIngredient', 'PackagedProduct'], required: true },
  targetId: { type: Schema.Types.ObjectId, required: true, index: true },
  alias: { type: String, required: true, trim: true, maxlength: 140 },
  normalizedAlias: { type: String, required: true, trim: true, index: true },
  language: { type: String, trim: true, lowercase: true, default: 'en' },
  region: { type: String, trim: true, default: 'IN' },
  verificationStatus: { type: String, enum: verificationStatuses, default: 'VERIFIED' },
  provenance: { type: provenanceSchema, default: () => ({ sourceName: 'mesa_curated' }) }
}, { timestamps: true });
foodAliasSchema.index({ targetType: 1, targetId: 1, normalizedAlias: 1 }, { unique: true });

// 5. Canonical Food Categories
const foodCategorySchema = new Schema({
  slug: { type: String, required: true, unique: true, trim: true, lowercase: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  parentId: { type: Schema.Types.ObjectId, ref: 'FoodCategory', default: null },
  displayOrder: { type: Number, default: 0 },
  active: { type: Boolean, default: true }
}, { timestamps: true });

// 6. Extensible Multilingual Translations (separate from canonical identity)
const foodTranslationSchema = new Schema({
  targetType: { type: String, enum: ['MasterFood', 'MasterIngredient', 'PackagedProduct'], required: true },
  targetId: { type: Schema.Types.ObjectId, required: true, index: true },
  language: { type: String, required: true, trim: true, lowercase: true, maxlength: 12 },
  name: { type: String, required: true, trim: true, maxlength: 140 },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  aliases: { type: [String], default: [] },
  verificationStatus: {
    type: String,
    enum: ['VERIFIED', 'PROVISIONAL', 'AUTO_TRANSLATED', 'REJECTED'],
    default: 'PROVISIONAL'
  },
  provenance: { type: provenanceSchema, default: () => ({ sourceName: 'manual' }) },
  reviewedBy: { type: String, trim: true, default: '' },
  reviewedAt: { type: Date, default: null }
}, { timestamps: true });
foodTranslationSchema.index({ targetType: 1, targetId: 1, language: 1 }, { unique: true });

// 7. Data Sources
const foodSourceSchema = new Schema({
  name: { type: String, required: true, unique: true, trim: true },
  adapterType: { type: String, enum: ['LOCAL', 'OPEN_FOOD_FACTS', 'GS1_MOCK', 'RESTAURANT_SUBMISSION', 'CSV_IMPORT'], required: true },
  license: { type: String, trim: true, default: '' },
  commercialUseAllowed: { type: Boolean, default: true },
  attributionRequired: { type: Boolean, default: false },
  baseUrl: { type: String, trim: true, default: '' },
  active: { type: Boolean, default: true }
}, { timestamps: true });

// 8. Immutable Revision History
const foodRevisionSchema = new Schema({
  targetType: { type: String, enum: ['MasterFood', 'MasterIngredient', 'PackagedProduct'], required: true },
  targetId: { type: Schema.Types.ObjectId, required: true, index: true },
  revision: { type: Number, required: true, min: 1 },
  action: { type: String, enum: ['CREATE', 'UPDATE', 'MERGE', 'DEPRECATE', 'RESTORE'], required: true },
  actorType: { type: String, enum: ['PLATFORM_ADMIN', 'MIGRATION', 'SYSTEM'], required: true },
  actorId: { type: String, trim: true, default: 'system' },
  before: { type: Schema.Types.Mixed, default: null },
  after: { type: Schema.Types.Mixed, required: true },
  reason: { type: String, trim: true, maxlength: 300, default: '' }
}, { timestamps: { createdAt: true, updatedAt: false } });
foodRevisionSchema.index({ targetType: 1, targetId: 1, revision: -1 });

// 9. Restaurant Menu-to-Master Mapping
const restaurantCatalogMappingSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true },
  masterFoodId: { type: Schema.Types.ObjectId, ref: 'MasterMenuItem', default: null },
  packagedProductId: { type: Schema.Types.ObjectId, ref: 'PackagedProduct', default: null },
  adoptedRevision: { type: Number, default: 1 },
  overriddenFields: { type: [String], default: [] },
  status: { type: String, enum: ['ACTIVE', 'UNLINKED', 'CUSTOM'], default: 'ACTIVE' },
  lastSyncedAt: { type: Date, default: Date.now }
}, { timestamps: true });
restaurantCatalogMappingSchema.index({ restaurantId: 1, menuItemId: 1 }, { unique: true });
restaurantCatalogMappingSchema.index({ restaurantId: 1, masterFoodId: 1 });

// 10. Catalog Review Queue (submissions, corrections, duplicate merges, translations)
const catalogReviewQueueSchema = new Schema({
  submissionType: {
    type: String,
    enum: ['NEW_FOOD', 'CORRECTION', 'DUPLICATE_MERGE', 'TRANSLATION', 'PACKAGED_PRODUCT'],
    required: true
  },
  submittedByRestaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null, index: true },
  submittedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  targetType: { type: String, enum: ['MasterFood', 'MasterIngredient', 'PackagedProduct'], default: 'MasterFood' },
  targetId: { type: Schema.Types.ObjectId, default: null },
  candidateTargetId: { type: Schema.Types.ObjectId, default: null },
  payload: { type: Schema.Types.Mixed, required: true },
  similarityScore: { type: Number, min: 0, max: 1, default: null },
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING', index: true },
  reviewerId: { type: String, trim: true, default: '' },
  reviewNote: { type: String, trim: true, maxlength: 400, default: '' },
  reviewedAt: { type: Date, default: null }
}, { timestamps: true });
catalogReviewQueueSchema.index({ status: 1, createdAt: 1 });

export const MasterIngredient = model('MasterIngredient', masterIngredientSchema);
export const PackagedProduct = model('PackagedProduct', packagedProductSchema);
export const FoodIdentifier = model('FoodIdentifier', foodIdentifierSchema);
export const FoodAlias = model('FoodAlias', foodAliasSchema);
export const FoodCategory = model('FoodCategory', foodCategorySchema);
export const FoodTranslation = model('FoodTranslation', foodTranslationSchema);
export const FoodSource = model('FoodSource', foodSourceSchema);
export const FoodRevision = model('FoodRevision', foodRevisionSchema);
export const RestaurantCatalogMapping = model('RestaurantCatalogMapping', restaurantCatalogMappingSchema);
export const CatalogReviewQueue = model('CatalogReviewQueue', catalogReviewQueueSchema);

export type MasterFoodAliasExport = Types.ObjectId;
