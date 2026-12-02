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

function parseServing(label: string): { qty: number; unit: string } | null {
  const match = label.trim().match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]+)?/);
  if (!match) return null;
  const qty = Number(match[1]);
  if (!Number.isFinite(qty) || qty <= 0) return null;
  return { qty, unit: normalizeUnit(match[2] || '') };
}

export function scaleNutritionByServing(
  fromLabel: string,
  toLabel: string,
  nutrition?: {
    caloriesKcal?: number | null;
    proteinG?: number | null;
    carbsG?: number | null;
    fatG?: number | null;
    fiberG?: number | null;
  } | null
) {
  const base = nutrition ?? { caloriesKcal: null, proteinG: null, carbsG: null, fatG: null, fiberG: null };
  const from = parseServing(fromLabel);
  const to = parseServing(toLabel);
  if (!from || !to) return base;

  let factor: number | null = null;
  if (from.unit === to.unit) factor = to.qty / from.qty;
  else if (from.unit === 'g' && to.unit === 'kg') factor = (to.qty * 1000) / from.qty;
  else if (from.unit === 'kg' && to.unit === 'g') factor = to.qty / (from.qty * 1000);
  else if (from.unit === 'ml' && to.unit === 'l') factor = (to.qty * 1000) / from.qty;
  else if (from.unit === 'l' && to.unit === 'ml') factor = to.qty / (from.qty * 1000);

  if (factor === null || factor === 1) return base;

  const round1 = (v: number | null | undefined) => (typeof v === 'number' ? Math.round(v * factor! * 10) / 10 : null);
  return {
    caloriesKcal: typeof base.caloriesKcal === 'number' ? Math.round(base.caloriesKcal * factor) : null,
    proteinG: round1(base.proteinG),
    carbsG: round1(base.carbsG),
    fatG: round1(base.fatG),
    fiberG: round1(base.fiberG)
  };
}
