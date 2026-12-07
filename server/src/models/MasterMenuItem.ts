import { model, Schema, Types } from 'mongoose';
import { generateMesaFoodId } from '../utils/foodIdentity.js';
import { normalizeFoodName } from '../utils/foodNormalization.js';

const masterNutritionSchema = new Schema({
  caloriesKcal: { type: Number, min: 0, max: 10000, default: null },
  proteinG: { type: Number, min: 0, max: 1000, default: null },
  carbsG: { type: Number, min: 0, max: 1000, default: null },
  fatG: { type: Number, min: 0, max: 1000, default: null },
  fiberG: { type: Number, min: 0, max: 1000, default: null }
}, { _id: false });

const masterVariantSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  pricePaise: { type: Number, required: true, min: 0, max: 100000000, validate: Number.isSafeInteger },
  nutrition: { type: masterNutritionSchema, default: undefined }
}, { _id: false });

const masterAddonSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  pricePaise: { type: Number, required: true, min: 0, max: 100000000, validate: Number.isSafeInteger },
  nutrition: { type: masterNutritionSchema, default: undefined }
}, { _id: false });

const masterTranslationSchema = new Schema({
  name: { type: String, trim: true, maxlength: 120, default: '' },
  description: { type: String, trim: true, maxlength: 500, default: '' }
}, { _id: false });

