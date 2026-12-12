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
});
