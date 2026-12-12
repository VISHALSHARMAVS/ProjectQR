import { describe, expect, it } from 'vitest';
import { dishAvailability, guestAvailability } from './menuAvailability.js';

const out = { possibleServings: 0, limitingIngredients: ['Rice'] };
const item = { available: true, dailyStock: 4 };

describe('dish availability', () => {
  for (const mode of ['MANUAL', 'SMART_ADVISORY', 'AUTOMATIC_STRICT'] as const) {
    it(mode + ' respects overrides and untracked dishes', () => {
      expect(dishAvailability({ available: true, dailyStock: null }, undefined, mode))
        .toMatchObject({ available: true, sellableQty: null, reason: 'UNTRACKED' });
      expect(dishAvailability({ ...item, available: false }, out, mode))
        .toMatchObject({ available: false, reason: 'MANUAL_OFF', sellableQty: 0 });
      expect(dishAvailability({ ...item, dailyStock: 0 }, out, mode))
        .toMatchObject({ available: false, reason: 'DAILY_LIMIT', sellableQty: 0 });
    });
  }
  it('defaults legacy restaurants to advisory and keeps recipe details private', () => {
    const dish = dishAvailability(item, out);
    expect(dish).toMatchObject({ available: true, reason: 'ADVISORY', sellableQty: 4 });
    expect(guestAvailability(dish)).toEqual({ available: true, sellableQty: 4 });
    expect(dishAvailability(item, out, 'MANUAL').reason).toBe('AVAILABLE');
  });
  it('enforces the tighter strict limit without changing the manual flag', () => {
    for (const possibleServings of [0, 2, 10]) {
      const dish = dishAvailability(item, { ...out, possibleServings }, 'AUTOMATIC_STRICT');
      expect(dish).toMatchObject({ manualAvailable: true, available: possibleServings > 0,
        sellableQty: Math.min(4, possibleServings), limitingIngredients: ['Rice'] });
    }
  });
});
