import type { Types } from 'mongoose';
import {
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


type RecipeLine = { restaurantIngredientId: unknown; baseQty: number; wastagePercent?: number };

export function portionRequirements(lines: RecipeLine[], yieldServings: number) {
  const required = new Map<string, number>();
  const servings = Math.max(0.1, yieldServings || 1);
  for (const line of lines) {
    const id = String(line.restaurantIngredientId);
    const factor = 1 + Math.min(80, Math.max(0, line.wastagePercent ?? 0)) / 100;
    const quantity = line.baseQty * factor / servings;
    if (quantity > 0) required.set(id, (required.get(id) ?? 0) + quantity);
  }
  return required;
}

export function cartRequirements(
  items: { menuItemId: Types.ObjectId; quantity: number }[],
  recipes: { menuItemId: Types.ObjectId; yieldServings: number; ingredients: {
    restaurantIngredientId: Types.ObjectId; baseQty: number; wastagePercent?: number
  }[] }[]
) {
  const byDish = new Map(recipes.map(recipe => [String(recipe.menuItemId), recipe]));
  const required = new Map<string, number>();
  for (const item of items) {
    const recipe = byDish.get(String(item.menuItemId));
    if (!recipe) continue;
    for (const [id, qty] of portionRequirements(recipe.ingredients, recipe.yieldServings)) {
      required.set(id, (required.get(id) ?? 0) + qty * item.quantity);
    }
  }
  return required;
}
