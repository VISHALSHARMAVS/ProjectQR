export type StockStatus = 'SHORTAGE' | 'OUT' | 'LOW' | 'HEALTHY';
export function stockStatus(stock: number, threshold: number): StockStatus {
  if (stock < 0) return 'SHORTAGE';
  if (stock === 0) return 'OUT';
  return threshold > 0 && stock <= threshold ? 'LOW' : 'HEALTHY';
}
export function reorderSuggestion(stock: number, threshold: number, consumption30d: number, unit: 'pcs' | 'g' | 'ml') {
  const daily = Math.max(0, consumption30d) / 30;
  const target = Math.max(threshold, daily * 7);
  const precision = unit === 'pcs' ? 1 : 100;
  const reorderQty = Math.max(0, Math.ceil((target - stock) * precision) / precision);
  return { averageDailyUse: daily, daysOfCover: daily > 0 ? Math.max(0,stock) / daily : null, reorderQty };
}
export function recipeCapacity(lines: { restaurantIngredientId: unknown; baseQty: number; wastagePercent?: number }[], yieldServings: number, inventory: Map<string, { currentStockQty: number; name: string }>) {
  const required = new Map<string, number>();
  for (const line of lines) {
    const key = String(line.restaurantIngredientId);
    const qty = line.baseQty * (1 + Math.min(80, Math.max(0,line.wastagePercent ?? 0))/100) / Math.max(0.1,yieldServings || 1);
    if (qty > 0) required.set(key,(required.get(key) ?? 0) + qty);
  }
  if (!required.size) return { possibleServings: null, limitingIngredients: [] as string[] };
  const capacity = [...required].map(([id, qty]) => {
    const ingredient = inventory.get(id);
    return { name: ingredient?.name ?? 'Missing ingredient', servings: Math.max(0, Math.floor((Math.max(0,ingredient?.currentStockQty ?? 0) + 1e-9)/qty)) };
  });
  const possibleServings = Math.min(...capacity.map(x=>x.servings));
  return { possibleServings, limitingIngredients: capacity.filter(x=>x.servings===possibleServings).map(x=>x.name) };
}
