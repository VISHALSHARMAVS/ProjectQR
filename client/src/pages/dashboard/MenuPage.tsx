import { stockLabel } from '../../lib/dishAvailability';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { money, paiseFromRupees } from '../../lib/format';
import { getServingScaleFactor, roundMacro } from '../../lib/nutrition';
import { MasterCatalogModal } from '../../components/MasterCatalogModal';
import { BarcodeScannerModal } from '../../components/BarcodeScannerModal';
import { DietaryBadge, EmptyState, ErrorPanel, Loading, Modal } from '../../components/ui';
import type { Category, DietaryType, MasterMenuItem, MenuItem, MenuItemAddon, MenuItemVariant } from '../../types';

interface MenuPayload { items: MenuItem[] }
interface CategoryPayload { categories: Category[] }
interface ItemResponse { item: MenuItem }

interface FormState {
  categoryId: string;
  ean: string;
  name: string;
  description: string;
  price: string;
  roomServicePrice: string;
  variants: { name: string; price: string }[];
  addons: { name: string; price: string }[];
  imageUrl: string;
  available: boolean;
  dailyStock: string;
  dietary: DietaryType;
  servingLabel: string;
  caloriesKcal: string;
  proteinG: string;
  carbsG: string;
  fatG: string;
  fiberG: string;
  preparationMinutes: string;
  displayOrder: string;
  isBestseller: boolean;
  isChefSpecial: boolean;
  hiName: string;
  hiDescription: string;
  mrName: string;
  mrDescription: string;
}

const blank: FormState = {
  categoryId: '',
  ean: '',
  name: '',
  description: '',
  price: '',
  roomServicePrice: '',
  variants: [],
  addons: [],
  imageUrl: '',
  available: true,
  dailyStock: '',
  dietary: 'VEG',
  servingLabel: '',
  caloriesKcal: '',
  proteinG: '',
  carbsG: '',
  fatG: '',
  fiberG: '',
  preparationMinutes: '',
  displayOrder: '0',
  isBestseller: false,
  isChefSpecial: false,
  hiName: '',
  hiDescription: '',
  mrName: '',
  mrDescription: ''
};

