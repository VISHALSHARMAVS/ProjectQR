export interface CsvExportRow {
  menuItemId: string;
  name: string;
  category: string;
  priceRupees: string;
  dietary: string;
  servingLabel: string;
  eanOrDin: string;
  mesaFoodId: string;
  catalogLinkStatus: string;
  available: string;
}

const FORMULA_PREFIX_REGEX = /^[\s\u0000-\u001F]*[=+\-@\t\r]/;

/**
 * Prevents CSV formula injection (Excel/Sheets DDE) by prefixing dangerous leading chars with `'`.
 */
export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '').replace(/\r?\n/g, ' ');
  const safe = FORMULA_PREFIX_REGEX.test(str) ? `'${str}` : str;
  if (safe.includes(',') || safe.includes('"')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildMenuCsv(rows: CsvExportRow[]): string {
  const header = [
    'menuItemId',
    'name',
    'category',
    'priceRupees',
    'dietary',
    'servingLabel',
    'eanOrDin',
    'mesaFoodId',
    'catalogLinkStatus',
    'available'
  ].join(',');

  const lines = rows.map((row) =>
    [
      row.menuItemId,
      row.name,
      row.category,
      row.priceRupees,
      row.dietary,
      row.servingLabel,
      row.eanOrDin,
      row.mesaFoodId,
      row.catalogLinkStatus,
      row.available
    ]
      .map(sanitizeCsvCell)
      .join(',')
  );

  return [header, ...lines].join('\n');
}

export function getCsvImportTemplate(): string {
  return [
    'name,category,priceRupees,dietary,servingLabel,eanOrDin,description',
    'Paneer Butter Masala,Main Course,280.00,VEG,300 g,1,Rich tomato and cashew gravy',
    'Masala Chai,Beverages,40.00,VEG,150 ml,,Fresh brewed spiced tea'
  ].join('\n');
}

export interface ParsedCsvImportRow {
  rowNumber: number;
  name: string;
  category: string;
  pricePaise: number;
  dietary: 'VEG' | 'NON_VEG' | 'EGG';
  servingLabel: string;
  eanOrDin: string;
  description: string;
}

export interface CsvImportValidationResult {
  validRows: ParsedCsvImportRow[];
  errors: { rowNumber: number; message: string }[];
  formulaNeutralizedCount: number;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function stripFormulaPrefix(value: string): { value: string; neutralized: boolean } {
  if (FORMULA_PREFIX_REGEX.test(value)) {
    return { value: value.replace(/^[=+\-@\t\r]+/, '').trim(), neutralized: true };
  }
  return { value, neutralized: false };
}

export function parseMenuCsvImport(csvText: string, maxRows = 300): CsvImportValidationResult {
  const rawLines = csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (rawLines.length < 2) {
    return { validRows: [], errors: [{ rowNumber: 1, message: 'CSV must include a header row and at least one data row.' }], formulaNeutralizedCount: 0 };
  }
  if (rawLines.length - 1 > maxRows) {
    return { validRows: [], errors: [{ rowNumber: 1, message: `Batch size exceeds limit of ${maxRows} rows.` }], formulaNeutralizedCount: 0 };
  }

  const headers = splitCsvLine(rawLines[0]!).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const idx = (names: string[]) => headers.findIndex((h) => names.includes(h));
  const nameIdx = idx(['name', 'dishname', 'itemname']);
  const catIdx = idx(['category', 'categoryname']);
  const priceIdx = idx(['pricerupees', 'price', 'sellingprice']);
  const dietIdx = idx(['dietary', 'diet']);
  const servingIdx = idx(['servinglabel', 'serving', 'portion']);
  const eanIdx = idx(['eanordin', 'ean', 'din', 'barcode', 'gtin']);
  const descIdx = idx(['description', 'desc']);

  if (nameIdx < 0 || priceIdx < 0) {
    return {
      validRows: [],
      errors: [{ rowNumber: 1, message: 'CSV header must include at least "name" and "priceRupees" (or "price") columns.' }],
      formulaNeutralizedCount: 0
    };
  }

  const validRows: ParsedCsvImportRow[] = [];
  const errors: { rowNumber: number; message: string }[] = [];
  let formulaNeutralizedCount = 0;

  for (let i = 1; i < rawLines.length; i++) {
    const rowNumber = i + 1;
    const cells = splitCsvLine(rawLines[i]!);
    const rawName = stripFormulaPrefix(cells[nameIdx] || '');
    const rawCat = stripFormulaPrefix((catIdx >= 0 ? cells[catIdx] : '') || 'General');
    const rawServing = stripFormulaPrefix((servingIdx >= 0 ? cells[servingIdx] : '') || '');
    const rawDesc = stripFormulaPrefix((descIdx >= 0 ? cells[descIdx] : '') || '');
    const rawEan = stripFormulaPrefix((eanIdx >= 0 ? cells[eanIdx] : '') || '');
    if (rawName.neutralized || rawCat.neutralized || rawServing.neutralized || rawDesc.neutralized || rawEan.neutralized) {
      formulaNeutralizedCount++;
    }

    if (rawName.value.length < 2) {
      errors.push({ rowNumber, message: 'Dish name must be at least 2 characters.' });
      continue;
    }

    const priceNum = Number(cells[priceIdx]);
    if (!Number.isFinite(priceNum) || priceNum < 0 || priceNum > 1_000_000) {
      errors.push({ rowNumber, message: `Invalid price "${cells[priceIdx] || ''}".` });
      continue;
    }

    const dietRaw = (dietIdx >= 0 ? (cells[dietIdx] || '') : 'VEG').toUpperCase();
    const dietary: 'VEG' | 'NON_VEG' | 'EGG' =
      dietRaw === 'NON_VEG' || dietRaw === 'NON-VEG' ? 'NON_VEG' : dietRaw === 'EGG' ? 'EGG' : 'VEG';

    validRows.push({
      rowNumber,
      name: rawName.value.slice(0, 120),
      category: (rawCat.value || 'General').slice(0, 80),
      pricePaise: Math.round(priceNum * 100),
      dietary,
      servingLabel: rawServing.value.slice(0, 40),
      eanOrDin: rawEan.value.toUpperCase().slice(0, 32),
      description: rawDesc.value.slice(0, 500)
    });
  }

  return { validRows, errors, formulaNeutralizedCount };
}
