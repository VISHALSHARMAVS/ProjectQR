import type { Types } from 'mongoose';
import type { InventoryMode } from '../models/Restaurant.js';
import { Recipe, RestaurantIngredient } from '../models/RecipeAndInventory.js';
import { recipeCapacity } from '../utils/inventoryIntelligence.js';

type Dish = { available: boolean; dailyStock?: number | null };
type Capacity = ReturnType<typeof recipeCapacity>;

export function dishAvailability(
  item: Dish,
  capacity: Capacity = { possibleServings: null, limitingIngredients: [] },
  inventoryMode: InventoryMode = 'SMART_ADVISORY'
) {
  const dailyStock = item.dailyStock ?? null;
  const { possibleServings } = capacity;
  const limit = inventoryMode === 'AUTOMATIC_STRICT' && possibleServings !== null
    ? Math.min(dailyStock ?? Infinity, possibleServings)
    : dailyStock;
  const sellableQty = item.available ? limit : 0;
  const reason = !item.available ? 'MANUAL_OFF'
    : dailyStock === 0 ? 'DAILY_LIMIT'
    : limit === 0 ? 'RECIPE_LIMIT'
    : dailyStock === null && possibleServings === null ? 'UNTRACKED'
    : inventoryMode === 'SMART_ADVISORY' && possibleServings === 0 ? 'ADVISORY'
    : 'AVAILABLE';
  return { ...capacity, inventoryMode, manualAvailable: item.available, available: sellableQty !== 0,
    dailyStock, sellableQty, reason };
}

export function guestAvailability({ available, sellableQty }: ReturnType<typeof dishAvailability>) {
  return { available, sellableQty };
}

export async function menuAvailability<T extends Dish & { _id: Types.ObjectId }>(
  restaurantId: Types.ObjectId | string, items: T[], guest: boolean
) {
  const { Restaurant } = await import('../models/Restaurant.js');
  const restaurant = await Restaurant.findById(restaurantId).select('inventoryMode').lean();
  const mode = restaurant?.inventoryMode ?? 'SMART_ADVISORY';
  const recipes = guest && mode !== 'AUTOMATIC_STRICT' ? [] : await Recipe.find({
    restaurantId, menuItemId: { $in: items.map(item => item._id) }
  }).select('menuItemId ingredients yieldServings').lean();
  const byDish = new Map(recipes.map(recipe => [String(recipe.menuItemId), recipe]));
  const ids = recipes.flatMap(recipe => recipe.ingredients.map(line => line.restaurantIngredientId));
  const ingredients = ids.length ? await RestaurantIngredient.find({
    restaurantId, active: true, _id: { $in: ids }
  }).select('name currentStockQty').lean() : [];
  const inventory = new Map(ingredients.map(row => [String(row._id), row]));
  return items.map(item => {
    const recipe = byDish.get(String(item._id));
    const capacity = recipe && recipeCapacity(recipe.ingredients, recipe.yieldServings, inventory);
    const availability = dishAvailability(item, capacity, mode);
    return { ...item, ...(guest ? guestAvailability(availability) : availability) };
  });
}
