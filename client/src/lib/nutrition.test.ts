import { describe, expect, it } from 'vitest';
import { computeCartTotalNutrition, computeLineUnitNutrition, getServingScaleFactor, parseServingLabel, roundMacro } from './nutrition';
import type { MenuItem } from '../types';

describe('nutrition serving scaling', () => {
  it('parses pc/pcs and g/gm units consistently', () => {
    expect(parseServingLabel('1 pc')).toEqual({ qty: 1, unit: 'pc' });
    expect(parseServingLabel('2 pcs')).toEqual({ qty: 2, unit: 'pc' });
    expect(parseServingLabel('100g')).toEqual({ qty: 100, unit: 'g' });
  });

  it('computes proportional scale factors across matching and metric units', () => {
    expect(getServingScaleFactor('1 pc', '2 pc')).toBe(2);
    expect(getServingScaleFactor('100g', '250g')).toBe(2.5);
    expect(getServingScaleFactor('100g', '1 kg')).toBe(10);
    expect(getServingScaleFactor('1 pc', '250g')).toBeNull();
    expect(roundMacro(6.8 * 2, 1)).toBe(13.6);
  });

  it('adds addon nutrition (e.g. Extra Ghee) and multiplies by cart quantity', () => {
    const dosa: MenuItem = {
      _id: 'dosa-1',
      categoryId: 'cat-1',
      name: 'Masala Dosa',
      description: 'Crispy dosa',
      pricePaise: 11000,
      imageUrl: '',
      available: true,
      preparationMinutes: 10,
      displayOrder: 1,
      nutrition: { caloriesKcal: 360, proteinG: 8.5, carbsG: 54, fatG: 12, fiberG: 3.5 },
      addons: [{ name: 'Extra Ghee', pricePaise: 2000 }]
    };

    const unit = computeLineUnitNutrition(dosa, null, [{ name: 'Extra Ghee', pricePaise: 2000 }]);
    expect(unit?.caloriesKcal).toBe(450);
    expect(unit?.fatG).toBe(22);

    const total = computeCartTotalNutrition(
      [{ menuItemId: 'dosa-1', quantity: 2, selectedAddons: [{ name: 'Extra Ghee', pricePaise: 2000 }] }],
      new Map([['dosa-1', dosa]])
    );
    expect(total.caloriesKcal).toBe(900);
    expect(total.proteinG).toBe(17);
  });
});
