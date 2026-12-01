import { model, Schema, Types } from 'mongoose';

export const planFeatureKeys = ['branding', 'reports', 'promotions', 'loyalty', 'staffRoles'] as const;
export type PlanFeature = typeof planFeatureKeys[number];

const planSchema = new Schema({
  key: { type: String, required: true, unique: true, lowercase: true, match: /^[a-z0-9-]{2,40}$/ },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  description: { type: String, trim: true, maxlength: 240, default: '' },
  pricePaise: { type: Number, required: true, min: 0, max: 10_000_000 },
  currency: { type: String, enum: ['INR'], default: 'INR' },
  billingInterval: { type: String, enum: ['month', 'year'], default: 'month' },
  foundingPricePaise: { type: Number, min: 0, max: 10_000_000, default: null },
  foundingLimit: { type: Number, min: 0, max: 100_000, default: 0 },
  foundingSlotsClaimed: { type: Number, min: 0, max: 100_000, default: 0 },
  trialDays: { type: Number, min: 0, max: 90, default: 14 },
  features: { type: [String], enum: planFeatureKeys, default: [] },
  active: { type: Boolean, default: false },
  draft: { type: Boolean, default: true }
}, { timestamps: true });

export interface PlanDoc {
  _id: Types.ObjectId;
  key: string;
  name: string;
  description: string;
  pricePaise: number;
  currency: 'INR';
  billingInterval: 'month' | 'year';
  foundingPricePaise: number | null;
  foundingLimit: number;
  foundingSlotsClaimed: number;
  trialDays: number;
  features: PlanFeature[];
  active: boolean;
  draft: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export const Plan = model<PlanDoc>('Plan', planSchema);
