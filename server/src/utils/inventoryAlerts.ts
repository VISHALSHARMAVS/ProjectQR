import type { Types } from 'mongoose';
import { MenuItem } from '../models/MenuItem.js';
import { Recipe, RestaurantIngredient } from '../models/RecipeAndInventory.js';
import { recipeCapacity, stockStatus } from './inventoryIntelligence.js';

export async function inventoryAlerts(restaurantId: Types.ObjectId, path: string) {
  const [ingredients, recipes] = await Promise.all([
    RestaurantIngredient.find({ restaurantId, active: true })
      .select('name currentStockQty lowStockThresholdQty').lean(),
    Recipe.find({ restaurantId }).select('menuItemId ingredients yieldServings').lean()
  ]);
  const balances = new Map(ingredients.map(i => [String(i._id), i]));
  const affected = new Map<string, Set<string>>();
  const blocked = new Set<string>();
  for (const recipe of recipes) {
    const capacity = recipeCapacity(recipe.ingredients, recipe.yieldServings, balances);
    for (const line of recipe.ingredients) {
      const id = String(line.restaurantIngredientId);
      const ingredient = balances.get(id);
      if (!ingredient) continue;
      if (capacity.possibleServings === 0 && capacity.limitingIngredients.includes(ingredient.name)) {
        blocked.add(id);
      }
      if (!affected.has(id)) affected.set(id, new Set());
      affected.get(id)!.add(String(recipe.menuItemId));
    }
  }
  const warnings = ingredients.filter(i => blocked.has(String(i._id)) ||
    stockStatus(i.currentStockQty, i.lowStockThresholdQty) !== 'HEALTHY');
  if (!warnings.length) return [];
  const ids = new Set(warnings.flatMap(i => [...(affected.get(String(i._id)) ?? [])]));
  const menu = ids.size ? await MenuItem.find({ restaurantId, _id: { $in: [...ids] } })
    .select('name').sort({ name: 1 }).lean() : [];
  const names = new Map(menu.map(i => [String(i._id), i.name]));
  return warnings.map(i => {
    const id = String(i._id);
    const unavailable = i.currentStockQty <= 0 || blocked.has(id);
    const dishes = [...(affected.get(id) ?? [])].map(key => names.get(key)).filter(Boolean).sort();
    const label = i.currentStockQty < 0 ? 'Stock deficit' : i.currentStockQty === 0 ? 'Out of stock'
      : unavailable ? 'Below one portion' : 'Low stock';
    const more = dishes.length > 3 ? ' +' + (dishes.length - 3) + ' more' : '';
    return {
      id: 'inventory:' + id, kind: 'inventory' as const, tableLabel: label,
      title: i.name + (dishes.length ? ' · ' + dishes.slice(0, 3).join(', ') + more : ''),
      elapsedMinutes: 0, level: 'initial' as const, sequence: unavailable ? 2 : 1, path
    };
  });
}
