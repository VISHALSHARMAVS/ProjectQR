import { portionRequirements } from './recipeEngine.js';

export type StockStatus = 'SHORTAGE' | 'OUT' | 'LOW' | 'HEALTHY';
export function stockStatus(stock: number, threshold: number): StockStatus {
  if (stock < 0) return 'SHORTAGE';
  if (stock === 0) return 'OUT';
  return threshold > 0 && stock <= threshold ? 'LOW' : 'HEALTHY';
}
interface PurchaseSettings {
  leadTimeDays?: number;
  safetyStockQty?: number;
  purchasePackQty?: number;
}

export function reorderSuggestion(
  stock: number, threshold: number, consumption30d: number, unit: 'pcs' | 'g' | 'ml',
  { leadTimeDays = 0, safetyStockQty = 0, purchasePackQty = 0 }: PurchaseSettings = {}
) {
  const daily = Math.max(0, consumption30d) / 30;
  const targetQty = Math.max(threshold, daily * (7 + leadTimeDays) + safetyStockQty);
  const step = purchasePackQty || (unit === 'pcs' ? 1 : 0.01);
  // Avoid an extra pack for values like 0.30000000000000004 / 0.1.
  const steps = Math.ceil(Number((Math.max(0, targetQty - stock) / step).toPrecision(14)));
  const reorderQty = Number((steps * step).toFixed(2));
  return {
    leadTimeDays, safetyStockQty, purchasePackQty, targetQty, reorderQty,
    packCount: purchasePackQty ? steps : null,
    averageDailyUse: daily, daysOfCover: daily > 0 ? Math.max(0, stock) / daily : null
  };
}
export function recipeCapacity(lines: { restaurantIngredientId: unknown; baseQty: number; wastagePercent?: number }[], yieldServings: number, inventory: Map<string, { currentStockQty: number; name: string }>) {
  const required = portionRequirements(lines, yieldServings);
  if (!required.size) return { possibleServings: null, limitingIngredients: [] as string[] };
  const capacity = [...required].map(([id, qty]) => {
    const ingredient = inventory.get(id);
    const ratio = Math.max(0, ingredient?.currentStockQty ?? 0) / qty;
    return { name: ingredient?.name ?? 'Missing ingredient', servings: Math.floor(Number(ratio.toPrecision(15))) };
  });
  const possibleServings = Math.min(...capacity.map(x=>x.servings));
  return { possibleServings, limitingIngredients: capacity.filter(x=>x.servings===possibleServings).map(x=>x.name) };
}
