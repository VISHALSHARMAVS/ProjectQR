import { model, Schema, Types } from 'mongoose';

const masterVariantSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  pricePaise: { type: Number, required: true, min: 0, max: 100000000, validate: Number.isSafeInteger }
}, { _id: false });

const masterAddonSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  pricePaise: { type: Number, required: true, min: 0, max: 100000000, validate: Number.isSafeInteger }
}, { _id: false });

const masterTranslationSchema = new Schema({
  name: { type: String, trim: true, maxlength: 120, default: '' },
  description: { type: String, trim: true, maxlength: 500, default: '' }
}, { _id: false });

const masterMenuItemSchema = new Schema({
  ean: { type: String, required: true, trim: true, uppercase: true, maxlength: 32, unique: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  translations: {
    type: new Schema({
      hi: { type: masterTranslationSchema, default: () => ({}) },
      mr: { type: masterTranslationSchema, default: () => ({}) }
    }, { _id: false }),
    default: () => ({})
  },
  defaultCategoryName: { type: String, required: true, trim: true, maxlength: 80 },
  dietary: { type: String, enum: ['VEG', 'NON_VEG', 'EGG'], default: 'VEG' },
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
  active: { type: Boolean, default: true, index: true }
}, { timestamps: true });

masterMenuItemSchema.index({ name: 'text', defaultCategoryName: 'text', cuisineTags: 'text' });

export interface MasterMenuItemDoc {
  _id: Types.ObjectId;
  ean: string;
  name: string;
  description: string;
  translations?: {
    hi?: { name?: string; description?: string };
    mr?: { name?: string; description?: string };
  };
  defaultCategoryName: string;
  dietary: 'VEG' | 'NON_VEG' | 'EGG';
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
  active: boolean;
}

export const MasterMenuItem = model('MasterMenuItem', masterMenuItemSchema);
