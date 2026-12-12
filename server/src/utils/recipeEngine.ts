import type { Types } from 'mongoose';
import { withInventoryWrite } from './inventoryWrite.js';
import {
  IngredientStockLedger,
  Recipe,
  RestaurantIngredient,
  type IngredientUnit,
  type RestaurantIngredientDoc
} from '../models/RecipeAndInventory.js';

export function resolveBaseUnit(unit: IngredientUnit): 'g' | 'ml' | 'pcs' {
  if (unit === 'kg' || unit === 'g') return 'g';
  if (unit === 'l' || unit === 'ml') return 'ml';
  return 'pcs';
}

export function convertToBaseQty(quantity: number, unit: IngredientUnit): number {
  if (unit === 'kg' || unit === 'l') return quantity * 1000;
  return quantity;
}

export interface ComputedRecipeMetrics {
  computedCostPaise: number;
  computedNutritionPerServing: {
    caloriesKcal: number | null;
    proteinG: number | null;
    carbsG: number | null;
    fatG: number | null;
    fiberG: number | null;
  };
  hasNutritionData: boolean;
}

export function computeRecipeMetrics(
  lines: { restaurantIngredientId: string; baseQty: number; wastagePercent?: number }[],
  ingredientMap: Map<string, RestaurantIngredientDoc>,
  yieldServings: number
): ComputedRecipeMetrics {
  const safeYield = Math.max(0.1, yieldServings || 1);
  let totalCostPaise = 0;
  let cal = 0;
  let pro = 0;
  let carb = 0;
  let fat = 0;
  let fib = 0;
  let hasNutritionData = false;

  for (const line of lines) {
    const ing = ingredientMap.get(line.restaurantIngredientId);
    if (!ing) continue;
    const wastageFactor = 1 + Math.min(80, Math.max(0, line.wastagePercent ?? 0)) / 100;
    const effectiveQty = line.baseQty * wastageFactor;
    totalCostPaise += effectiveQty * (ing.costPerBaseUnitPaise || 0);

    const nut = ing.nutritionPer100;
    if (nut && (nut.caloriesKcal !== null && nut.caloriesKcal !== undefined)) {
      hasNutritionData = true;
      const factor = ing.baseUnit === 'pcs' ? line.baseQty : line.baseQty / 100;
      cal += (nut.caloriesKcal ?? 0) * factor;
      pro += (nut.proteinG ?? 0) * factor;
      carb += (nut.carbsG ?? 0) * factor;
      fat += (nut.fatG ?? 0) * factor;
      fib += (nut.fiberG ?? 0) * factor;
    }
  }

  const round1 = (n: number) => Math.round((n / safeYield) * 10) / 10;

  return {
    computedCostPaise: Math.round(totalCostPaise / safeYield),
    computedNutritionPerServing: hasNutritionData
      ? {
          caloriesKcal: Math.round(cal / safeYield),
          proteinG: round1(pro),
          carbsG: round1(carb),
          fatG: round1(fat),
          fiberG: round1(fib)
        }
      : { caloriesKcal: null, proteinG: null, carbsG: null, fatG: null, fiberG: null },
    hasNutritionData
  };
}

/**
 * Deducts recipe-linked ingredient inventory when an order is placed.
 * Non-blocking for dishes without recipes so existing QR ordering stays 100% compatible.
 */
export async function deductRecipeInventoryForOrder(params: {
  restaurantId: string | Types.ObjectId;
  orderId: string | Types.ObjectId;
  items: { menuItemId: string | Types.ObjectId; quantity: number }[];
}): Promise<void> {
  const menuIds = params.items.map((i) => i.menuItemId);
  const recipes = await Recipe.find({
    restaurantId: params.restaurantId,
    menuItemId: { $in: menuIds }
  }).lean();
  if (!recipes.length) return;

  const recipeByMenuId = new Map(recipes.map((r) => [String(r.menuItemId), r]));
  const totalDeductions = new Map<string, number>();

  for (const item of params.items) {
    const recipe = recipeByMenuId.get(String(item.menuItemId));
    if (!recipe) continue;
    const yieldDiv = Math.max(0.1, recipe.yieldServings || 1);
    for (const line of recipe.ingredients) {
      const wastageFactor = 1 + Math.min(80, Math.max(0, line.wastagePercent ?? 0)) / 100;
      const delta = (line.baseQty * wastageFactor * item.quantity) / yieldDiv;
      const key = String(line.restaurantIngredientId);
      totalDeductions.set(key, (totalDeductions.get(key) ?? 0) + delta);
    }
  }

  await withInventoryWrite(String(params.restaurantId), async session => {
    // A previously recorded order/ingredient pair must never deduct twice.
    const existing = await IngredientStockLedger.find({restaurantId:params.restaurantId,orderId:params.orderId,type:'ORDER_CONSUMPTION'}).select('restaurantIngredientId').session(session).lean();
    const processed = new Set(existing.map(x=>String(x.restaurantIngredientId)));
    for (const [ingId, qty] of totalDeductions.entries()) {
      const rounded = Math.round(qty * 100) / 100;
      if (rounded <= 0 || processed.has(ingId)) continue;
      const updated = await RestaurantIngredient.findOneAndUpdate(
        { _id: ingId, restaurantId: params.restaurantId },
        { $inc: { currentStockQty: -rounded } },
        { returnDocument: 'after', ...(session ? {session} : {}) }
      ).lean();
      if (updated) {
        await IngredientStockLedger.create([{
          restaurantId: params.restaurantId, restaurantIngredientId: updated._id, type: 'ORDER_CONSUMPTION',
          deltaBaseQty: -rounded, balanceAfterQty: updated.currentStockQty,
          unitCostPaise: updated.costPerBaseUnitPaise,
          orderId: params.orderId, note: 'Auto-deducted on order'
        }],session ? {session} : {});
      }
    }
  });
}
