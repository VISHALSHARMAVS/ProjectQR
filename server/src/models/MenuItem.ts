import { model, Schema, Types } from 'mongoose';

const nutritionSchema = new Schema({
  caloriesKcal: { type: Number, min: 0, max: 10000, default: null },
  proteinG: { type: Number, min: 0, max: 1000, default: null },
  carbsG: { type: Number, min: 0, max: 1000, default: null },
  fatG: { type: Number, min: 0, max: 1000, default: null },
  fiberG: { type: Number, min: 0, max: 1000, default: null }
}, { _id: false });

const variantOptionSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  pricePaise: { type: Number, required: true, min: 0, max: 100000000, validate: Number.isSafeInteger },
  nutrition: { type: nutritionSchema, default: undefined }
}, { _id: false });

const addonOptionSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  pricePaise: { type: Number, required: true, min: 0, max: 100000000, validate: Number.isSafeInteger },
  nutrition: { type: nutritionSchema, default: undefined }
}, { _id: false });

const itemTranslationSchema = new Schema({
  name: { type: String, trim: true, maxlength: 120, default: '' },
  description: { type: String, trim: true, maxlength: 500, default: '' }
}, { _id: false });

const menuItemSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  categoryId: { type: Schema.Types.ObjectId, ref: 'Category', required: true, index: true },
  masterItemId: { type: Schema.Types.ObjectId, ref: 'MasterMenuItem', default: null },
  ean: { type: String, trim: true, uppercase: true, maxlength: 32, default: '' },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  translations: {
    type: new Schema({
      hi: { type: itemTranslationSchema, default: () => ({}) },
      mr: { type: itemTranslationSchema, default: () => ({}) }
    }, { _id: false }),
    default: () => ({})
  },
  pricePaise: { type: Number, required: true, min: 0, max: 100000000, validate: Number.isSafeInteger },
  roomServicePricePaise: { type: Number, min: 0, max: 100000000, default: null },
  variants: { type: [variantOptionSchema], default: [] },
  addons: { type: [addonOptionSchema], default: [] },
  imageUrl: { type: String, trim: true, maxlength: 2048, default: '' },
  available: { type: Boolean, default: true },
  dailyStock: {
    type: Number,
    min: 0,
    max: 100000,
    default: null,
    validate: {
      validator: (value: number | null) => value === null || Number.isSafeInteger(value),
      message: 'Daily stock must be a whole number or null.'
    }
  },
  dietary: { type: String, enum: ['VEG', 'NON_VEG', 'EGG'], default: 'VEG' },
  servingLabel: { type: String, trim: true, maxlength: 40, default: '' },
  nutrition: { type: nutritionSchema, default: () => ({}) },
  preparationMinutes: { type: Number, min: 1, max: 600, default: null },
  learnedPrepMinutes: { type: Number, min: 1, max: 600, default: null },
  prepSampleCount: { type: Number, min: 0, default: 0 },
  displayOrder: { type: Number, min: 0, default: 0 },
  isBestseller: { type: Boolean, default: false },
  isChefSpecial: { type: Boolean, default: false },
  masterRevisionAdopted: { type: Number, default: null },
  overriddenFields: { type: [String], default: [] },
  catalogLinkStatus: { type: String, enum: ['LINKED', 'CUSTOM', 'UNLINKED'], default: 'CUSTOM' }
}, { timestamps: true });
menuItemSchema.index({ restaurantId: 1, categoryId: 1, available: 1, displayOrder: 1 });
menuItemSchema.index({ restaurantId: 1, ean: 1 });

export interface MenuItemVariant { name: string; pricePaise: number; nutrition?: NutritionInfo }
export interface MenuItemAddon { name: string; pricePaise: number; nutrition?: NutritionInfo }
export interface MenuItemTranslations {
  hi?: { name?: string; description?: string };
  mr?: { name?: string; description?: string };
}
export interface NutritionInfo {
  caloriesKcal?: number | null;
  proteinG?: number | null;
  carbsG?: number | null;
  fatG?: number | null;
  fiberG?: number | null;
}
export interface MenuItemDoc {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  categoryId: Types.ObjectId;
  masterItemId?: Types.ObjectId | null;
  ean?: string;
  name: string;
  description: string;
  translations?: MenuItemTranslations;
  pricePaise: number;
  roomServicePricePaise?: number | null;
  variants: MenuItemVariant[];
  addons: MenuItemAddon[];
  imageUrl: string;
  available: boolean;
  dailyStock: number | null;
  dietary?: 'VEG' | 'NON_VEG' | 'EGG';
  servingLabel?: string;
  nutrition?: NutritionInfo;
  preparationMinutes: number | null;
  learnedPrepMinutes?: number | null;
  prepSampleCount?: number;
  displayOrder: number;
  isBestseller?: boolean;
  isChefSpecial?: boolean;
  masterRevisionAdopted?: number | null;
  overriddenFields?: string[];
  catalogLinkStatus?: 'LINKED' | 'CUSTOM' | 'UNLINKED';
}
export const MenuItem = model('MenuItem', menuItemSchema);
