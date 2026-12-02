import { model, Schema, Types } from 'mongoose';

const dishPairingSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  itemA: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true },
  itemB: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true },
  count: { type: Number, default: 1, min: 1 }
}, { timestamps: true });

dishPairingSchema.index({ restaurantId: 1, itemA: 1, itemB: 1 }, { unique: true });
dishPairingSchema.index({ restaurantId: 1, itemB: 1, count: -1 });

export interface DishPairingDoc {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  itemA: Types.ObjectId;
  itemB: Types.ObjectId;
  count: number;
}

export const DishPairing = model('DishPairing', dishPairingSchema);
