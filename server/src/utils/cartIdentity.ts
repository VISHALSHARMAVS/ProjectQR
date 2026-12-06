export function buildCartLineKey(params: {
  menuItemId: string;
  variantName?: string | null;
  addons?: { name: string }[];
  notes?: string;
}): string {
  const variant = (params.variantName || '').trim();
  const addons = (params.addons ?? [])
    .map((a) => a.name.trim())
    .filter(Boolean)
    .sort()
    .join(',');
  const notes = (params.notes || '').trim();
  return `${params.menuItemId}::${variant}::${addons}::${notes}`;
}

export function buildCartSnapshotSignature(
  items: {
    menuItemId: unknown;
    quantity: number;
    selectedVariant?: { name: string } | null;
    selectedAddons?: { name: string }[];
    notes?: string;
  }[]
): string {
  return items
    .map((item) => `${buildCartLineKey({
      menuItemId: String(item.menuItemId),
      variantName: item.selectedVariant?.name,
      addons: item.selectedAddons,
      notes: item.notes
    })}#${item.quantity}`)
    .sort()
    .join('||');
}
