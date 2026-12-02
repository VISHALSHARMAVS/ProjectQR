import ExcelJS from 'exceljs';
import { PDFParse } from 'pdf-parse';

export type DietaryType = 'VEG' | 'NON_VEG' | 'EGG';

export interface ParsedMenuRow {
  rawName: string;
  category: string;
  dietary: DietaryType;
  pricePaise: number;
  description: string;
}

export interface ExistingMasterRef {
  _id: string;
  ean: string;
  name: string;
  aliases?: string[];
  defaultCategoryName: string;
  dietary: DietaryType;
  suggestedPricePaise: number;
  importCount?: number;
  popularityScore?: number;
}

export type CandidateMatchStatus = 'MATCHED_EXISTING' | 'REVIEW_SIMILAR' | 'NEW_DISH';
export type CandidateAction = 'create' | 'merge' | 'skip';

export interface AnalyzedMenuCandidate {
  id: string;
  rawVariants: string[];
  occurrences: number;
  canonicalName: string;
  normalizedKey: string;
  category: string;
  dietary: DietaryType;
  suggestedPricePaise: number;
  description: string;
  matchStatus: CandidateMatchStatus;
  similarityScore: number;
  matchedMasterId: string | null;
  matchedEan: string | null;
  matchedName: string | null;
  suggestedDin: string;
  recommendedAction: CandidateAction;
}

const PHONETIC_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\b(dose|dosai|dhosa|dhosai)\b/g, 'dosa'],
  [/\b(idly|idli|iddli)\b/g, 'idli'],
  [/\b(wada|vade|vadai)\b/g, 'vada'],
  [/\b(biriyani|briyani|biryani|biriani)\b/g, 'biryani'],
  [/\b(panir|paneer)\b/g, 'paneer'],
  [/\b(parotta|porotta|paratha|prantha|parota)\b/g, 'paratha'],
  [/\b(bhajji|bhaaji|bhaji)\b/g, 'bhaji'],
  [/\b(daal|dahl|dal)\b/g, 'dal'],
  [/\b(chay|chai|tea)\b/g, 'chai'],
  [/\b(chapati|chapathi|rotli|roti)\b/g, 'roti'],
  [/\b(nan|naan)\b/g, 'naan'],
  [/\b(pulav|pulao|pilaf)\b/g, 'pulao'],
  [/\b(samoosa|samosa)\b/g, 'samosa'],
  [/\b(pakoda|pakora)\b/g, 'pakora'],
  [/\b(pohe|poha)\b/g, 'poha'],
  [/\b(uppuma|upma)\b/g, 'upma'],
  [/\b(paav|pav)\b/g, 'pav'],
  [/\b(chhole|chole)\b/g, 'chole'],
  [/\b(gulabjamun|gulab jamun)\b/g, 'gulab jamun'],
  [/\b(sada|plain)\b/g, 'plain'],
  [/\b(batata|aloo|alu)\b/g, 'aloo'],
  [/\b(kanda|pyaz|onion)\b/g, 'onion']
];

const NON_VEG_KEYWORDS = /\b(chicken|mutton|lamb|fish|prawn|prawns|shrimp|crab|keema|seekh|tandoori murgh|murgh|pomfret|surmai|bangda|meat|non[-\s]?veg|\[nv\]|\(nv\))\b/i;
const EGG_KEYWORDS = /\b(egg|eggs|omelette|omelet|bhurji|anda|\[e\]|\(e\))\b/i;
const VEG_MARKER = /\b(veg|pure veg|\[v\]|\(v\))\b/i;

export function normalizeDishKey(raw: string): string {
  let text = raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(\d+\s*(pcs?|pieces?|ml|g|gm|gms|kg|l)|half|full|plate|regular|large|small|special|spl)\b/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const [pattern, replacement] of PHONETIC_REPLACEMENTS) {
    text = text.replace(pattern, replacement);
  }
  return text.replace(/\s+/g, ' ').trim();
}

function bigrams(str: string): string[] {
  const s = str.replace(/\s+/g, '');
  if (s.length < 2) return s ? [s] : [];
  const out: string[] = [];
  for (let i = 0; i < s.length - 1; i += 1) {
    out.push(s.slice(i, i + 2));
  }
  return out;
}

function diceCoefficient(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ba = bigrams(a);
  const bb = bigrams(b);
  if (ba.length === 0 || bb.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const g of ba) counts.set(g, (counts.get(g) ?? 0) + 1);
  let matches = 0;
  for (const g of bb) {
    const c = counts.get(g) ?? 0;
    if (c > 0) {
      matches += 1;
      counts.set(g, c - 1);
    }
  }
  return (2 * matches) / (ba.length + bb.length);
}

