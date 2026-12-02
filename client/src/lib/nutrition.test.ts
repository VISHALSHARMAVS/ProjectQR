import { describe, expect, it } from 'vitest';
import { getServingScaleFactor, parseServingLabel, roundMacro } from './nutrition';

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
});
