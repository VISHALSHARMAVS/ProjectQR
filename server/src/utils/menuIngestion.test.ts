import { describe, expect, it } from 'vitest';
import {
  analyzeMenuCandidates,
  dishSimilarity,
  normalizeDishKey,
  parsePdfMenuPages,
  parsePdfMenuText,
  parseSpreadsheetMenu
} from './menuIngestion.js';

describe('Menu Ingestion & DIN Deduplication', () => {
  it('normalizes Indian spelling variants and phonetic equivalents', () => {
    expect(normalizeDishKey('Masala Dose (2 pcs)')).toBe('masala dosa');
    expect(normalizeDishKey('Masala Dosai')).toBe('masala dosa');
    expect(normalizeDishKey('Chicken Biriyani [NV]')).toBe('chicken biryani');
    expect(normalizeDishKey('Batata Parotta')).toBe('aloo paratha');
    expect(dishSimilarity('Masala Dose', 'Masala Dosa')).toBe(1);
    expect(dishSimilarity('Mysore Masala Dosa', 'Masala Dosa')).toBe(0);
    expect(dishSimilarity('Cheese Dosa', 'Plain Dosa')).toBe(0);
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

  it('ignores contact noise, protects 65-dishes, and pairs 2-line PDF dish+price blocks', () => {
    const samplePdfText = [
      'Chinese Starters',
      'Baby Corn With Mushroom',
      '190/-',
      'Gobi 65',
      '160',
      'Mushroom Manchurian Gravy/ Dry',
      '₹ 180',
      'Paneer 65   210',
      '665/ 199',
      'Feel free to contact us',
      'Call Restaurant at: 98230 12200',
      'Call Reception at: 444'
    ].join('\n');

    const rows = parsePdfMenuText(samplePdfText);
    expect(rows).toEqual([
      {
        rawName: 'Baby Corn With Mushroom',
        category: 'Chinese Starters',
        dietary: 'VEG',
        pricePaise: 19000,
        description: ''
      },
      {
        rawName: 'Gobi 65',
        category: 'Chinese Starters',
        dietary: 'VEG',
        pricePaise: 16000,
        description: ''
      },
      {
        rawName: 'Mushroom Manchurian Gravy/ Dry',
        category: 'Chinese Starters',
        dietary: 'VEG',
        pricePaise: 18000,
        description: ''
      },
      {
        rawName: 'Paneer 65',
        category: 'Chinese Starters',
        dietary: 'VEG',
        pricePaise: 21000,
        description: ''
      }
    ]);
  });

  it('parses Canva-style columnar PDF menus with Dine-In + Room Service price columns', () => {
    const columnarPdf = [
      'Cheese Dosa',
      'Masala Dosa',
      'Plain Dosa',
      'SOUTH INDIAN',
      'EXTRAS',
      'DINE IN RATE ROOM SERVICE',
      '159',
      '139',
      '99',
      '179',
      '159',
      '109',
      'Extra Butter',
      'Ice Bucket',
      '49',
      '69',
      '49',
      '69'
    ].join('\n');

    const rows = parsePdfMenuText(columnarPdf);
    expect(rows).toEqual([
      { rawName: 'Cheese Dosa', category: 'SOUTH INDIAN', dietary: 'VEG', pricePaise: 15900, description: '' },
      { rawName: 'Masala Dosa', category: 'SOUTH INDIAN', dietary: 'VEG', pricePaise: 13900, description: '' },
      { rawName: 'Plain Dosa', category: 'SOUTH INDIAN', dietary: 'VEG', pricePaise: 9900, description: '' },
      { rawName: 'Extra Butter', category: 'EXTRAS', dietary: 'VEG', pricePaise: 4900, description: '' },
      { rawName: 'Ice Bucket', category: 'EXTRAS', dietary: 'VEG', pricePaise: 6900, description: '' }
    ]);
  });

  it('skips cover/buffet poster pages and isolates page-by-page parsing', () => {
    const page1Cover = 'TULSI RESTAURANT\nH O T E L A S H W I N\nFeel free to contact us\nCall Restaurant at: 200';
    const page2Buffet = 'U N L I M I T E D B U F F E T S\nBread Butter\nCoffee\n1 Fruit\n525/-';
    const page3Menu = [
      'Cheese Dosa',
      'Masala Dosa',
      'SOUTH INDIAN',
      '159',
      '139',
      '179',
      '159'
    ].join('\n');

    const rows = parsePdfMenuPages([page1Cover, page2Buffet, page3Menu]);
    expect(rows).toEqual([
      { rawName: 'Cheese Dosa', category: 'SOUTH INDIAN', dietary: 'VEG', pricePaise: 15900, description: '' },
      { rawName: 'Masala Dosa', category: 'SOUTH INDIAN', dietary: 'VEG', pricePaise: 13900, description: '' }
    ]);
  });
});
