import { randomUUID } from 'node:crypto';
import { model, Schema, Types } from 'mongoose';

const tableSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  label: { type: String, required: true, trim: true, maxlength: 40 },
  tableType: { type: String, enum: ['DINE_IN', 'ROOM'], default: 'DINE_IN' },
  roomNumber: { type: String, trim: true, maxlength: 20, default: '' },
  qrToken: { type: String, required: true, unique: true, index: true },
  capacity: { type: Number, min: 1, max: 50, default: null },
  active: { type: Boolean, default: true },
  needsClearing: { type: Boolean, default: false },
  clearingNeededAt: { type: Date, default: null },
  clearedAt: { type: Date, default: null },
  clearedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  avgTurnaroundMinutes: { type: Number, min: 1, max: 600, default: null },
  turnaroundSampleCount: { type: Number, min: 0, default: 0 },
  currentPin: { type: String, trim: true, default: null },
  currentPinExpiresAt: { type: Date, default: null },
  currentVisitId: { type: String, default: () => randomUUID(), index: true },
  stateVersion: { type: Number, default: 0 }
}, { timestamps: true });
tableSchema.index({ restaurantId: 1, label: 1 }, { unique: true });

export interface DiningTableDoc {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  label: string;
  tableType?: 'DINE_IN' | 'ROOM';
  roomNumber?: string;
  qrToken: string;
  capacity?: number | null;
  active: boolean;
  needsClearing?: boolean;
  clearingNeededAt?: Date | null;
  clearedAt?: Date | null;
  clearedBy?: Types.ObjectId | null;
  avgTurnaroundMinutes?: number | null;
  turnaroundSampleCount?: number;
  currentPin?: string | null;
  currentPinExpiresAt?: Date | null;
  currentVisitId?: string | null;
  stateVersion?: number;
}
export const DiningTable = model('DiningTable', tableSchema);
