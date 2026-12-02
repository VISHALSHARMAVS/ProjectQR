import type { MenuItem, MenuItemAddon, MenuItemVariant, NutritionInfo } from '../types';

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

export interface ComputedNutrition {
  caloriesKcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
}

const COMMON_ADDON_NUTRITION_FALLBACK: Array<{ match: RegExp; nutrition: ComputedNutrition }> = [
  { match: /\bghee\b/i, nutrition: { caloriesKcal: 90, proteinG: 0, carbsG: 0, fatG: 10, fiberG: 0 } },
  { match: /\bbutter\b/i, nutrition: { caloriesKcal: 72, proteinG: 0.1, carbsG: 0, fatG: 8.1, fiberG: 0 } },
  { match: /\b(cheese|mozzarella)\b/i, nutrition: { caloriesKcal: 95, proteinG: 6, carbsG: 1, fatG: 7.5, fiberG: 0 } },
  { match: /\bdip\b/i, nutrition: { caloriesKcal: 110, proteinG: 2, carbsG: 3.5, fatG: 9.8, fiberG: 0 } },
  { match: /\bpav\b/i, nutrition: { caloriesKcal: 180, proteinG: 5, carbsG: 34, fatG: 2.2, fiberG: 1.4 } },
  { match: /\bcurd\b/i, nutrition: { caloriesKcal: 65, proteinG: 3.5, carbsG: 4.8, fatG: 3.5, fiberG: 0 } },
  { match: /\bice\s*cream\b/i, nutrition: { caloriesKcal: 135, proteinG: 2.2, carbsG: 16, fatG: 7, fiberG: 0 } },
  { match: /\bsyrup\b/i, nutrition: { caloriesKcal: 60, proteinG: 0, carbsG: 15, fatG: 0, fiberG: 0 } }
];

function resolveAddonNutrition(addon: MenuItemAddon): NutritionInfo | null {
  if (addon.nutrition && addon.nutrition.caloriesKcal != null) return addon.nutrition;
  const hit = COMMON_ADDON_NUTRITION_FALLBACK.find((entry) => entry.match.test(addon.name));
  return hit ? hit.nutrition : null;
}

export function computeLineUnitNutrition(
  menuItem: MenuItem | undefined,
  selectedVariant?: MenuItemVariant | null,
  selectedAddons?: MenuItemAddon[] | null
): ComputedNutrition | null {
  if (!menuItem) return null;
  const matchedVariant = selectedVariant
    ? menuItem.variants?.find((v) => v.name === selectedVariant.name) ?? selectedVariant
    : null;
  const baseSource = matchedVariant?.nutrition?.caloriesKcal != null ? matchedVariant.nutrition : menuItem.nutrition;
  if (!baseSource || baseSource.caloriesKcal == null) return null;

  const total: ComputedNutrition = {
    caloriesKcal: baseSource.caloriesKcal ?? 0,
    proteinG: baseSource.proteinG ?? 0,
    carbsG: baseSource.carbsG ?? 0,
    fatG: baseSource.fatG ?? 0,
    fiberG: baseSource.fiberG ?? 0
  };

  for (const selected of selectedAddons ?? []) {
    const dbAddon = menuItem.addons?.find((a) => a.name === selected.name) ?? selected;
    const addonNut = resolveAddonNutrition(dbAddon);
    if (!addonNut) continue;
    total.caloriesKcal += addonNut.caloriesKcal ?? 0;
    total.proteinG += addonNut.proteinG ?? 0;
    total.carbsG += addonNut.carbsG ?? 0;
    total.fatG += addonNut.fatG ?? 0;
    total.fiberG += addonNut.fiberG ?? 0;
  }

  return {
    caloriesKcal: Math.round(total.caloriesKcal),
    proteinG: roundMacro(total.proteinG),
    carbsG: roundMacro(total.carbsG),
    fatG: roundMacro(total.fatG),
    fiberG: roundMacro(total.fiberG)
  };
}

export function computeCartTotalNutrition(
  cart: Array<{ menuItemId: string; quantity: number; selectedVariant?: MenuItemVariant | null; selectedAddons?: MenuItemAddon[] }>,
  menuItemMap: Map<string, MenuItem>
): ComputedNutrition {
  const sum: ComputedNutrition = { caloriesKcal: 0, proteinG: 0, carbsG: 0, fatG: 0, fiberG: 0 };
  for (const line of cart) {
    const unit = computeLineUnitNutrition(menuItemMap.get(line.menuItemId), line.selectedVariant, line.selectedAddons);
    if (!unit) continue;
    sum.caloriesKcal += unit.caloriesKcal * line.quantity;
    sum.proteinG += unit.proteinG * line.quantity;
    sum.carbsG += unit.carbsG * line.quantity;
    sum.fatG += unit.fatG * line.quantity;
    sum.fiberG += unit.fiberG * line.quantity;
  }
  return {
    caloriesKcal: Math.round(sum.caloriesKcal),
    proteinG: roundMacro(sum.proteinG),
    carbsG: roundMacro(sum.carbsG),
    fatG: roundMacro(sum.fatG),
    fiberG: roundMacro(sum.fiberG)
  };
}
