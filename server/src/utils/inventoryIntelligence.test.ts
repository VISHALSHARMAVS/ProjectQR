import { describe, expect, it } from 'vitest';
import { reorderSuggestion } from './inventoryIntelligence.js';

describe('purchase recommendations', () => {
  it('rounds demand up to whole pieces, including the recorded shortage', () => {
    expect(reorderSuggestion(-2, 0, 2, 'pcs').reorderQty).toBe(3);
  });

  it('preserves fractional weight and recommends zero when stocked', () => {
    expect(reorderSuggestion(-2, 0, 2, 'g').reorderQty).toBe(2.47);
    expect(reorderSuggestion(3, 0, 2, 'pcs').reorderQty).toBe(0);
  });

  it('adds delivery demand and safety stock before rounding to full packs', () => {
    expect(reorderSuggestion(4, 3, 60, 'pcs', { leadTimeDays: 2, safetyStockQty: 1, purchasePackQty: 6 }))
      .toMatchObject({ averageDailyUse: 2, targetQty: 19, reorderQty: 18, packCount: 3 });
  });

  it('handles missing demand, a higher threshold and exact pack multiples', () => {
    expect(reorderSuggestion(2, 8, 0, 'pcs', { purchasePackQty: 6 })).toMatchObject({ reorderQty: 6, daysOfCover: null });
    expect(reorderSuggestion(0, 0, 0, 'ml', { safetyStockQty: 0.3, purchasePackQty: 0.1 }))
      .toMatchObject({ reorderQty: 0.3, packCount: 3 });
    expect(reorderSuggestion(0, 0, 0, 'g').reorderQty).toBe(0);
  });
});

describe('portion requirements', () => {
  it('uses the same yield and duplicate ingredient amounts for capacity and admission', async () => {
    const { recipeCapacity } = await import('./inventoryIntelligence.js');
    const { cartRequirements } = await import('./recipeEngine.js');
    const { Types } = await import('mongoose');
    const menuItemId = new Types.ObjectId();
    const restaurantIngredientId = new Types.ObjectId();
    const line = { restaurantIngredientId, baseQty: 0.3, wastagePercent: 10 };
    const recipe = { menuItemId, ingredients: [line, line], yieldServings: 3 };
    const stock = new Map([[String(restaurantIngredientId), { name: 'Saffron', currentStockQty: 0.66 }]]);
    expect(recipeCapacity(recipe.ingredients, 3, stock).possibleServings).toBe(3);
    expect(cartRequirements([{ menuItemId, quantity: 3 }], [recipe]).get(String(restaurantIngredientId))).toBeCloseTo(0.66);
  });

  it('never invents a portion from zero stock for a tiny dose', async () => {
    const { recipeCapacity } = await import('./inventoryIntelligence.js');
    const lines = [{ restaurantIngredientId: 'spice', baseQty: 0.00000001 }];
    const stock = new Map([['spice', { name: 'Spice', currentStockQty: 0 }]]);
    expect(recipeCapacity(lines, 100, stock).possibleServings).toBe(0);
  });
});