function tokenJaccard(a: string, b: string): number {
  const ta = new Set(a.split(' ').filter(Boolean));
  const tb = new Set(b.split(' ').filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let intersection = 0;
  for (const t of ta) {
    if (tb.has(t)) intersection += 1;
  }
  return intersection / (ta.size + tb.size - intersection);
}

const DISTINCT_MODIFIERS = new Set([
  'mysore', 'rawa', 'rava', 'paper', 'set', 'cheese', 'butter', 'ghee', 'paneer',
  'aloo', 'garlic', 'schezwan', 'triple', 'tripple', 'crispy', 'chilly', 'chilli',
  'manchurian', 'tandoori', 'kolhapuri', 'kadhai', 'handi', 'makhani', 'makhanwala',
  'shahi', 'jeera', 'kashmiri', 'hyderabadi', 'hydradadi', 'afghani', 'punjabi',
  'palak', 'mushroom', 'corn', 'baby', 'veg', 'chicken', 'mutton', 'egg', 'fish',
  'prawns', 'sweet', 'hot', 'sour', 'clear', 'manchow', 'hakka', 'singapore',
  'hong', 'kong', 'shanghai', 'steamed', 'steam', 'fried', 'roasted', 'rost',
  'masala', 'plain', 'green', 'red', 'black', 'cold', 'lemon', 'pineapple', 'badam'
]);

function extractModifiers(normalized: string): Set<string> {
  const mods = new Set<string>();
  for (const token of normalized.split(' ')) {
    if (DISTINCT_MODIFIERS.has(token)) mods.add(token);
  }
  return mods;
}

export function dishSimilarity(rawA: string, rawB: string): number {
  const na = normalizeDishKey(rawA);
  const nb = normalizeDishKey(rawB);
  if (!na || !nb) return 0;
  if (na === nb) return 1;

  const modsA = extractModifiers(na);
  const modsB = extractModifiers(nb);
  if (modsA.size !== modsB.size) return 0;
  for (const m of modsA) {
    if (!modsB.has(m)) return 0;
  }

  const dice = diceCoefficient(na, nb);
  const jaccard = tokenJaccard(na, nb);
  return Math.round((dice * 0.55 + jaccard * 0.45) * 1000) / 1000;
}

export function inferDietary(rawName: string, rawDietary?: string): DietaryType {
  const d = (rawDietary ?? '').trim().toUpperCase();
  if (d === 'NON_VEG' || d === 'NON-VEG' || d === 'NONVEG' || d === 'NV') return 'NON_VEG';
  if (d === 'EGG' || d === 'EGGETARIAN') return 'EGG';
  if (d === 'VEG' || d === 'PURE VEG' || d === 'VEGETARIAN') {
    if (NON_VEG_KEYWORDS.test(rawName)) return 'NON_VEG';
    return 'VEG';
  }
  if (NON_VEG_KEYWORDS.test(rawName)) return 'NON_VEG';
  if (EGG_KEYWORDS.test(rawName)) return 'EGG';
  return 'VEG';
}

function parsePricePaise(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.round(value * 100));
  }
  const str = String(value ?? '').replace(/[,₹\s]/g, '').replace(/^rs\.?/i, '').replace(/\/-$/, '');
  const match = str.match(/\d+(?:\.\d{1,2})?/);
  if (!match) return 0;
  const num = Number(match[0]);
  return Number.isFinite(num) ? Math.max(0, Math.round(num * 100)) : 0;
}

