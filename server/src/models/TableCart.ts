import { model, Schema, Types } from 'mongoose';

const tableCartItemSchema = new Schema({
  menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true },
  name: { type: String, required: true },
  unitPricePaise: { type: Number, required: true },
  quantity: { type: Number, required: true, min: 1 },
  selectedVariant: {
    type: new Schema({ name: { type: String, required: true }, pricePaise: { type: Number, required: true } }, { _id: false }),
    default: null
  },
  selectedAddons: {
    type: [new Schema({ name: { type: String, required: true }, pricePaise: { type: Number, required: true } }, { _id: false })],
    default: []
  },
  notes: { type: String, default: '' },
  lineKey: { type: String, default: '' },
  addedByName: { type: String, default: 'Guest' },
  addedByCustomerId: { type: Schema.Types.ObjectId, ref: 'Customer' }
}, { _id: false });

const tableCartSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  tableId: { type: Schema.Types.ObjectId, ref: 'DiningTable', required: true, index: true },
  tabId: { type: String, required: true, default: 'main', index: true },
  items: { type: [tableCartItemSchema], default: [] },
  generation: { type: Number, default: 1 },
  activeCheckout: {
    type: new Schema({
      claimKey: { type: String, required: true },
      idempotencyKey: { type: String, required: true },
      sessionId: { type: Schema.Types.ObjectId, required: true },
      claimedAt: { type: Date, required: true }
    }, { _id: false }),
    default: null
  },
  lastCompletedCheckout: {
    type: new Schema({
      generation: { type: Number, required: true },
      orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
      snapshotSignature: { type: String, required: true },
      completedAt: { type: Date, required: true }
    }, { _id: false }),
    default: null
  }
}, { timestamps: true });
tableCartSchema.index({ restaurantId: 1, tableId: 1, tabId: 1 }, { unique: true });

export interface TableCartItemDoc {
  menuItemId: Types.ObjectId;
  name: string;
  unitPricePaise: number;
  quantity: number;
  selectedVariant?: { name: string; pricePaise: number } | null;
  selectedAddons?: { name: string; pricePaise: number }[];
  notes?: string;
  lineKey?: string;
  addedByName?: string;
  addedByCustomerId?: Types.ObjectId;
}

export interface TableCartDoc {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  tableId: Types.ObjectId;
  tabId?: string;
  items: TableCartItemDoc[];
  generation?: number;
  activeCheckout?: {
    claimKey: string;
    idempotencyKey: string;
    sessionId: Types.ObjectId;
    claimedAt: Date;
  } | null;
  lastCompletedCheckout?: {
    generation: number;
    orderId: Types.ObjectId;
    snapshotSignature: string;
    completedAt: Date;
  } | null;
  updatedAt: Date;
}

export const TableCart = model('TableCart', tableCartSchema);
