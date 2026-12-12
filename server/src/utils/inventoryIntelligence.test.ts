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