function cleanDishDisplayName(raw: string): string {
  return raw
    .replace(/\[(v|nv|e)\]/gi, '')
    .replace(/\((v|nv|e)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function parseCsvMatrix(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i]!;
    if (inQuotes) {
      if (ch === '"' && csvText[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && csvText[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

export async function parseSpreadsheetMenu(buffer: Buffer, ext: '.csv' | '.xlsx' = '.xlsx'): Promise<ParsedMenuRow[]> {
  let matrix: unknown[][] = [];

  if (ext === '.csv') {
    matrix = parseCsvMatrix(buffer.toString('utf8'));
  } else {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    const worksheet = workbook.worksheets[0];
    if (!worksheet) return [];
    worksheet.eachRow((excelRow) => {
      const vals = Array.isArray(excelRow.values) ? excelRow.values.slice(1) : [];
      matrix.push(vals.map((cell) => {
        if (cell && typeof cell === 'object' && 'text' in cell) return String((cell as { text: unknown }).text ?? '');
        if (cell && typeof cell === 'object' && 'result' in cell) return (cell as { result: unknown }).result ?? '';
        return cell ?? '';
      }));
    });
  }

  if (matrix.length === 0) return [];

  const firstRow = (matrix[0] ?? []).map((cell) => String(cell ?? '').trim().toLowerCase());
  const nameIdx = firstRow.findIndex((h) => /\b(name|dish|item|title|product)\b/.test(h));
  const priceIdx = firstRow.findIndex((h) => /\b(price|rate|rs|inr|amount|mrp)\b/.test(h));
  const catIdx = firstRow.findIndex((h) => /\b(category|section|group|course)\b/.test(h));
  const dietIdx = firstRow.findIndex((h) => /\b(dietary|veg|type)\b/.test(h));
  const descIdx = firstRow.findIndex((h) => /\b(desc|description|notes)\b/.test(h));

  const hasHeader = nameIdx !== -1;
  const startRow = hasHeader ? 1 : 0;
  const rows: ParsedMenuRow[] = [];

  for (let i = startRow; i < matrix.length && rows.length < 500; i += 1) {
    const row = matrix[i];
    if (!Array.isArray(row)) continue;
    const rawNameCell = String(row[hasHeader ? nameIdx : 0] ?? '').trim();
    if (!rawNameCell || rawNameCell.length < 2) continue;

    const priceCell = hasHeader ? (priceIdx !== -1 ? row[priceIdx] : 0) : row[1];
    const categoryCell = String((hasHeader ? (catIdx !== -1 ? row[catIdx] : '') : row[2]) ?? '').trim();
    const dietaryCell = String((hasHeader && dietIdx !== -1 ? row[dietIdx] : '') ?? '').trim();
    const descCell = String((hasHeader && descIdx !== -1 ? row[descIdx] : '') ?? '').trim();

    const cleanName = cleanDishDisplayName(rawNameCell);
    if (!cleanName) continue;

    rows.push({
      rawName: cleanName,
      category: (categoryCell || 'General Menu').slice(0, 80),
      dietary: inferDietary(rawNameCell, dietaryCell),
      pricePaise: parsePricePaise(priceCell),
      description: descCell.slice(0, 500)
    });
  }

  return rows;
}

const PDF_NOISE_REGEX = /\b(call\b|reception|contact\s*us|feel free|phone|mob(?:ile)?|whatsapp|tel:|enquiry|reservation|follow us|address|timings?|gstin|fssai|thank\s*you|terms\s*&?\s*conditions|taxes\s*extra|govt\.?\s*taxes|page\s*\d+|dine\s*in\s*rate|room\s*service|all\s*food\s*cooked|rates\s*are\s*subjected|order\s*once\s*placed|pacel\s*container|parcel\s*container|please\s*consider|please\s*visit\s*again|explore\s*with\s*ease|scan\s*to\s*connect|hotel\s*wifi|sight-seeing|brochure|in\s*house|restaurant\s*of|twitter|facebook|instagram|as\s*per\s*availability)\b|(\+91|@|www\.|https?:\/\/|\b\d{5}[-\s]?\d{5}\b)/i;
const BUFFET_NOISE_REGEX = /^(\d+\s+(hot\s+items?|fruit|soup|starter|paneer|seasonal|dal|rice|sweet)\b|breakfast$|lunch$|hi-?tea$|dinner$|khari$|biscuit$|mix\s+of\s+tandoori|kulcha\s+naan|papad\s+pickle\s+salad$|in\s+gravy\s+1\s+seasonal|gravy\s+1\s+dal|1\s+rice\s+preparation|tandoori\s+wheat\s+roti$)/i;
const DISH_65_ONLY_REGEX = /\b(gobi|paneer|chicken|mushroom|aloo|baby\s*corn|veg|egg|soya|fish|prawns?)\s+65$/i;
const DISH_DETAIL_HINTS = /\b(with|gravy|dry|masala|curry|fry|roast|chilly|chilli|manchurian|tikka|tandoori|biryani|dosa|idli|paneer|mushroom|gobi|chicken|mutton|soup|naan|roti|paratha|rice|noodles|sandwich|pakoda|bhature|papad|raita|salad|lassi|tea|coffee|65)\b|\//i;
const CATEGORY_HINT_REGEX = /\b(south\s*indian|north\s*indian|extras|snacks|pantry|soft\s*drinks?|hot\s*beverages?|cold\s*beverages?|beverages|soups|tandoor\s*starters?|indian\s*starters?|chinese\s*starters?|salads|raita|papad|indian\s*breads?|breads|dal|main\s*course|basmati|rice\s*&\s*noodles|chinese\s*rice|deserts?\s*&\s*shakes|desserts|shakes|combos|thali)\b/i;

const POSTER_PAGE_REGEX = /(\bfeel\s*free\s*to\s*contact\b|\bcall\s+restaurant\b|\bcall\s+reception\b|\bunlimited\s*buffets?\b|\bu\s+n\s+l\s+i\s+m\s+i\s+t\s+e\s+d\b|\bexplore\s*with\s*ease\b|\bqr\s*hub\b|\bscan\s*to\s*connect\b)/i;

function isCategoryHeading(line: string): boolean {
  if (line.length < 3 || line.length > 50 || /\d/.test(line)) return false;
  // Reject spaced-out poster text like "H O T E L A S H W I N"
  if (/\b[A-Z]\s+[A-Z]\s+[A-Z]\b/.test(line)) return false;
  if (CATEGORY_HINT_REGEX.test(line)) return true;
  // All-uppercase headings (at least 3 letters) that aren't dish details
  const lettersOnly = line.replace(/[^a-zA-Z]/g, '');
  if (lettersOnly.length >= 3 && line === line.toUpperCase() && !DISH_DETAIL_HINTS.test(line)) {
    return true;
  }
  return false;
}

function parseSinglePdfPage(pageText: string): ParsedMenuRow[] {
  if (POSTER_PAGE_REGEX.test(pageText) && !CATEGORY_HINT_REGEX.test(pageText)) {
    return [];
  }

  const rawLines = pageText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // Merge parenthetical continuation lines like "(Choclate / Strawberry / Pineapple)" into previous line
  const lines: string[] = [];
  for (const line of rawLines) {
    if (/^\([^)]+\)$/.test(line) && lines.length > 0) {
      lines[lines.length - 1] = `${lines[lines.length - 1]} ${line}`;
    } else {
      lines.push(line);
    }
  }

  const rows: ParsedMenuRow[] = [];
  let currentCategory = 'General Menu';
  let nextCategory: string | null = null;
  let pendingDishes: string[] = [];
  let pendingPrices: number[] = [];

  const standalonePriceRegex = /^(?:₹|rs\.?|inr)?\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/-)?(?:\s*[\/|]\s*(?:₹|rs\.?|inr)?\s*\d{1,5}(?:\.\d{1,2})?\s*(?:\/-)?)?$/i;
  const sameLinePriceRegex = /^(.+?)\s+(?:₹|rs\.?|inr)?\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/-)?(?:\s*[\/|]\s*(?:₹|rs\.?|inr)?\s*\d{1,5}(?:\.\d{1,2})?\s*(?:\/-)?)?$/i;

  const pushDish = (rawDish: string, priceRupees: number, categoryOverride?: string) => {
    if (rows.length >= 500) return;
    const cleaned = cleanDishDisplayName(rawDish.replace(VEG_MARKER, '').trim()) || cleanDishDisplayName(rawDish);
    if (cleaned.length < 2 || !/[a-zA-Z]{2,}/.test(cleaned)) return;
    rows.push({
      rawName: cleaned,
      category: categoryOverride || currentCategory,
      dietary: inferDietary(rawDish),
      pricePaise: Math.max(0, Math.round(priceRupees * 100)),
      description: ''
    });
  };

  const pairBlock = (dishes: string[], prices: number[], categoryOverride?: string): boolean => {
    if (dishes.length === 0 || prices.length === 0) return false;
    if (prices.length === 1 && dishes.length >= 1) {
      pushDish(dishes[dishes.length - 1]!, prices[0]!, categoryOverride);
      return true;
    }
    if (prices.length === dishes.length || prices.length === dishes.length * 2) {
      for (let j = 0; j < dishes.length; j += 1) {
        pushDish(dishes[j]!, prices[j]!, categoryOverride);
      }
      return true;
    }
    if (prices.length > dishes.length && prices.length % 2 === 0 && dishes.length >= 2) {
      const half = prices.length / 2;
      if (half < dishes.length) {
        const slicedDishes = dishes.slice(dishes.length - half);
        for (let j = 0; j < slicedDishes.length; j += 1) {
          pushDish(slicedDishes[j]!, prices[j]!, categoryOverride);
        }
        return true;
      }
    }
    return false;
  };

  let i = 0;
  while (i < lines.length && rows.length < 500) {
    const line = lines[i]!;

    if (PDF_NOISE_REGEX.test(line) || BUFFET_NOISE_REGEX.test(line)) {
      i += 1;
      continue;
    }

    // 1. Collect consecutive standalone price lines into a price block
    if (standalonePriceRegex.test(line)) {
      const priceBlock: number[] = [];
      while (i < lines.length) {
        const cur = lines[i]!;
        if (PDF_NOISE_REGEX.test(cur) || BUFFET_NOISE_REGEX.test(cur)) {
          i += 1;
          continue;
        }
        const m = cur.match(standalonePriceRegex);
        if (!m) break;
        const val = Number(m[1]);
        if (Number.isFinite(val) && val > 0 && val <= 50000) {
          priceBlock.push(val);
        }
        i += 1;
      }

      if (pendingDishes.length > 0 && pairBlock(pendingDishes, priceBlock)) {
        pendingDishes = [];
        pendingPrices = [];
        if (nextCategory) {
          currentCategory = nextCategory;
          nextCategory = null;
        }
      } else if (priceBlock.length >= 2) {
        pendingPrices = priceBlock;
        pendingDishes = [];
      }
      continue;
    }

    // 2. Protect "Gobi 65" / "Paneer 65" / "Chicken 65" when 65 is at the end without currency
    if (DISH_65_ONLY_REGEX.test(line) && !/(?:₹|rs\.?|inr|\/-)/i.test(line)) {
      pendingDishes.push(line);
      i += 1;
      continue;
    }

    // 3. Same-line "Dish Name ... Price"
    const sameLineMatch = line.match(sameLinePriceRegex);
    if (sameLineMatch) {
      const rawPart = sameLineMatch[1]!.replace(/[.\-–—_]+$/, '').trim();
      const priceRupees = Number(sameLineMatch[2]);
      if (
        rawPart.length >= 2 &&
        /[a-zA-Z]{2,}/.test(rawPart) &&
        Number.isFinite(priceRupees) &&
        priceRupees > 0 &&
        priceRupees <= 50000
      ) {
        pushDish(rawPart, priceRupees);
        i += 1;
        continue;
      }
    }

    // 4. Category heading
    if (isCategoryHeading(line)) {
      const heading = line.replace(/[:\-–—]+$/, '').trim().slice(0, 80);
      if (pendingPrices.length > 0 && pendingDishes.length > 0) {
        pairBlock(pendingDishes, pendingPrices);
        pendingDishes = [];
        pendingPrices = [];
        if (heading) currentCategory = heading;
        nextCategory = null;
      } else if (pendingDishes.length > 0) {
        if (currentCategory === 'General Menu' && heading) {
          currentCategory = heading;
        } else if (heading) {
          nextCategory = heading;
        }
      } else if (heading) {
        currentCategory = heading;
        nextCategory = null;
      }
      i += 1;
      continue;
    }

    // 5. Unpriced dish line -> queue for columnar price pairing
    pendingDishes.push(line);
    if (pendingPrices.length > 0 && (pendingPrices.length === pendingDishes.length || pendingPrices.length === pendingDishes.length * 2)) {
      pairBlock(pendingDishes, pendingPrices);
      pendingDishes = [];
      pendingPrices = [];
    }
    i += 1;
  }

  if (pendingPrices.length > 0 && pendingDishes.length > 0) {
    pairBlock(pendingDishes, pendingPrices);
  }

  return rows;
}

export function parsePdfMenuPages(pages: string[]): ParsedMenuRow[] {
  const allRows: ParsedMenuRow[] = [];
  for (const pageText of pages) {
    if (allRows.length >= 500) break;
    const pageRows = parseSinglePdfPage(pageText);
    for (const row of pageRows) {
      if (allRows.length >= 500) break;
      allRows.push(row);
    }
  }
  return allRows;
}

export function parsePdfMenuText(text: string): ParsedMenuRow[] {
  const pages = text.includes('\f') ? text.split('\f') : [text];
  return parsePdfMenuPages(pages);
}

export async function parsePdfMenu(buffer: Buffer): Promise<ParsedMenuRow[]> {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    if (Array.isArray(result.pages) && result.pages.length > 0) {
      return parsePdfMenuPages(result.pages.map((p) => p.text || ''));
    }
    return parsePdfMenuText(result.text || '');
  } finally {
    await parser.destroy();
  }
}

function pickCanonicalName(variantCounts: Map<string, number>): string {
  let best = '';
  let bestCount = -1;
  for (const [name, count] of variantCounts.entries()) {
    if (count > bestCount || (count === bestCount && name.length < best.length)) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

export function analyzeMenuCandidates(
  rows: ParsedMenuRow[],
  existingItems: ExistingMasterRef[],
  nextDishNumber: number
): AnalyzedMenuCandidate[] {
  // 1. Cluster rows inside the uploaded file by normalized key + similarity
  const clusters: Array<{
    key: string;
    variants: Map<string, number>;
    occurrences: number;
    categoryCounts: Map<string, number>;
    dietary: DietaryType;
    priceSum: number;
    priceCount: number;
    description: string;
  }> = [];

  for (const row of rows) {
    const key = normalizeDishKey(row.rawName);
    if (!key) continue;

    let targetCluster = clusters.find((c) => c.key === key || dishSimilarity(c.key, key) >= 0.88);
    if (!targetCluster) {
      targetCluster = {
        key,
        variants: new Map(),
        occurrences: 0,
        categoryCounts: new Map(),
        dietary: row.dietary,
        priceSum: 0,
        priceCount: 0,
        description: row.description
      };
      clusters.push(targetCluster);
    }

    targetCluster.occurrences += 1;
    targetCluster.variants.set(row.rawName, (targetCluster.variants.get(row.rawName) ?? 0) + 1);
    targetCluster.categoryCounts.set(row.category, (targetCluster.categoryCounts.get(row.category) ?? 0) + 1);
    if (row.pricePaise > 0) {
      targetCluster.priceSum += row.pricePaise;
      targetCluster.priceCount += 1;
    }
    if (!targetCluster.description && row.description) {
      targetCluster.description = row.description;
    }
  }

  // 2. Match each cluster against existing Master Menu DINs
  let dinCounter = nextDishNumber;
  const candidates: AnalyzedMenuCandidate[] = [];

  for (let idx = 0; idx < clusters.length; idx += 1) {
    const cluster = clusters[idx]!;
    const canonicalName = pickCanonicalName(cluster.variants);
    const category = pickCanonicalName(cluster.categoryCounts) || 'General Menu';
    const avgPricePaise = cluster.priceCount > 0 ? Math.round(cluster.priceSum / cluster.priceCount) : 0;

    let bestMaster: ExistingMasterRef | null = null;
    let bestScore = 0;

    for (const master of existingItems) {
      const namesToCheck = [master.name, ...(master.aliases ?? [])];
      for (const candidateName of namesToCheck) {
        const score = dishSimilarity(canonicalName, candidateName);
        if (score > bestScore) {
          bestScore = score;
          bestMaster = master;
        }
      }
      if (bestScore === 1) break;
    }

    let matchStatus: CandidateMatchStatus = 'NEW_DISH';
    let recommendedAction: CandidateAction = 'create';
    let suggestedDin = '';

    if (bestMaster && bestScore >= 0.85) {
      matchStatus = 'MATCHED_EXISTING';
      recommendedAction = 'merge';
      suggestedDin = bestMaster.ean;
    } else if (bestMaster && bestScore >= 0.62) {
      matchStatus = 'REVIEW_SIMILAR';
      recommendedAction = 'merge';
      suggestedDin = bestMaster.ean;
    } else {
      matchStatus = 'NEW_DISH';
      recommendedAction = 'create';
      suggestedDin = String(dinCounter);
      dinCounter += 1;
    }

    candidates.push({
      id: `cand-${idx + 1}`,
      rawVariants: Array.from(cluster.variants.keys()),
      occurrences: cluster.occurrences,
      canonicalName: bestMaster && matchStatus === 'MATCHED_EXISTING' ? bestMaster.name : canonicalName,
      normalizedKey: cluster.key,
      category: bestMaster && matchStatus === 'MATCHED_EXISTING' ? bestMaster.defaultCategoryName : category,
      dietary: cluster.dietary,
      suggestedPricePaise: avgPricePaise || bestMaster?.suggestedPricePaise || 0,
      description: cluster.description,
      matchStatus,
      similarityScore: bestScore,
      matchedMasterId: bestMaster ? bestMaster._id : null,
      matchedEan: bestMaster ? bestMaster.ean : null,
      matchedName: bestMaster ? bestMaster.name : null,
      suggestedDin,
      recommendedAction
    });
  }

  return candidates;
}