const masterMenuItemSchema = new Schema({
  mesaFoodId: { type: String, trim: true, uppercase: true, default: () => generateMesaFoodId() },
  recordType: { type: String, enum: ['PREPARED_DISH', 'PACKAGED_PRODUCT'], default: 'PREPARED_DISH', index: true },
  ean: { type: String, required: true, trim: true, uppercase: true, maxlength: 32, unique: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  normalizedName: { type: String, trim: true, default: '', index: true },
  aliases: { type: [String], default: [] },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  translations: {
    type: new Schema({
      hi: { type: masterTranslationSchema, default: () => ({}) },
      mr: { type: masterTranslationSchema, default: () => ({}) }
    }, { _id: false }),
    default: () => ({})
  },
  defaultCategoryName: { type: String, required: true, trim: true, maxlength: 80 },
  subCategory: { type: String, trim: true, maxlength: 80, default: '' },
  dietary: { type: String, enum: ['VEG', 'NON_VEG', 'EGG'], default: 'VEG' },
  veganVerified: { type: Boolean, default: null },
  servingLabel: { type: String, trim: true, maxlength: 40, default: '' },
  nutrition: { type: masterNutritionSchema, default: () => ({}) },
  suggestedPricePaise: { type: Number, required: true, min: 0, max: 100000000, validate: Number.isSafeInteger },
  defaultVariants: { type: [masterVariantSchema], default: [] },
  defaultAddons: { type: [masterAddonSchema], default: [] },
  preparationMinutes: { type: Number, min: 1, max: 600, default: null },
  cuisineTags: { type: [String], default: [], index: true },
  isPackagedGood: { type: Boolean, default: false },
  jainAvailable: { type: Boolean, default: false },
  importCount: { type: Number, default: 0, min: 0 },
  orderCount: { type: Number, default: 0, min: 0 },
  priceSampleCount: { type: Number, default: 0, min: 0 },
  avgAdoptedPricePaise: { type: Number, default: 0, min: 0 },
  popularityScore: { type: Number, default: 0, min: 0, index: true },
  imageUrl: { type: String, trim: true, maxlength: 2048, default: '' },
  ingredientIds: { type: [Schema.Types.ObjectId], ref: 'MasterIngredient', default: [] },
  defaultRecipe: {
    type: new Schema({
      yieldServings: { type: Number, min: 0.1, max: 100, default: 1 },
      instructions: { type: String, trim: true, maxlength: 2000, default: '' },
      ingredients: {
        type: [new Schema({
          ingredientName: { type: String, required: true, trim: true, maxlength: 120 },
          baseUnit: { type: String, enum: ['g', 'ml', 'pcs'], default: 'g' },
          quantity: { type: Number, required: true, min: 0.01, max: 100000 },
          unit: { type: String, enum: ['g', 'kg', 'ml', 'l', 'pcs'], default: 'g' },
          wastagePercent: { type: Number, min: 0, max: 80, default: 0 },
          suggestedCostPerBaseUnitPaise: { type: Number, min: 0, default: 0 },
          nutritionPer100: { type: masterNutritionSchema, default: undefined }
        }, { _id: false })],
        default: []
      }
    }, { _id: false }),
    default: undefined
  },
  verificationStatus: {
    type: String,
    enum: ['VERIFIED', 'PROVISIONAL', 'RESTAURANT_SUBMITTED', 'IMPORTED', 'DEPRECATED', 'REJECTED'],
    default: 'VERIFIED',
    index: true
  },
  revision: { type: Number, default: 1, min: 1 },
  mergedIntoId: { type: Schema.Types.ObjectId, ref: 'MasterMenuItem', default: null },
  provenance: {
    type: new Schema({
      sourceName: { type: String, trim: true, default: 'mesa_curated' },
      sourceIdentifier: { type: String, trim: true, default: '' },
      sourceUrl: { type: String, trim: true, default: '' },
      retrievedAt: { type: Date, default: null },
      license: { type: String, trim: true, default: '' },
      confidenceNote: { type: String, trim: true, default: '' },
      reviewerId: { type: String, trim: true, default: '' },
      reviewedAt: { type: Date, default: null }
    }, { _id: false }),
    default: () => ({ sourceName: 'mesa_curated' })
  },
  active: { type: Boolean, default: true, index: true }
}, { timestamps: true });

masterMenuItemSchema.pre('save', function () {
  if (!this.normalizedName && this.name) {
    this.normalizedName = normalizeFoodName(this.name);
  }
  if (!this.mesaFoodId) {
    this.mesaFoodId = generateMesaFoodId();
  }
});

masterMenuItemSchema.index({ name: 'text', defaultCategoryName: 'text', cuisineTags: 'text' });
masterMenuItemSchema.index(
  { mesaFoodId: 1 },
  { unique: true, partialFilterExpression: { mesaFoodId: { $type: 'string' } } }
);
masterMenuItemSchema.index({ active: 1, verificationStatus: 1, popularityScore: -1 });

export interface MasterMenuItemDoc {
  _id: Types.ObjectId;
  mesaFoodId?: string;
  recordType?: 'PREPARED_DISH' | 'PACKAGED_PRODUCT';
  ean: string;
  name: string;
  normalizedName?: string;
  aliases?: string[];
  description: string;
  translations?: {
    hi?: { name?: string; description?: string };
    mr?: { name?: string; description?: string };
  };
  defaultCategoryName: string;
  subCategory?: string;
  dietary: 'VEG' | 'NON_VEG' | 'EGG';
  veganVerified?: boolean | null;
  servingLabel?: string;
  nutrition?: {
    caloriesKcal?: number | null;
    proteinG?: number | null;
    carbsG?: number | null;
    fatG?: number | null;
    fiberG?: number | null;
  };
  suggestedPricePaise: number;
  defaultVariants: { name: string; pricePaise: number }[];
  defaultAddons: { name: string; pricePaise: number }[];
  preparationMinutes: number | null;
  cuisineTags: string[];
  isPackagedGood: boolean;
  jainAvailable?: boolean;
  importCount?: number;
  orderCount?: number;
  priceSampleCount?: number;
  avgAdoptedPricePaise?: number;
  popularityScore?: number;
  imageUrl: string;
  ingredientIds?: Types.ObjectId[];
  defaultRecipe?: {
    yieldServings: number;
    instructions: string;
    ingredients: {
      ingredientName: string;
      baseUnit: 'g' | 'ml' | 'pcs';
      quantity: number;
      unit: 'g' | 'kg' | 'ml' | 'l' | 'pcs';
      wastagePercent: number;
      suggestedCostPerBaseUnitPaise: number;
      nutritionPer100?: {
        caloriesKcal?: number | null;
        proteinG?: number | null;
        carbsG?: number | null;
        fatG?: number | null;
        fiberG?: number | null;
      };
    }[];
  };
  verificationStatus?: 'VERIFIED' | 'PROVISIONAL' | 'RESTAURANT_SUBMITTED' | 'IMPORTED' | 'DEPRECATED' | 'REJECTED';
  revision?: number;
  mergedIntoId?: Types.ObjectId | null;
  provenance?: {
    sourceName?: string;
    sourceIdentifier?: string;
    sourceUrl?: string;
    retrievedAt?: Date | null;
    license?: string;
    confidenceNote?: string;
    reviewerId?: string;
    reviewedAt?: Date | null;
  };
  active: boolean;
}

export const MasterMenuItem = model('MasterMenuItem', masterMenuItemSchema);