export default function MenuPage() {
  const queryClient = useQueryClient();
  const itemsQuery = useQuery({ queryKey: ['staff-menu'], refetchInterval: 20000, queryFn: () => api.get<MenuPayload>('/menu') });
  const categoriesQuery = useQuery({ queryKey: ['staff-categories'], queryFn: () => api.get<CategoryPayload>('/categories') });
  const [searchParams, setSearchParams] = useSearchParams();
  const [editing, setEditing] = useState<MenuItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [masterModalOpen, setMasterModalOpen] = useState(() => searchParams.get('importMaster') === '1');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [importNotice, setImportNotice] = useState('');
  const [eanLookupMsg, setEanLookupMsg] = useState('');
  const [eanLookupLoading, setEanLookupLoading] = useState(false);
  const [servingBaseline, setServingBaseline] = useState<{
    servingLabel: string;
    caloriesKcal: number | null;
    proteinG: number | null;
    carbsG: number | null;
    fatG: number | null;
    fiberG: number | null;
  } | null>(null);
  const [macrosManuallyEdited, setMacrosManuallyEdited] = useState(false);
  const [form, setForm] = useState<FormState>(blank);
  const [image, setImage] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [deleteItem, setDeleteItem] = useState<MenuItem | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [dietaryFilter, setDietaryFilter] = useState<'ALL' | DietaryType>('ALL');

  const activeCategories = categoriesQuery.data?.categories.filter((category) => category.active) ?? [];

  const save = useMutation({
    mutationFn: async () => {
      const pricePaise = paiseFromRupees(form.price);
      if (pricePaise === null) throw new Error('Enter a valid base price in rupees, with up to two decimal places.');
      if (!form.categoryId) throw new Error('Choose a category for this item.');

      // Validate and parse variants
      const parsedVariants: MenuItemVariant[] = [];
      for (const v of form.variants) {
        if (!v.name.trim()) continue;
        const vPaise = paiseFromRupees(v.price);
        if (vPaise === null) throw new Error(`Invalid price for variant "${v.name}".`);
        parsedVariants.push({ name: v.name.trim(), pricePaise: vPaise });
      }

      // Validate and parse addons
      const parsedAddons: MenuItemAddon[] = [];
      for (const a of form.addons) {
        if (!a.name.trim()) continue;
        const aPaise = paiseFromRupees(a.price);
        if (aPaise === null) throw new Error(`Invalid price for add-on "${a.name}".`);
        parsedAddons.push({ name: a.name.trim(), pricePaise: aPaise });
      }

      const roomServicePricePaise = form.roomServicePrice.trim() === '' ? null : paiseFromRupees(form.roomServicePrice);
      if (form.roomServicePrice.trim() !== '' && roomServicePricePaise === null) {
        throw new Error('Enter a valid room service price in rupees, or leave empty.');
      }
      const body = {
        categoryId: form.categoryId,
        ean: form.ean.trim().toUpperCase(),
        name: form.name.trim(),
        description: form.description.trim(),
        pricePaise,
        roomServicePricePaise,
        variants: parsedVariants,
        addons: parsedAddons,
        imageUrl: form.imageUrl.trim(),
        available: form.available,
        dailyStock: form.dailyStock.trim() === '' ? null : Math.max(0, Math.floor(Number(form.dailyStock))),
        dietary: form.dietary,
        servingLabel: form.servingLabel.trim(),
        nutrition: {
          caloriesKcal: form.caloriesKcal.trim() === '' ? null : Number(form.caloriesKcal),
          proteinG: form.proteinG.trim() === '' ? null : Number(form.proteinG),
          carbsG: form.carbsG.trim() === '' ? null : Number(form.carbsG),
          fatG: form.fatG.trim() === '' ? null : Number(form.fatG),
          fiberG: form.fiberG.trim() === '' ? null : Number(form.fiberG)
        },
        preparationMinutes: form.preparationMinutes ? Number(form.preparationMinutes) : null,
        displayOrder: Number(form.displayOrder || 0),
        isBestseller: form.isBestseller,
        isChefSpecial: form.isChefSpecial,
        translations: {
          hi: { name: form.hiName.trim(), description: form.hiDescription.trim() },
          mr: { name: form.mrName.trim(), description: form.mrDescription.trim() }
        }
      };

      const response = editing
        ? await api.patch<ItemResponse>(`/menu/${editing._id}`, body)
        : await api.post<ItemResponse>('/menu', body);

      if (image) await api.upload<ItemResponse>(`/menu/${response.item._id}/image`, image);
    },
    onSuccess: async () => {
      setError('');
      setEditing(null);
      setModalOpen(false);
      setImage(null);
      setForm(blank);
      await queryClient.invalidateQueries({ queryKey: ['staff-menu'] });
    },
    onError: (cause: Error) => setError(cause instanceof ApiError ? cause.message : cause.message || 'The menu item could not be saved.')
  });

  const remove = useMutation({
    mutationFn: (item: MenuItem) => api.delete(`/menu/${item._id}`),
    onSuccess: async () => { setDeleteItem(null); await queryClient.invalidateQueries({ queryKey: ['staff-menu'] }); },
    onError: (cause: Error) => setError(cause instanceof ApiError ? cause.message : 'The menu item could not be deleted.')
  });

  const toggleAvailability = useMutation({
    mutationFn: (item: MenuItem) => api.patch(`/menu/${item._id}`, { available: !(item.manualAvailable ?? item.available) }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['staff-menu'] }),
    onError: (cause: Error) => setError(cause instanceof ApiError ? cause.message : 'Availability could not be changed.')
  });

  const openEdit = (item?: MenuItem): void => {
    setModalOpen(true);
    setEditing(item ?? null);
    setImage(null);
    setError('');
    setEanLookupMsg('');
    setMacrosManuallyEdited(false);
    if (item) {
      setServingBaseline(
        item.servingLabel
          ? {
              servingLabel: item.servingLabel,
              caloriesKcal: item.nutrition?.caloriesKcal ?? null,
              proteinG: item.nutrition?.proteinG ?? null,
              carbsG: item.nutrition?.carbsG ?? null,
              fatG: item.nutrition?.fatG ?? null,
              fiberG: item.nutrition?.fiberG ?? null
            }
          : null
      );
      setForm({
        categoryId: item.categoryId,
        ean: item.ean ?? '',
        name: item.name,
        description: item.description,
        price: (item.pricePaise / 100).toFixed(2),
        roomServicePrice: item.roomServicePricePaise != null ? (item.roomServicePricePaise / 100).toFixed(2) : '',
        variants: (item.variants || []).map((v) => ({ name: v.name, price: (v.pricePaise / 100).toFixed(2) })),
        addons: (item.addons || []).map((a) => ({ name: a.name, price: (a.pricePaise / 100).toFixed(2) })),
        imageUrl: item.imageUrl,
        available: item.manualAvailable ?? item.available,
        dailyStock: item.dailyStock !== null && item.dailyStock !== undefined ? String(item.dailyStock) : '',
        dietary: item.dietary ?? 'VEG',
        servingLabel: item.servingLabel ?? '',
        caloriesKcal: item.nutrition?.caloriesKcal != null ? String(item.nutrition.caloriesKcal) : '',
        proteinG: item.nutrition?.proteinG != null ? String(item.nutrition.proteinG) : '',
        carbsG: item.nutrition?.carbsG != null ? String(item.nutrition.carbsG) : '',
        fatG: item.nutrition?.fatG != null ? String(item.nutrition.fatG) : '',
        fiberG: item.nutrition?.fiberG != null ? String(item.nutrition.fiberG) : '',
        preparationMinutes: item.preparationMinutes ? String(item.preparationMinutes) : '',
        displayOrder: String(item.displayOrder),
        isBestseller: item.isBestseller ?? false,
        isChefSpecial: item.isChefSpecial ?? false,
        hiName: item.translations?.hi?.name ?? '',
        hiDescription: item.translations?.hi?.description ?? '',
        mrName: item.translations?.mr?.name ?? '',
        mrDescription: item.translations?.mr?.description ?? ''
      });
    } else {
      setServingBaseline(null);
      setForm({ ...blank, categoryId: activeCategories[0]?._id ?? '' });
    }
  };

  if (itemsQuery.isLoading || categoriesQuery.isLoading) return <Loading />;
  if (itemsQuery.error || categoriesQuery.error || !itemsQuery.data || !categoriesQuery.data) {
    return <ErrorPanel message="Menu data could not be loaded." retry={() => { void itemsQuery.refetch(); void categoriesQuery.refetch(); }} />;
  }

  const items = itemsQuery.data.items;
  const categories = categoriesQuery.data.categories;
  const update = <K extends keyof FormState>(key: K, value: FormState[K]): void => setForm((current) => ({ ...current, [key]: value }));

  const addVariantRow = () => {
    setForm((curr) => ({ ...curr, variants: [...curr.variants, { name: '', price: '' }] }));
  };
  const removeVariantRow = (index: number) => {
    setForm((curr) => ({ ...curr, variants: curr.variants.filter((_, i) => i !== index) }));
  };
  const updateVariantRow = (index: number, field: 'name' | 'price', val: string) => {
    setForm((curr) => {
      const next = [...curr.variants];
      if (next[index]) next[index] = { ...next[index], [field]: val };
      return { ...curr, variants: next };
    });
  };

  const addAddonRow = () => {
    setForm((curr) => ({ ...curr, addons: [...curr.addons, { name: '', price: '' }] }));
  };
  const removeAddonRow = (index: number) => {
    setForm((curr) => ({ ...curr, addons: curr.addons.filter((_, i) => i !== index) }));
  };
  const updateAddonRow = (index: number, field: 'name' | 'price', val: string) => {
    setForm((curr) => {
      const next = [...curr.addons];
      if (next[index]) next[index] = { ...next[index], [field]: val };
      return { ...curr, addons: next };
    });
  };

  const lookupEan = async () => {
    const code = form.ean.trim().toUpperCase();
    if (code.length < 1) {
      setEanLookupMsg('Enter a Dish Identification Number to look up.');
      return;
    }
    setEanLookupLoading(true);
    setEanLookupMsg('');
    try {
      const res = await api.get<{ source: 'restaurant' | 'master'; menuItem: MenuItem | null; masterItem: MasterMenuItem | null }>(`/master-menu/ean/${encodeURIComponent(code)}`);
      if (res.source === 'restaurant' && res.menuItem) {
        setEanLookupMsg(`Already in your menu as "${res.menuItem.name}".`);
      } else if (res.masterItem) {
        const m = res.masterItem;
        const matchedCat = activeCategories.find((c) => c.name.trim().toLowerCase() === m.defaultCategoryName.trim().toLowerCase());
        setForm((curr) => ({
          ...curr,
          ean: m.ean,
          name: m.name,
          description: m.description || curr.description,
          price: (m.suggestedPricePaise / 100).toFixed(2),
          dietary: m.dietary,
          servingLabel: m.servingLabel ?? curr.servingLabel,
          caloriesKcal: m.nutrition?.caloriesKcal != null ? String(m.nutrition.caloriesKcal) : curr.caloriesKcal,
          proteinG: m.nutrition?.proteinG != null ? String(m.nutrition.proteinG) : curr.proteinG,
          carbsG: m.nutrition?.carbsG != null ? String(m.nutrition.carbsG) : curr.carbsG,
          fatG: m.nutrition?.fatG != null ? String(m.nutrition.fatG) : curr.fatG,
          fiberG: m.nutrition?.fiberG != null ? String(m.nutrition.fiberG) : curr.fiberG,
          preparationMinutes: m.preparationMinutes ? String(m.preparationMinutes) : curr.preparationMinutes,
          categoryId: matchedCat?._id ?? curr.categoryId,
          hiName: m.translations?.hi?.name ?? curr.hiName,
          mrName: m.translations?.mr?.name ?? curr.mrName
        }));
        setEanLookupMsg(`Pre-filled from Master Catalog: ${m.name}`);
      }
    } catch (cause) {
      setEanLookupMsg(cause instanceof ApiError ? cause.message : 'Dish Identification Number lookup failed.');
    } finally {
      setEanLookupLoading(false);
    }
  };

  const handleServingChange = (nextServing: string) => {
    if (!macrosManuallyEdited && servingBaseline) {
      const factor = getServingScaleFactor(servingBaseline.servingLabel, nextServing);
      if (factor !== null) {
        setForm((curr) => ({
          ...curr,
          servingLabel: nextServing,
          caloriesKcal: servingBaseline.caloriesKcal != null ? String(Math.round(servingBaseline.caloriesKcal * factor)) : curr.caloriesKcal,
          proteinG: servingBaseline.proteinG != null ? String(roundMacro(servingBaseline.proteinG * factor)) : curr.proteinG,
          carbsG: servingBaseline.carbsG != null ? String(roundMacro(servingBaseline.carbsG * factor)) : curr.carbsG,
          fatG: servingBaseline.fatG != null ? String(roundMacro(servingBaseline.fatG * factor)) : curr.fatG,
          fiberG: servingBaseline.fiberG != null ? String(roundMacro(servingBaseline.fiberG * factor)) : curr.fiberG
        }));
        return;
      }
    }
    update('servingLabel', nextServing);
  };

  return (
    <>
      <div className="heading-row">
        <div>
          <span className="eyebrow">What guests can order</span>
          <h1>Menu items</h1>
          <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>Manage names, Dish Identification Numbers, portions, add-ons, photos and availability.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link className="btn secondary" to="/dashboard/categories">
            📂 Categories
          </Link>
          <Link className="btn secondary" to="/dashboard/catalog">
            🔍 Catalog &amp; CSV
          </Link>
          <button type="button" className="btn secondary" onClick={() => setScannerOpen(true)}>
            📷 Scan Barcode
          </button>
          <button type="button" className="btn secondary" onClick={() => setMasterModalOpen(true)}>
            📚 Import from Master Menu
          </button>
          <button className="btn" onClick={() => openEdit()} disabled={!activeCategories.length}>
            ➕ Add menu item
          </button>
        </div>
      </div>

      {importNotice && (
        <div className="notice" style={{ marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{importNotice}</span>
          <button type="button" className="btn ghost small" onClick={() => setImportNotice('')}>✕</button>
        </div>
      )}

      {!activeCategories.length && (
        <div className="notice" style={{ marginBottom: 14 }}>
          Create an active category before adding menu items. <Link to="/dashboard/categories" style={{ textDecoration: 'underline', fontWeight: 700 }}>Manage categories</Link>
        </div>
      )}

      <section className="surface" style={{ padding: 14, marginBottom: 14, borderRadius: 14 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="search"
            className="input"
            aria-label="Search menu items"
            placeholder="Search dishes by name…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ flex: '1 1 220px', minHeight: 38 }}
          />
          <select
            className="select"
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            style={{ flex: '0 1 200px', minHeight: 38 }}
          >
            <option value="ALL">All categories</option>
            {categories.map((cat) => (
              <option key={cat._id} value={cat._id}>{cat.name}</option>
            ))}
          </select>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(['ALL', 'VEG', 'NON_VEG', 'EGG'] as const).map((diet) => (
              <button
                key={diet}
                type="button"
                className={`btn small ${dietaryFilter === diet ? '' : 'secondary'}`}
                onClick={() => setDietaryFilter(diet)}
                style={{ borderRadius: 20 }}
              >
                {diet === 'ALL' ? 'All' : diet === 'VEG' ? 'Veg' : diet === 'NON_VEG' ? 'Non-Veg' : 'Egg'}
              </button>
            ))}
          </div>
          {(searchQuery || categoryFilter !== 'ALL' || dietaryFilter !== 'ALL') && (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => {
                setSearchQuery('');
                setCategoryFilter('ALL');
                setDietaryFilter('ALL');
              }}
            >
              Clear filters
            </button>
          )}
        </div>
      </section>

      {(() => {
        const q = searchQuery.trim().toLowerCase();
        const filteredItems = items.filter((item) => {
          if (q && !item.name.toLowerCase().includes(q) && !item.description.toLowerCase().includes(q) && !(item.ean?.toLowerCase().includes(q) ?? false)) return false;
          if (categoryFilter !== 'ALL' && item.categoryId !== categoryFilter) return false;
          if (dietaryFilter !== 'ALL' && (item.dietary || 'VEG') !== dietaryFilter) return false;
          return true;
        });

        return (
      <section className="surface table-wrap">
        {items.length === 0 ? (
          <EmptyState
            title="Your menu is ready to grow"
            description="Import dishes in seconds from the Master Menu Catalog or add your own custom dish."
            action={
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <button type="button" className="btn small" onClick={() => setMasterModalOpen(true)}>
                  📚 Import from Master Menu
                </button>
                {activeCategories.length > 0 && (
                  <button type="button" className="btn secondary small" onClick={() => openEdit()}>
                    Add a custom item
                  </button>
                )}
              </div>
            }
          />
        ) : filteredItems.length === 0 ? (
          <EmptyState
            title="No matching dishes"
            description="No menu items match your current search or filters."
            action={
              <button
                type="button"
                className="btn secondary small"
                onClick={() => {
                  setSearchQuery('');
                  setCategoryFilter('ALL');
                  setDietaryFilter('ALL');
                }}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Category</th>
                <th>Price / Variants</th>
                <th>Customizations</th>
                <th>Availability</th>
                <th>Prep time</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filteredItems.map((item) => (
                <tr key={item._id}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ width: 42, height: 42, overflow: 'hidden', borderRadius: 10, background: '#edf0e8', flex: '0 0 auto' }}>
                        {item.imageUrl && <img src={item.imageUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
                      </div>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <DietaryBadge type={item.dietary} />
                          <strong>{item.name}</strong>
                          {item.ean && <span className="pill gray" style={{ fontSize: 10, fontFamily: 'monospace', padding: '1px 6px' }}>{item.ean}</span>}
                          {item.isBestseller && <span className="pill orange" style={{ fontSize: 10, padding: '1px 6px' }}>Bestseller</span>}
                          {item.isChefSpecial && <span className="pill green" style={{ fontSize: 10, padding: '1px 6px' }}>Chef’s Special</span>}
                        </div>
                        <small className="muted" style={{ display: 'block', maxWidth: 280 }}>{item.description}</small>
                      </div>
                    </div>
                  </td>
                  <td>{categories.find((category) => category._id === item.categoryId)?.name ?? 'Unassigned'}</td>
                  <td>
                    {item.variants && item.variants.length > 0 ? (
                      <div>
                        <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--green)' }}>
                          {item.variants.length} portion sizes
                        </span>
                        <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                          {item.variants.map((v) => `${v.name} (${money(v.pricePaise)})`).join(' · ')}
                        </div>
                      </div>
                    ) : (
                      money(item.pricePaise)
                    )}
                  </td>
                  <td>
                    {item.addons && item.addons.length > 0 ? (
                      <span className="pill gray" style={{ fontSize: 11 }}>
                        +{item.addons.length} add-ons
                      </span>
                    ) : (
                      <span className="muted" style={{ fontSize: 12 }}>—</span>
                    )}
                  </td>
                  <td>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                      <button
                        type="button"
                        className={`stock-toggle-btn ${item.available && item.dailyStock !== 0 ? 'in-stock' : 'sold-out'}`}
                        onClick={() => toggleAvailability.mutate(item)}
                        disabled={toggleAvailability.isPending}
                        title={(item.manualAvailable ?? item.available) ? 'Close manually' : 'Reopen subject to stock limits'}
                      >
                        <span className="stock-dot" />{(item.manualAvailable ?? item.available) ? 'Close manually' : 'Reopen'}
                      </button>
                      <small className="muted">{stockLabel(item)}</small>
                      <small>{item.available ? 'In stock' : 'Sold out'}</small>
                    </div>
                  </td>
                  <td>{item.preparationMinutes ? `${item.preparationMinutes} min` : '—'}</td>
                  <td>
                    <div className="toolbar">
                      <button className="btn secondary small" onClick={() => openEdit(item)}>Edit</button>
                      <button className="btn ghost small" onClick={() => setDeleteItem(item)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
        );
      })()}

      {modalOpen && (
        <Modal
          title={editing ? 'Edit menu item' : 'Add menu item'}
          onClose={() => {
            if (!save.isPending) {
              setEditing(null);
              setModalOpen(false);
              setForm(blank);
              setError('');
            }
          }}
          width={640}
        >
          <form className="form-grid" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
            {(() => {
              const eanLocked = Boolean(editing?.ean);
              return (
                <div className="field">
                  <label htmlFor="item-ean">
                    Dish Identification Number{' '}
                    <span className="muted">
                      {eanLocked ? '(Locked — cannot be changed)' : '(optional — e.g. 1, 2, 3 or packaged barcode)'}
                    </span>
                  </label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      id="item-ean"
                      className="input"
                      maxLength={32}
                      disabled={eanLocked}
                      value={form.ean}
                      onChange={(event) => update('ean', event.target.value.toUpperCase())}
                      placeholder="e.g. 1 or 8901764012273"
                      style={{ fontFamily: 'monospace', flex: 1, opacity: eanLocked ? 0.7 : 1 }}
                    />
                    {!eanLocked && (
                      <button
                        type="button"
                        className="btn secondary small"
                        disabled={eanLookupLoading || form.ean.trim().length < 1}
                        onClick={() => void lookupEan()}
                      >
                        {eanLookupLoading ? 'Looking up…' : 'Lookup Dish ID'}
                      </button>
                    )}
                  </div>
                  {eanLookupMsg && (
                    <small className="muted" style={{ display: 'block', marginTop: 4 }}>{eanLookupMsg}</small>
                  )}
                </div>
              );
            })()}

            <div className="field">
              <label htmlFor="item-name">Item name</label>
              <input id="item-name" className="input" required maxLength={120} value={form.name} onChange={(event) => update('name', event.target.value)} placeholder="e.g. Butter Chicken / Paneer Tikka" />
            </div>

            <div className="field">
              <label htmlFor="item-category">Category</label>
              <select id="item-category" className="select" required value={form.categoryId} onChange={(event) => update('categoryId', event.target.value)}>
                {activeCategories.map((category) => <option key={category._id} value={category._id}>{category.name}</option>)}
              </select>
            </div>

            <div className="field">
              <label>Food type / Dietary</label>
              <div style={{ display: 'flex', gap: 12, marginTop: 4, flexWrap: 'wrap' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13 }}>
                  <input type="radio" name="item-dietary" checked={form.dietary === 'VEG'} onChange={() => update('dietary', 'VEG')} />
                  <DietaryBadge type="VEG" /> Pure Veg
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13 }}>
                  <input type="radio" name="item-dietary" checked={form.dietary === 'NON_VEG'} onChange={() => update('dietary', 'NON_VEG')} />
                  <DietaryBadge type="NON_VEG" /> Non-Veg
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 13 }}>
                  <input type="radio" name="item-dietary" checked={form.dietary === 'EGG'} onChange={() => update('dietary', 'EGG')} />
                  <DietaryBadge type="EGG" /> Contains Egg
                </label>
              </div>
            </div>

            <div className="field">
              <label htmlFor="item-description">Description</label>
              <textarea id="item-description" className="textarea" maxLength={500} value={form.description} onChange={(event) => update('description', event.target.value)} placeholder="Ingredients, taste notes, or preparation style" />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
              <div className="field">
                <label htmlFor="item-price">Dine-In Base Price (₹)</label>
                <input id="item-price" className="input" type="number" min="0" step="0.01" required value={form.price} onChange={(event) => update('price', event.target.value)} placeholder="245.00" />
              </div>
              <div className="field">
                <label htmlFor="item-room-price">Room Service Price (₹, optional)</label>
                <input id="item-room-price" className="input" type="number" min="0" step="0.01" value={form.roomServicePrice} onChange={(event) => update('roomServicePrice', event.target.value)} placeholder="Same as dine-in" />
              </div>
            </div>

            {/* Portion Sizes / Variants Section */}
            <div style={{ padding: 14, background: 'var(--paper-elevated)', borderRadius: 12, border: '1px solid var(--line)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <strong style={{ fontSize: 14 }}>Portion Sizes / Variants</strong>
                  <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>e.g. Half / Full, Regular / Large (Overrides base price)</p>
                </div>
                <button type="button" className="btn secondary small" onClick={addVariantRow}>+ Add Size</button>
              </div>
              {form.variants.map((v, idx) => (
                <div key={idx} style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    placeholder="Size name (e.g. Half)"
                    value={v.name}
                    onChange={(e) => updateVariantRow(idx, 'name', e.target.value)}
                    style={{ flex: '2 1 120px' }}
                  />
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    placeholder="Price (₹)"
                    value={v.price}
                    onChange={(e) => updateVariantRow(idx, 'price', e.target.value)}
                    style={{ flex: '1 1 80px' }}
                  />
                  <button type="button" className="btn ghost small" onClick={() => removeVariantRow(idx)} style={{ color: 'var(--red)' }}>
                    ✕
                  </button>
                </div>
              ))}
            </div>

            {/* Optional Extras / Add-ons Section */}
            <div style={{ padding: 14, background: 'var(--paper-elevated)', borderRadius: 12, border: '1px solid var(--line)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <strong style={{ fontSize: 14 }}>Custom Extras / Add-ons</strong>
                  <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>e.g. Extra Cheese (+₹30), Extra Pav (+₹25)</p>
                </div>
                <button type="button" className="btn secondary small" onClick={addAddonRow}>+ Add Extra</button>
              </div>
              {form.addons.map((a, idx) => (
                <div key={idx} style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    placeholder="Extra name (e.g. Extra Cheese)"
                    value={a.name}
                    onChange={(e) => updateAddonRow(idx, 'name', e.target.value)}
                    style={{ flex: '2 1 120px' }}
                  />
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    placeholder="Addon (₹)"
                    value={a.price}
                    onChange={(e) => updateAddonRow(idx, 'price', e.target.value)}
                    style={{ flex: '1 1 80px' }}
                  />
                  <button type="button" className="btn ghost small" onClick={() => removeAddonRow(idx)} style={{ color: 'var(--red)' }}>
                    ✕
                  </button>
                </div>
              ))}
            </div>

            <div className="field">
              <label htmlFor="item-image">Image upload <span className="muted">(Direct upload to Cloudinary)</span></label>
              <input id="item-image" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setImage(event.target.files?.[0] ?? null)} style={{ maxWidth: '100%' }} />
            </div>

            <div className="toolbar" style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <div className="field" style={{ flex: '1 1 140px' }}>
                <label htmlFor="item-prep">Prep time (minutes)</label>
                <input id="item-prep" className="input" type="number" min="1" max="600" value={form.preparationMinutes} onChange={(event) => update('preparationMinutes', event.target.value)} />
              </div>
              <div className="field" style={{ flex: '1 1 140px' }}>
                <label htmlFor="item-order">Menu position <span className="muted">(1 = top)</span></label>
                <input id="item-order" className="input" type="number" min="0" value={form.displayOrder} onChange={(event) => update('displayOrder', event.target.value)} />
              </div>
              <div className="field" style={{ flex: '1 1 140px' }}>
                <label htmlFor="item-daily-stock">Daily stock limit <span className="muted">(blank = ∞)</span></label>
                <input id="item-daily-stock" className="input" type="number" min="0" max="100000" step="1" value={form.dailyStock} onChange={(event) => update('dailyStock', event.target.value)} placeholder="Unlimited" />
              </div>
            </div>

            <label style={{ display: 'flex', gap: 9, alignItems: 'center', fontSize: 13 }}>
              <input type="checkbox" checked={form.available} onChange={(event) => update('available', event.target.checked)} />
              Allow sales while stock limits permit
            </label>

            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', padding: '10px 14px', background: 'var(--paper-elevated)', borderRadius: 10, border: '1px solid var(--line)' }}>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" checked={form.isBestseller} onChange={(event) => update('isBestseller', event.target.checked)} />
                <span style={{ fontWeight: 600 }}>Bestseller / Must-Try</span>
              </label>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" checked={form.isChefSpecial} onChange={(event) => update('isChefSpecial', event.target.checked)} />
                <span style={{ fontWeight: 600 }}>Chef’s Recommendation</span>
              </label>
            </div>

            <details style={{ padding: '10px 14px', background: 'var(--paper-elevated)', borderRadius: 10, border: '1px solid var(--line)' }}>
              <summary style={{ fontSize: 13, fontWeight: 650, cursor: 'pointer', color: 'var(--ink)' }}>
                Serving Quantity &amp; Nutrition Values (Optional)
              </summary>
              <div className="form-grid" style={{ marginTop: 12 }}>
                <div className="field">
                  <label htmlFor="item-serving">
                    Serving / Quantity <span className="muted">(e.g. 100g, 2 pcs, 300 ml — macros auto-scale when unit matches)</span>
                  </label>
                  <input id="item-serving" className="input" maxLength={40} value={form.servingLabel} onChange={(e) => handleServingChange(e.target.value)} placeholder="e.g. 100g or 2 pcs" />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(105px, 1fr))', gap: 10 }}>
                  <div className="field" style={{ minWidth: 0 }}>
                    <label htmlFor="item-kcal">Calories (kcal)</label>
                    <input id="item-kcal" className="input" style={{ width: '100%', minWidth: 0 }} type="number" min="0" max="10000" step="1" value={form.caloriesKcal} onChange={(e) => { setMacrosManuallyEdited(true); update('caloriesKcal', e.target.value); }} placeholder="e.g. 240" />
                  </div>
                  <div className="field" style={{ minWidth: 0 }}>
                    <label htmlFor="item-protein">Protein (g)</label>
                    <input id="item-protein" className="input" style={{ width: '100%', minWidth: 0 }} type="number" min="0" max="1000" step="0.1" value={form.proteinG} onChange={(e) => { setMacrosManuallyEdited(true); update('proteinG', e.target.value); }} placeholder="e.g. 12.5" />
                  </div>
                  <div className="field" style={{ minWidth: 0 }}>
                    <label htmlFor="item-carbs">Carbs (g)</label>
                    <input id="item-carbs" className="input" style={{ width: '100%', minWidth: 0 }} type="number" min="0" max="1000" step="0.1" value={form.carbsG} onChange={(e) => { setMacrosManuallyEdited(true); update('carbsG', e.target.value); }} />
                  </div>
                  <div className="field" style={{ minWidth: 0 }}>
                    <label htmlFor="item-fat">Fat (g)</label>
                    <input id="item-fat" className="input" style={{ width: '100%', minWidth: 0 }} type="number" min="0" max="1000" step="0.1" value={form.fatG} onChange={(e) => { setMacrosManuallyEdited(true); update('fatG', e.target.value); }} />
                  </div>
                  <div className="field" style={{ minWidth: 0 }}>
                    <label htmlFor="item-fiber">Fiber (g)</label>
                    <input id="item-fiber" className="input" style={{ width: '100%', minWidth: 0 }} type="number" min="0" max="1000" step="0.1" value={form.fiberG} onChange={(e) => { setMacrosManuallyEdited(true); update('fiberG', e.target.value); }} />
                  </div>
                </div>
              </div>
            </details>

            <details style={{ padding: '10px 14px', background: 'var(--paper-elevated)', borderRadius: 10, border: '1px solid var(--line)' }}>
              <summary style={{ fontSize: 13, fontWeight: 650, cursor: 'pointer', color: 'var(--ink)' }}>
                Hindi &amp; Marathi Translations (Optional)
              </summary>
              <div className="form-grid" style={{ marginTop: 12 }}>
                <div className="field">
                  <label htmlFor="item-hi-name">Hindi Name (हिन्दी नाम)</label>
                  <input id="item-hi-name" className="input" maxLength={120} value={form.hiName} onChange={(e) => update('hiName', e.target.value)} placeholder="e.g. पनीर टिक्का" />
                </div>
                <div className="field">
                  <label htmlFor="item-hi-desc">Hindi Description</label>
                  <textarea id="item-hi-desc" className="textarea" rows={2} maxLength={500} value={form.hiDescription} onChange={(e) => update('hiDescription', e.target.value)} />
                </div>
                <div className="field">
                  <label htmlFor="item-mr-name">Marathi Name (मराठी नाव)</label>
                  <input id="item-mr-name" className="input" maxLength={120} value={form.mrName} onChange={(e) => update('mrName', e.target.value)} placeholder="e.g. पनीर टिक्का" />
                </div>
                <div className="field">
                  <label htmlFor="item-mr-desc">Marathi Description</label>
                  <textarea id="item-mr-desc" className="textarea" rows={2} maxLength={500} value={form.mrDescription} onChange={(e) => update('mrDescription', e.target.value)} />
                </div>
              </div>
            </details>

            {error && <div className="form-error" role="alert">{error}</div>}

            <button className="btn full" disabled={save.isPending || !activeCategories.length}>
              {save.isPending && <span className="btn-spinner" aria-hidden="true" />}
              {save.isPending ? 'Saving…' : 'Save menu item'}
            </button>
          </form>
        </Modal>
      )}

      {scannerOpen && (
        <BarcodeScannerModal
          onClose={() => setScannerOpen(false)}
          onSelectProduct={(prod) => {
            openEdit();
            setForm((prev) => ({
              ...prev,
              ean: prod.ean,
              name: prod.name,
              dietary: prod.dietary,
              servingLabel: prod.servingLabel || prev.servingLabel
            }));
          }}
        />
      )}
      {masterModalOpen && (
        <MasterCatalogModal
          onClose={() => {
            setMasterModalOpen(false);
            if (searchParams.has('importMaster')) {
              searchParams.delete('importMaster');
              setSearchParams(searchParams, { replace: true });
            }
          }}
          onImported={(summary) => {
            setImportNotice(`Imported ${summary.importedCount} dish${summary.importedCount === 1 ? '' : 'es'} from Master Catalog${summary.createdCategoriesCount > 0 ? ` (${summary.createdCategoriesCount} new categor${summary.createdCategoriesCount === 1 ? 'y' : 'ies'} created)` : ''}.`);
          }}
        />
      )}

      {deleteItem && (
        <Modal title="Delete this menu item?" onClose={() => setDeleteItem(null)}>
          <p className="muted">“{deleteItem.name}” will no longer appear on the menu. Existing orders keep their item and price snapshot.</p>
          {error && <div className="form-error">{error}</div>}
          <div className="toolbar" style={{ justifyContent: 'end' }}>
            <button className="btn secondary" onClick={() => setDeleteItem(null)}>Cancel</button>
            <button className="btn danger" onClick={() => remove.mutate(deleteItem)} disabled={remove.isPending}>
              {remove.isPending ? 'Deleting…' : 'Delete item'}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
