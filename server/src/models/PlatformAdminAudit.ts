import { model, Schema, Types } from 'mongoose';

const platformAdminAuditSchema = new Schema({
  actor: { type: String, required: true, maxlength: 120 },
  action: { type: String, required: true, maxlength: 80 },
  targetType: { type: String, required: true, enum: ['restaurant', 'subscription', 'plan', 'master_menu_item'] },
  targetId: { type: String, required: true, maxlength: 100 },
  reason: { type: String, required: true, trim: true, minlength: 4, maxlength: 500 },
  before: { type: Schema.Types.Mixed, default: null },
  after: { type: Schema.Types.Mixed, default: null },
  requestId: { type: String, maxlength: 100, default: '' }
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

platformAdminAuditSchema.index({ createdAt: -1 });
platformAdminAuditSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });

export interface PlatformAdminAuditDoc {
  _id: Types.ObjectId;
  actor: string;
  action: string;
  targetType: 'restaurant' | 'subscription' | 'plan' | 'master_menu_item';
  targetId: string;
  reason: string;
  before: unknown;
  after: unknown;
  requestId: string;
  createdAt: Date;
}

export const PlatformAdminAudit = model<PlatformAdminAuditDoc>('PlatformAdminAudit', platformAdminAuditSchema);
