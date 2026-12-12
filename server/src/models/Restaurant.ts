import { model, Schema, Types } from 'mongoose';
import { decryptPaymentSecret, encryptPaymentSecret } from '../utils/paymentSecrets.js';

export const inventoryModes = ['MANUAL', 'SMART_ADVISORY', 'AUTOMATIC_STRICT'] as const;
export type InventoryMode = typeof inventoryModes[number];

const restaurantSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  slug: { type: String, required: true, unique: true, lowercase: true, index: true },
  description: { type: String, trim: true, maxlength: 500, default: '' },
  logoUrl: { type: String, default: '' },
  brandColor: { type: String, trim: true, default: '#315b43' },
  bannerUrl: { type: String, trim: true, default: '' },
  welcomeTagline: { type: String, trim: true, maxlength: 200, default: '' },
  address: { type: String, trim: true, maxlength: 300, default: '' },
  contactPhone: { type: String, trim: true, default: '' },
  contactEmail: { type: String, trim: true, lowercase: true, default: '' },
  gstin: { type: String, trim: true, uppercase: true, default: '' },
  gstPercentage: { type: Number, min: 0, max: 28, default: 5 },
  upiId: { type: String, trim: true, maxlength: 100, default: '' },
  googleReviewUrl: { type: String, trim: true, default: '' },
  upiPaymentsEnabled: { type: Boolean, default: false },
  // Kept for legacy documents only. Customer self-confirmation is never trusted.
  autoConfirmPayments: { type: Boolean, default: false },
  paymentGateway: { type: String, enum: ['direct_upi', 'razorpay', 'cashfree', 'paytm', 'custom'], default: 'direct_upi' },
  gatewayEnvironment: { type: String, enum: ['sandbox', 'production'], default: 'sandbox' },
  gatewayWebsiteName: { type: String, trim: true, maxlength: 40, default: 'WEBSTAGING' },
  gatewayKeyId: { type: String, trim: true, default: '' },
  gatewayKeySecret: { type: String, trim: true, default: '', set: encryptPaymentSecret, get: decryptPaymentSecret },
  webhookSecret: { type: String, trim: true, default: '', set: encryptPaymentSecret, get: decryptPaymentSecret },
  enableDishReviews: { type: Boolean, default: true },
  showNutritionOnMenu: { type: Boolean, default: false },
  showServingSizeOnMenu: { type: Boolean, default: false },
  requireCustomerOtp: { type: Boolean, default: false },
  inventoryMode: { type: String, enum: inventoryModes, default: 'SMART_ADVISORY' },
  defaultLanguage: { type: String, enum: ['en', 'hi', 'mr'], default: 'en' },
  operationalAlertTimings: { type: Schema.Types.Mixed, default: undefined },
  active: { type: Boolean, default: true }
}, { timestamps: true });

export interface RestaurantDoc {
  _id: Types.ObjectId;
  name: string;
  slug: string;
  description: string;
  logoUrl: string;
  brandColor?: string;
  bannerUrl?: string;
  welcomeTagline?: string;
  gstin?: string;
  gstPercentage?: number;
  upiId?: string;
  googleReviewUrl?: string;
  autoConfirmPayments?: boolean;
  upiPaymentsEnabled?: boolean;
  paymentGateway?: 'direct_upi' | 'razorpay' | 'cashfree' | 'paytm' | 'custom';
  gatewayEnvironment?: 'sandbox' | 'production';
  gatewayWebsiteName?: string;
  gatewayKeyId?: string;
  gatewayKeySecret?: string;
  webhookSecret?: string;
  enableDishReviews?: boolean;
  showNutritionOnMenu?: boolean;
  showServingSizeOnMenu?: boolean;
  requireCustomerOtp?: boolean;
  inventoryMode?: InventoryMode;
  defaultLanguage?: 'en' | 'hi' | 'mr';
  active: boolean;
}
export const Restaurant = model('Restaurant', restaurantSchema);
