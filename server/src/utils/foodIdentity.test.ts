import { describe, expect, it } from 'vitest';
import {
  generateIngredientId,
  generateMesaFoodId,
  isIngredientId,
  isMesaFoodId,
  validateGtin
} from './foodIdentity.js';
import { compareFoodNames, normalizeFoodName } from './foodNormalization.js';

describe('Food Identity & GTIN Validation', () => {
  it('validates GTIN-8, GTIN-12, GTIN-13, and GTIN-14 with leading zeros preserved', () => {
    const gtin8 = validateGtin('96385074');
    expect(gtin8).toMatchObject({ valid: true, format: 'GTIN_8', normalized: '96385074', gtin14: '00000096385074' });

    const upcA = validateGtin('036000291452');
    expect(upcA).toMatchObject({ valid: true, format: 'GTIN_12', normalized: '036000291452', gtin14: '00036000291452' });

    const ean13 = validateGtin('8901058851212');
    expect(ean13).toMatchObject({ valid: true, format: 'GTIN_13', normalized: '8901058851212', gtin14: '08901058851212' });

    const gtin14 = validateGtin('10890105885124');
    expect(gtin14).toMatchObject({ valid: true, format: 'GTIN_14', normalized: '10890105885124', gtin14: '10890105885124' });
  });

  it('rejects invalid check digits, all-zero barcodes, non-digits, and unsupported lengths', () => {
    expect(validateGtin('8901058851213').valid).toBe(false);
    expect(validateGtin('0000000000000').valid).toBe(false);
    expect(validateGtin('89010588ABC12').valid).toBe(false);
    expect(validateGtin('1234567').valid).toBe(false);
    expect(validateGtin('1234567890').valid).toBe(false);
  });

  it('generates distinct non-colliding Mesa Food IDs and Ingredient IDs', () => {
    const foodId = generateMesaFoodId();
    const ingId = generateIngredientId();
    expect(isMesaFoodId(foodId)).toBe(true);
    expect(isIngredientId(ingId)).toBe(true);
    expect(isMesaFoodId(ingId)).toBe(false);
    expect(validateGtin(foodId).valid).toBe(false);
  });
});

describe('Food Normalization & Duplicate Detection', () => {
  it('matches spelling/transliteration variants while never auto-merging distinct modifier dishes', () => {
    expect(normalizeFoodName('Panneer Butter Masala!')).toBe('paneer butter masala');
    expect(compareFoodNames('Panneer Butter Masala', 'Paneer butter masala').kind).toBe('EXACT_NORMALIZED');

    const tikkaVsMasala = compareFoodNames('Paneer Tikka', 'Paneer Tikka Masala');
    expect(tikkaVsMasala.kind).toBe('AMBIGUOUS_CANDIDATE');
    expect(tikkaVsMasala.requiresHumanReview).toBe(true);
    expect(tikkaVsMasala.similarityScore).toBeLessThan(0.8);
  });
});
