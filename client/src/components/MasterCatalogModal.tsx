import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../lib/api';
import { paiseFromRupees } from '../lib/format';
import { DietaryBadge, Loading, Modal } from './ui';
import type { MasterMenuItem } from '../types';

interface MasterCatalogResponse {
  items: MasterMenuItem[];
  categories: string[];
  cuisineTags: string[];
}

interface ImportResponse {
  importedCount: number;
  skippedCount: number;
  createdCategoriesCount: number;
}

interface MasterCatalogModalProps {
  onClose: () => void;
  onImported?: (summary: ImportResponse) => void;
}

export function MasterCatalogModal({ onClose, onImported }: MasterCatalogModalProps) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [cuisineTag, setCuisineTag] = useState('all');
  const [packagedOnly, setPackagedOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [customPrices, setCustomPrices] = useState<Record<string, string>>({});
  const [customDescriptions, setCustomDescriptions] = useState<Record<string, string>>({});
  const [customServings, setCustomServings] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  const catalogQuery = useQuery({
    queryKey: ['master-menu', cuisineTag, packagedOnly],
    queryFn: () => {
      const params = new URLSearchParams();
      if (cuisineTag !== 'all') params.set('cuisineTag', cuisineTag);
      if (packagedOnly) params.set('isPackagedGood', 'true');
      const qs = params.toString();
      return api.get<MasterCatalogResponse>(`/master-menu${qs ? `?${qs}` : ''}`);
    }
  });

  const items = useMemo(() => catalogQuery.data?.items ?? [], [catalogQuery.data?.items]);
  const cuisineTags = useMemo(() => catalogQuery.data?.cuisineTags ?? [], [catalogQuery.data?.cuisineTags]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    const isShortNumeric = /^\d{1,4}$/.test(q);
    const matches = items.filter((item) => {
      const eanLower = item.ean.toLowerCase();
      if (isShortNumeric) {
        return eanLower === q || eanLower.startsWith(q) || item.name.toLowerCase().includes(q);
      }
      return (
        item.name.toLowerCase().includes(q) ||
        eanLower.includes(q) ||
        item.defaultCategoryName.toLowerCase().includes(q) ||
        (item.translations?.hi?.name?.toLowerCase().includes(q) ?? false) ||
        (item.translations?.mr?.name?.toLowerCase().includes(q) ?? false)
      );
    });
    if (isShortNumeric) {
      return [...matches].sort((a, b) => {
        const aExact = a.ean.toLowerCase() === q ? 0 : a.ean.toLowerCase().startsWith(q) ? 1 : 2;
        const bExact = b.ean.toLowerCase() === q ? 0 : b.ean.toLowerCase().startsWith(q) ? 1 : 2;
        return aExact - bExact;
      });
    }
    return matches;
  }, [items, search]);

  const selectableVisible = useMemo(
    () => filteredItems.filter((item) => !item.alreadyInMenu),
    [filteredItems]
  );

  const toggleSelect = (item: MasterMenuItem) => {
    if (item.alreadyInMenu) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(item._id)) {
        next.delete(item._id);
      } else {
        next.add(item._id);
      }
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of selectableVisible) {
        next.add(item._id);
      }
      return next;
    });
  };

  const importMutation = useMutation({
    mutationFn: async () => {
      const payloadItems = Array.from(selectedIds).map((masterItemId) => {
        const rawPrice = customPrices[masterItemId];
        let pricePaise: number | undefined;
        if (rawPrice !== undefined && rawPrice.trim() !== '') {
          const parsed = paiseFromRupees(rawPrice);
          if (parsed === null) {
            throw new Error('Enter valid rupee prices (up to 2 decimal places) for selected items.');
          }
          pricePaise = parsed;
        }
        const rawDescription = customDescriptions[masterItemId];
        const rawServing = customServings[masterItemId];
        return {
          masterItemId,
          ...(pricePaise !== undefined ? { pricePaise } : {}),
          ...(rawDescription !== undefined ? { description: rawDescription.trim() } : {}),
          ...(rawServing !== undefined ? { servingLabel: rawServing.trim() } : {})
        };
      });
      return api.post<ImportResponse>('/master-menu/import', { items: payloadItems });
    },
    onSuccess: async (data) => {
      setError('');
      setSelectedIds(new Set());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['staff-menu'] }),
        queryClient.invalidateQueries({ queryKey: ['staff-menu-items'] }),
        queryClient.invalidateQueries({ queryKey: ['staff-categories'] }),
        queryClient.invalidateQueries({ queryKey: ['master-menu'] })
      ]);
      onImported?.(data);
      onClose();
    },
    onError: (cause: Error) => {
      setError(cause instanceof ApiError ? cause.message : cause.message || 'Could not import selected dishes.');
    }
  });

  return (
    <Modal title="Import from Master Menu Catalog" onClose={() => { if (!importMutation.isPending) onClose(); }} width={760}>
      <p className="muted" style={{ margin: '0 0 12px', fontSize: 13 }}>
        Pick standardized dishes by Dish Identification Number to clone them into your restaurant menu. Categories are auto-created if missing, and you can customize prices anytime.
      </p>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        <input
          type="search"
          className="input"
          placeholder="Search dish name or Dish Identification Number (e.g. Paneer Tikka, 1, 2)"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ flex: '1 1 260px' }}
          autoFocus
        />
        <select
          className="select"
          value={cuisineTag}
          onChange={(e) => setCuisineTag(e.target.value)}
          style={{ flex: '0 1 180px' }}
        >
          <option value="all">All Cuisines</option>
          {cuisineTags.map((tag) => (
            <option key={tag} value={tag}>
              {tag.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
            </option>
          ))}
        </select>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: '0 8px' }}>
          <input type="checkbox" checked={packagedOnly} onChange={(e) => setPackagedOnly(e.target.checked)} />
          Packaged / Barcode only
        </label>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
        <span className="muted" style={{ fontSize: 12 }}>
          Showing {filteredItems.length} catalog items · <strong>{selectedIds.size}</strong> selected
        </span>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="btn secondary small"
            onClick={selectAllVisible}
            disabled={selectableVisible.length === 0}
          >
            Select all visible ({selectableVisible.length})
          </button>
          {selectedIds.size > 0 && (
            <button type="button" className="btn ghost small" onClick={() => setSelectedIds(new Set())}>
              Clear
            </button>
          )}
        </div>
      </div>

      {error && <div className="form-error" role="alert" style={{ marginBottom: 10 }}>{error}</div>}

      {catalogQuery.isLoading ? (
        <Loading label="Loading Master Menu Catalog…" />
      ) : filteredItems.length === 0 ? (
        <div style={{ padding: 28, textAlign: 'center', color: 'var(--muted)' }}>
          No matching items in Master Catalog.
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 8, maxHeight: 390, overflowY: 'auto', paddingRight: 4 }}>
          {filteredItems.map((item) => {
            const isSelected = selectedIds.has(item._id);
            const calibratedPaise = item.avgAdoptedPricePaise && item.avgAdoptedPricePaise > 0 ? item.avgAdoptedPricePaise : item.suggestedPricePaise;
            const priceText = customPrices[item._id] ?? (calibratedPaise / 100).toFixed(0);
            return (
              <div
                key={item._id}
                onClick={() => toggleSelect(item)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '10px 12px',
                  borderRadius: 10,
                  cursor: item.alreadyInMenu ? 'default' : 'pointer',
                  opacity: item.alreadyInMenu ? 0.65 : 1,
                  background: isSelected ? 'var(--soft-green)' : 'var(--paper)',
                  border: `1px solid ${isSelected ? 'var(--green)' : 'var(--line)'}`
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, flex: 1 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(item.alreadyInMenu || isSelected)}
                    disabled={Boolean(item.alreadyInMenu)}
                    onChange={() => toggleSelect(item)}
                    onClick={(e) => e.stopPropagation()}
                    style={{ marginTop: 4 }}
                  />
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <DietaryBadge type={item.dietary} />
                      <strong style={{ fontSize: 13.5 }}>{item.name}</strong>
                      <span className="pill gray" style={{ fontSize: 10.5, fontFamily: 'monospace' }}>
                        {item.ean}
                      </span>
                      <span className="pill gray" style={{ fontSize: 10.5 }}>
                        {item.defaultCategoryName}
                      </span>
                      {item.jainAvailable && (
                        <span className="pill green" style={{ fontSize: 10, fontWeight: 700 }}>
                          Jain option
                        </span>
                      )}
                      {(item.importCount ?? 0) > 0 && (
                        <span className="pill orange" style={{ fontSize: 10, fontWeight: 700 }}>
                          Used by {item.importCount} {item.importCount === 1 ? 'kitchen' : 'kitchens'}
                        </span>
                      )}
                      {item.nutrition?.caloriesKcal != null && (
                        <span className="pill gray" style={{ fontSize: 10, fontWeight: 650 }}>
                          {item.servingLabel ? `${item.servingLabel} · ` : ''}{item.nutrition.caloriesKcal} kcal{item.nutrition.proteinG != null ? ` · ${item.nutrition.proteinG}g P` : ''}
                        </span>
                      )}
                      {item.alreadyInMenu && (
                        <span className="pill green" style={{ fontSize: 10, fontWeight: 750 }}>
                          ✓ In menu
                        </span>
                      )}
                    </div>
                    {!item.alreadyInMenu ? (
                      <div style={{ marginTop: 6 }} onClick={(e) => e.stopPropagation()}>
                        <input
                          type="text"
                          className="input"
                          maxLength={500}
                          value={customDescriptions[item._id] ?? item.description ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCustomDescriptions((prev) => ({ ...prev, [item._id]: val }));
                            if (!isSelected) {
                              setSelectedIds((prev) => new Set(prev).add(item._id));
                            }
                          }}
                          placeholder="Custom description for your menu (optional)"
                          style={{ width: '100%', fontSize: 11.5, padding: '4px 8px', height: 28, color: 'var(--muted)' }}
                        />
                      </div>
                    ) : item.description ? (
                      <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                        {item.description}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div
                  style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="text"
                    maxLength={40}
                    className="input"
                    disabled={Boolean(item.alreadyInMenu)}
                    value={customServings[item._id] ?? item.servingLabel ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomServings((prev) => ({ ...prev, [item._id]: val }));
                      if (!isSelected && !item.alreadyInMenu) {
                        setSelectedIds((prev) => new Set(prev).add(item._id));
                      }
                    }}
                    placeholder="Qty (e.g. 100g)"
                    title="Serving quantity / weight"
                    style={{ width: 92, height: 32, padding: '4px 8px', fontSize: 12 }}
                  />
                  <span className="muted" style={{ fontSize: 12 }}>₹</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    className="input"
                    disabled={Boolean(item.alreadyInMenu)}
                    value={priceText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomPrices((prev) => ({ ...prev, [item._id]: val }));
                      if (!isSelected && !item.alreadyInMenu) {
                        setSelectedIds((prev) => new Set(prev).add(item._id));
                      }
                    }}
                    style={{ width: 78, height: 32, padding: '4px 8px', fontSize: 13 }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="toolbar" style={{ justifyContent: 'space-between', marginTop: 16 }}>
        <button type="button" className="btn secondary" onClick={onClose} disabled={importMutation.isPending}>
          Cancel
        </button>
        <button
          type="button"
          className="btn"
          disabled={selectedIds.size === 0 || importMutation.isPending}
          onClick={() => importMutation.mutate()}
        >
          {importMutation.isPending ? 'Importing…' : `Import ${selectedIds.size} selected item${selectedIds.size === 1 ? '' : 's'}`}
        </button>
      </div>
    </Modal>
  );
}
