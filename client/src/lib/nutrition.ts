export interface ParsedServing {
  qty: number;
  unit: string;
}

function normalizeUnit(raw: string): string {
  const clean = raw.trim().toLowerCase().replace(/\.$/, '');
  if (['pc', 'pcs', 'piece', 'pieces'].includes(clean)) return 'pc';
  if (['g', 'gm', 'gms', 'gram', 'grams'].includes(clean)) return 'g';
  if (['kg', 'kgs'].includes(clean)) return 'kg';
  if (['ml', 'mls'].includes(clean)) return 'ml';
  if (['l', 'ltr', 'litre', 'litres', 'liter', 'liters'].includes(clean)) return 'l';
  if (['thali', 'thalis'].includes(clean)) return 'thali';
  if (['cup', 'cups'].includes(clean)) return 'cup';
  if (['glass', 'glasses'].includes(clean)) return 'glass';
  return clean;
}

export function parseServingLabel(label: string): ParsedServing | null {
  const match = label.trim().match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]+)?/);
  if (!match) return null;
  const qty = Number(match[1]);
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const unit = normalizeUnit(match[2] || '');
  return { qty, unit };
}

export function getServingScaleFactor(fromLabel: string, toLabel: string): number | null {
  const from = parseServingLabel(fromLabel);
  const to = parseServingLabel(toLabel);
  if (!from || !to) return null;

  // Allow g <-> kg and ml <-> l conversions as well as matching units
  if (from.unit === to.unit) {
    return to.qty / from.qty;
  }
  if (from.unit === 'g' && to.unit === 'kg') return (to.qty * 1000) / from.qty;
  if (from.unit === 'kg' && to.unit === 'g') return to.qty / (from.qty * 1000);
  if (from.unit === 'ml' && to.unit === 'l') return (to.qty * 1000) / from.qty;
  if (from.unit === 'l' && to.unit === 'ml') return to.qty / (from.qty * 1000);
  return null;
}

export function roundMacro(value: number, decimals = 1): number {
  const pow = 10 ** decimals;
  return Math.round(value * pow) / pow;
}
