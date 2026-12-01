import { model, Schema, Types } from 'mongoose';

export const subscriptionStatuses = ['TRIAL', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'SUSPENDED', 'LEGACY'] as const;
export type SubscriptionStatus = typeof subscriptionStatuses[number];

const subscriptionSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, unique: true, index: true },
  planKey: { type: String, required: true, lowercase: true, index: true },
  pricePaise: { type: Number, required: true, min: 0, max: 10_000_000 },
  priceTier: { type: String, enum: ['FOUNDING', 'STANDARD'], required: true, default: 'STANDARD' },
  currency: { type: String, enum: ['INR'], required: true, default: 'INR' },
  billingInterval: { type: String, enum: ['month', 'year'], required: true, default: 'month' },
  status: { type: String, enum: subscriptionStatuses, required: true, default: 'TRIAL', index: true },
  trialEndsAt: { type: Date, default: null },
  currentPeriodStart: { type: Date, default: null },
  currentPeriodEnd: { type: Date, default: null },
  canceledAt: { type: Date, default: null },
  source: { type: String, enum: ['manual', 'provider', 'legacy'], default: 'manual' },
  provider: { type: String, enum: ['manual', 'razorpay', 'cashfree', 'other'], default: 'manual' },
  providerSubscriptionId: { type: String, trim: true, maxlength: 200, default: '' },
  adminNote: { type: String, trim: true, maxlength: 500, default: '' },
  changedBy: { type: String, trim: true, maxlength: 120, default: 'system' }
}, { timestamps: true });

subscriptionSchema.index({ status: 1, currentPeriodEnd: 1 });

export interface SubscriptionDoc {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  planKey: string;
  pricePaise: number;
  priceTier: 'FOUNDING' | 'STANDARD';
  currency: 'INR';
  billingInterval: 'month' | 'year';
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  canceledAt: Date | null;
  source: 'manual' | 'provider' | 'legacy';
  provider: 'manual' | 'razorpay' | 'cashfree' | 'other';
  providerSubscriptionId: string;
  adminNote: string;
  changedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export const Subscription = model<SubscriptionDoc>('Subscription', subscriptionSchema);
