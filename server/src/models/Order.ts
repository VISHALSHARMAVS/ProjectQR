import { model, Schema, Types } from 'mongoose';

export const orderStatuses = ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'DELIVERED', 'REJECTED'] as const;
export type OrderStatus = typeof orderStatuses[number];

const orderItemSchema = new Schema({
  menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true },
  ean: { type: String, trim: true, uppercase: true, maxlength: 32, default: '' },
  name: { type: String, required: true },
  unitPricePaise: { type: Number, required: true, min: 0 },
  quantity: { type: Number, required: true, min: 1, max: 50 },
  selectedVariant: {
    type: new Schema({ name: { type: String, required: true }, pricePaise: { type: Number, required: true } }, { _id: false }),
    default: null
  },
  selectedAddons: {
    type: [new Schema({ name: { type: String, required: true }, pricePaise: { type: Number, required: true } }, { _id: false })],
    default: []
  },
  notes: { type: String, trim: true, maxlength: 250, default: '' },
  subtotalPaise: { type: Number, required: true, min: 0 }
}, { _id: false });

const statusEventSchema = new Schema({
  status: { type: String, enum: orderStatuses, required: true },
  at: { type: Date, required: true, default: Date.now },
  note: { type: String, trim: true, maxlength: 300, default: '' }
}, { _id: false });

const inventorySnapshotSchema = new Schema({
  daily: { type: [new Schema({
    menuItemId: { type: String, required: true },
    quantity: { type: Number, required: true }
  }, { _id: false })], default: [] },
  ingredients: { type: [new Schema({
    restaurantIngredientId: { type: String, required: true },
    quantity: { type: Number, required: true },
    unitCostPaise: { type: Number, required: true }
  }, { _id: false })], default: [] }
}, { _id: false });

const orderSchema = new Schema({
  inventorySnapshot: { type: inventorySnapshotSchema, select: false, immutable: true, default: null },
  inventoryState: { type: String, enum: ['RESERVED', 'CONSUMED', 'RELEASED'], default: null },
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  tableId: { type: Schema.Types.ObjectId, ref: 'DiningTable', required: true },
  visitId: { type: String, default: null, index: true },
  customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: false, default: null },
  customerSessionId: { type: Schema.Types.ObjectId, ref: 'CustomerSession', required: false, default: null },
  createdByStaffId: { type: Schema.Types.ObjectId, ref: 'User', required: false, default: null },
  tabId: { type: String, default: 'main', index: true },
  tabLabel: { type: String, default: 'Main Table' },
  idempotencyKey: { type: String, required: true, maxlength: 80 },
  checkoutClaimKey: { type: String, default: null },
  orderNumber: { type: String, required: true },
  items: { type: [orderItemSchema], required: true, validate: (items: unknown[]) => items.length > 0 },
  status: { type: String, enum: orderStatuses, default: 'NEW', required: true, index: true },
  statusHistory: { type: [statusEventSchema], default: () => [{ status: 'NEW', at: new Date() }] },
  subtotalPaise: { type: Number, required: true, min: 0 },
  totalPaise: { type: Number, required: true, min: 0 },
  paymentStatus: { type: String, enum: ['UNPAID', 'PAID'], default: 'UNPAID', index: true },
  paymentMethod: { type: String, enum: ['CASH', 'UPI', 'CARD', 'ROOM_CHARGE', 'OTHER'], default: null },
  orderType: { type: String, enum: ['DINE_IN', 'ROOM_SERVICE'], default: 'DINE_IN' },
  roomNumber: { type: String, trim: true, maxlength: 20, default: '' },
  discountPaise: { type: Number, min: 0, default: 0 },
  discountReason: { type: String, trim: true, maxlength: 100, default: '' },
  finalPaidPaise: { type: Number, min: 0, default: 0 },
  settledAt: { type: Date, default: null },
  settledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  autoConfirmed: { type: Boolean, default: false },
  gatewayOrderId: { type: String, trim: true, default: '' },
  gatewayPaymentId: { type: String, trim: true, default: '' },
  transactionReference: { type: String, trim: true, default: '' },
  notes: { type: String, trim: true, maxlength: 500, default: '' },
  rejectionReason: { type: String, trim: true, maxlength: 300, default: '' },
  rejectedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  rejectedByName: { type: String, trim: true, maxlength: 100, default: '' },
  rejectedAt: { type: Date, default: null },
  estimatedMinMinutes: { type: Number, min: 1, max: 600, default: null },
  estimatedMaxMinutes: { type: Number, min: 1, max: 600, default: null },
  extraPrepMinutes: { type: Number, min: 0, max: 180, default: 0 }
}, { timestamps: true, autoIndex: false });
orderSchema.index({ restaurantId: 1, createdAt: -1 });
orderSchema.index({ restaurantId: 1, status: 1, createdAt: 1 });
orderSchema.index({ restaurantId: 1, createdAt: -1, _id: -1 });
orderSchema.index({ restaurantId: 1, status: 1, createdAt: 1, _id: 1 });
orderSchema.index({ restaurantId: 1, paymentStatus: 1, settledAt: -1 });
orderSchema.index({ restaurantId: 1, orderNumber: 1 }, { unique: true });
orderSchema.index(
  { customerSessionId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { customerSessionId: { $type: 'objectId' } } }
);
orderSchema.index(
  { restaurantId: 1, checkoutClaimKey: 1 },
  { unique: true, partialFilterExpression: { checkoutClaimKey: { $type: 'string' } } }
);

export interface OrderItemSnapshot {
  menuItemId: Types.ObjectId;
  ean?: string;
  name: string;
  unitPricePaise: number;
  quantity: number;
  selectedVariant?: { name: string; pricePaise: number } | null;
  selectedAddons?: { name: string; pricePaise: number }[];
  notes: string;
  subtotalPaise: number;
}
export interface OrderDoc {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  tableId: Types.ObjectId;
  visitId?: string | null;
  customerId?: Types.ObjectId | null;
  customerSessionId?: Types.ObjectId | null;
  createdByStaffId?: Types.ObjectId | null;
  tabId?: string;
  tabLabel?: string;
  idempotencyKey: string;
  checkoutClaimKey?: string | null;
  orderNumber: string;
  items: OrderItemSnapshot[];
  status: OrderStatus;
  statusHistory: { status: OrderStatus; at: Date; note: string }[];
  subtotalPaise: number;
  totalPaise: number;
  paymentStatus: 'UNPAID' | 'PAID';
  paymentMethod?: 'CASH' | 'UPI' | 'CARD' | 'ROOM_CHARGE' | 'OTHER' | null;
  orderType?: 'DINE_IN' | 'ROOM_SERVICE';
  roomNumber?: string;
  discountPaise?: number;
  discountReason?: string;
  finalPaidPaise?: number;
  settledAt?: Date | null;
  settledBy?: Types.ObjectId | null;
  autoConfirmed?: boolean;
  gatewayOrderId?: string;
  gatewayPaymentId?: string;
  transactionReference?: string;
  notes: string;
  rejectionReason: string;
  rejectedByUserId?: Types.ObjectId | null;
  rejectedByName?: string;
  rejectedAt?: Date | null;
  estimatedMinMinutes?: number | null;
  estimatedMaxMinutes?: number | null;
  extraPrepMinutes?: number;
  createdAt: Date;
  updatedAt: Date;
}
export const Order = model('Order', orderSchema);
