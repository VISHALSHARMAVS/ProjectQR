import { describe, expect, it } from 'vitest';
import {
  analyzeMenuCandidates,
  dishSimilarity,
  normalizeDishKey,
  parseSpreadsheetMenu
} from './menuIngestion.js';

describe('Menu Ingestion & DIN Deduplication', () => {
  it('normalizes Indian spelling variants and phonetic equivalents', () => {
    expect(normalizeDishKey('Masala Dose (2 pcs)')).toBe('masala dosa');
    expect(normalizeDishKey('Masala Dosai')).toBe('masala dosa');
    expect(normalizeDishKey('Chicken Biriyani [NV]')).toBe('chicken biryani');
    expect(normalizeDishKey('Batata Parotta')).toBe('aloo paratha');
    expect(dishSimilarity('Masala Dose', 'Masala Dosa')).toBe(1);
  });

  it('parses CSV/Excel, clusters duplicate variants by consensus, and prevents duplicate DINs', async () => {
    const csv = [
      'Dish Name,Price,Category,Dietary',
      'Masala Dosa,120,South Indian,VEG',
      'Masala Dose,110,South Indian,VEG',
      'Masala Dosa,130,South Indian,VEG',
      'Chicken Biriyani,280,Rice & Biryani,NON_VEG',
      'Panner Butter Masala,240,Main Course,VEG'
    ].join('\n');

    const parsed = await parseSpreadsheetMenu(Buffer.from(csv, 'utf8'), '.csv');
    expect(parsed).toHaveLength(5);

    const existing = [
      {
        _id: 'm1',
        ean: '12',
        name: 'Masala Dosa',
        aliases: ['Sada Masala Dosa'],
        defaultCategoryName: 'South Indian',
        dietary: 'VEG' as const,
        suggestedPricePaise: 12000
      }
    ];

    const candidates = analyzeMenuCandidates(parsed, existing, 48);
    expect(candidates).toHaveLength(3);

    const dosa = candidates.find((c) => c.normalizedKey === 'masala dosa');
    expect(dosa?.matchStatus).toBe('MATCHED_EXISTING');
    expect(dosa?.matchedEan).toBe('12');
    expect(dosa?.recommendedAction).toBe('merge');
    expect(dosa?.occurrences).toBe(3);
    expect(dosa?.rawVariants).toContain('Masala Dose');

    const biryani = candidates.find((c) => c.normalizedKey === 'chicken biryani');
    expect(biryani?.matchStatus).toBe('NEW_DISH');
    expect(biryani?.dietary).toBe('NON_VEG');
    expect(biryani?.suggestedDin).toBe('48');

    const paneer = candidates.find((c) => c.canonicalName === 'Panner Butter Masala');
    expect(paneer?.matchStatus).toBe('NEW_DISH');
    expect(paneer?.suggestedDin).toBe('49');
  });
});
