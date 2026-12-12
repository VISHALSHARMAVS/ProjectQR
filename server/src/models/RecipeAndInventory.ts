import { model, Schema, Types } from 'mongoose';

export const ingredientUnits = ['g', 'kg', 'ml', 'l', 'pcs'] as const;
export type IngredientUnit = typeof ingredientUnits[number];

const nutritionPer100Schema = new Schema({
  caloriesKcal: { type: Number, min: 0, max: 5000, default: null },
  proteinG: { type: Number, min: 0, max: 500, default: null },
  carbsG: { type: Number, min: 0, max: 500, default: null },
  fatG: { type: Number, min: 0, max: 500, default: null },
  fiberG: { type: Number, min: 0, max: 500, default: null }
}, { _id: false });

const restaurantIngredientSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  masterIngredientId: { type: Schema.Types.ObjectId, ref: 'MasterIngredient', default: null },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  normalizedName: { type: String, required: true, trim: true },
  baseUnit: { type: String, enum: ['g', 'ml', 'pcs'], required: true, default: 'g' },
  currentStockQty: { type: Number, default: 0 },
  lowStockThresholdQty: { type: Number, min: 0, default: 0 },
  leadTimeDays: { type: Number, min: 0, max: 365, default: 0 },
  safetyStockQty: { type: Number, min: 0, default: 0 },
  purchasePackQty: { type: Number, min: 0, default: 0 },
  costPerBaseUnitPaise: { type: Number, min: 0, default: 0 },
  nutritionPer100: { type: nutritionPer100Schema, default: () => ({}) },
  active: { type: Boolean, default: true, index: true }
}, { timestamps: true });

restaurantIngredientSchema.index({ restaurantId: 1, normalizedName: 1 }, { unique: true });

const recipeIngredientLineSchema = new Schema({
  restaurantIngredientId: { type: Schema.Types.ObjectId, ref: 'RestaurantIngredient', required: true },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  quantity: { type: Number, required: true, min: 0.001, max: 100000 },
  unit: { type: String, enum: ingredientUnits, required: true },
  baseQty: { type: Number, required: true, min: 0 },
  wastagePercent: { type: Number, min: 0, max: 80, default: 0 }
}, { _id: false });

const recipeSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true },
  version: { type: Number, required: true, default: 1, min: 1 },
  yieldServings: { type: Number, required: true, min: 0.1, max: 100, default: 1 },
  instructions: { type: String, trim: true, maxlength: 2000, default: '' },
  ingredients: { type: [recipeIngredientLineSchema], default: [] },
  computedCostPaise: { type: Number, min: 0, default: 0 },
  computedNutritionPerServing: { type: nutritionPer100Schema, default: () => ({}) },
  nutritionSource: { type: String, enum: ['RECIPE_CALCULATED', 'STANDARD_ESTIMATE', 'MANUAL'], default: 'RECIPE_CALCULATED' },
  updatedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

recipeSchema.index({ restaurantId: 1, menuItemId: 1 }, { unique: true });

const ingredientStockLedgerSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  restaurantIngredientId: { type: Schema.Types.ObjectId, ref: 'RestaurantIngredient', required: true, index: true },
  type: { type: String, enum: ['PURCHASE', 'ORDER_CONSUMPTION', 'ORDER_ROLLBACK', 'WASTAGE', 'ADJUSTMENT'], required: true },
  deltaBaseQty: { type: Number, required: true },
  balanceAfterQty: { type: Number, required: true },
  unitCostPaise: { type: Number, min: 0, default: 0 },
  orderId: { type: Schema.Types.ObjectId, ref: 'Order', default: null },
  note: { type: String, trim: true, maxlength: 250, default: '' },
  actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: { createdAt: true, updatedAt: false } });

ingredientStockLedgerSchema.index({ restaurantId: 1, createdAt: -1 });

export const RestaurantIngredient = model('RestaurantIngredient', restaurantIngredientSchema);
export const Recipe = model('Recipe', recipeSchema);
export const IngredientStockLedger = model('IngredientStockLedger', ingredientStockLedgerSchema);

export interface RestaurantIngredientDoc {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  masterIngredientId?: Types.ObjectId | null;
  name: string;
  normalizedName: string;
  baseUnit: 'g' | 'ml' | 'pcs';
  currentStockQty: number;
  lowStockThresholdQty: number;
  leadTimeDays?: number;
  safetyStockQty?: number;
  purchasePackQty?: number;
  costPerBaseUnitPaise: number;
  nutritionPer100?: {
    caloriesKcal?: number | null;
    proteinG?: number | null;
    carbsG?: number | null;
    fatG?: number | null;
    fiberG?: number | null;
  };
  active: boolean;
}
