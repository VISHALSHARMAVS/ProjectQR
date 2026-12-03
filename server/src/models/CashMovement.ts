import { model, Schema, Types } from 'mongoose';

export const cashMovementTypes = ['OPENING_FLOAT', 'PAY_IN', 'PAY_OUT', 'SAFE_DROP'] as const;
export type CashMovementType = typeof cashMovementTypes[number];

const cashMovementSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/, index: true },
  type: { type: String, enum: cashMovementTypes, required: true },
  amountPaise: { type: Number, required: true, min: 1, max: 100000000, validate: Number.isSafeInteger },
  reason: { type: String, required: true, trim: true, minlength: 2, maxlength: 200 },
  recordedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  recordedByName: { type: String, required: true, trim: true, maxlength: 100 }
}, { timestamps: true });

cashMovementSchema.index({ restaurantId: 1, date: 1, createdAt: 1 });

export interface CashMovementDoc {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  date: string;
  type: CashMovementType;
  amountPaise: number;
  reason: string;
  recordedByUserId: Types.ObjectId;
  recordedByName: string;
  createdAt: Date;
}

export const CashMovement = model<CashMovementDoc>('CashMovement', cashMovementSchema);
