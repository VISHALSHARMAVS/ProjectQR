import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { money } from '../../lib/format';
import { EmptyState, ErrorPanel, Loading, Modal } from '../../components/ui';
import type { Category } from '../../types';

interface DuplicateSuggestion {
  sourceId: string;
  sourceName: string;
  sourceDishCount: number;
  targetId: string;
  targetName: string;
  targetDishCount: number;
}
interface CategoryPayload {
  categories: Category[];
  insights?: { byCategoryId: Record<string, { dishCount: number; orderCount: number; revenuePaise: number }> };
  duplicateSuggestions?: DuplicateSuggestion[];
}
interface MenuPayload { items: Array<{ _id: string; categoryId: string }> }
interface CategoryForm {
  name: string;
  description: string;
  displayOrder: string;
  active: boolean;
  hiName: string;
  hiDescription: string;
  mrName: string;
  mrDescription: string;
}
const blank: CategoryForm = {
  name: '',
  description: '',
  displayOrder: '0',
  active: true,
  hiName: '',
  hiDescription: '',
  mrName: '',
  mrDescription: ''
};

export default function CategoriesPage() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['staff-categories'], queryFn: () => api.get<CategoryPayload>('/categories') });
  const menuQuery = useQuery({ queryKey: ['staff-menu'], queryFn: () => api.get<MenuPayload>('/menu') });
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [form, setForm] = useState<CategoryForm>(blank);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [deleting, setDeleting] = useState<Category | null>(null);

  const countByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of menuQuery.data?.items ?? []) {
      map.set(item.categoryId, (map.get(item.categoryId) || 0) + 1);
    }
    return map;
  }, [menuQuery.data?.items]);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name.trim(),
        description: form.description.trim(),
        displayOrder: Number(form.displayOrder || 0),
        active: form.active,
        translations: {
          hi: { name: form.hiName.trim(), description: form.hiDescription.trim() },
          mr: { name: form.mrName.trim(), description: form.mrDescription.trim() }
        }
      };
      return editing ? api.patch(`/categories/${editing._id}`, body) : api.post('/categories', body);
    },
    onSuccess: async () => { setError(''); setModalOpen(false); setEditing(null); setForm(blank); await client.invalidateQueries({ queryKey: ['staff-categories'] }); },
    onError: (cause: Error) => setError(cause instanceof ApiError ? cause.message : 'The category could not be saved.')
  });
  const remove = useMutation({
    mutationFn: (category: Category) => api.delete(`/categories/${category._id}`),
    onSuccess: async () => { setDeleting(null); setError(''); await client.invalidateQueries({ queryKey: ['staff-categories'] }); },
    onError: (cause: Error) => setError(cause instanceof ApiError ? cause.message : 'The category could not be deleted.')
  });
  const autoOptimize = useMutation({
    mutationFn: () => api.post<{ optimizedCount: number }>('/categories/auto-optimize'),
    onSuccess: async (res) => {
      setError('');
      setNotice(`Optimized display order across ${res.optimizedCount} categories by guest order demand.`);
      await client.invalidateQueries({ queryKey: ['staff-categories'] });
    },
    onError: (cause: Error) => setError(cause instanceof ApiError ? cause.message : 'Could not auto-optimize categories.')
  });
  const cleanupEmpty = useMutation({
    mutationFn: () => api.post<{ deletedCount: number }>('/categories/cleanup-empty'),
    onSuccess: async (res) => {
      setError('');
      setNotice(res.deletedCount > 0 ? `Removed ${res.deletedCount} empty categories.` : 'No empty categories found.');
      await client.invalidateQueries({ queryKey: ['staff-categories'] });
    },
    onError: (cause: Error) => setError(cause instanceof ApiError ? cause.message : 'Could not clean empty categories.')
  });
  const mergeCategories = useMutation({
    mutationFn: (s: DuplicateSuggestion) => api.post<{ movedItemsCount: number }>(`/categories/${s.sourceId}/merge`, { targetId: s.targetId }),
    onSuccess: async (res, s) => {
      setError('');
      setNotice(`Merged "${s.sourceName}" into "${s.targetName}" (${res.movedItemsCount} dishes moved).`);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['staff-categories'] }),
        client.invalidateQueries({ queryKey: ['staff-menu'] })
      ]);
    },
    onError: (cause: Error) => setError(cause instanceof ApiError ? cause.message : 'Could not merge categories.')
  });
  const open = (category?: Category): void => {
    setError(''); setEditing(category ?? null); setModalOpen(true);
    setForm(category ? {
      name: category.name,
      description: category.description,
      displayOrder: String(category.displayOrder),
      active: category.active,
      hiName: category.translations?.hi?.name ?? '',
      hiDescription: category.translations?.hi?.description ?? '',
      mrName: category.translations?.mr?.name ?? '',
      mrDescription: category.translations?.mr?.description ?? ''
    } : { ...blank });
  };
  if (query.isLoading) return <Loading />;
  if (query.error || !query.data) return <ErrorPanel message="Categories could not be loaded." retry={() => void query.refetch()} />;
  const categories = query.data.categories;
  const insightsById = query.data.insights?.byCategoryId ?? {};
  const duplicates = query.data.duplicateSuggestions ?? [];
  const emptyCount = categories.filter((c) => (countByCategory.get(c._id) ?? insightsById[c._id]?.dishCount ?? 0) === 0).length;

  return <>
    <div className="heading-row">
      <div>
        <span className="eyebrow">Organize your menu</span>
        <h1>Categories</h1>
        <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
          Auto-ranked by guest order demand. Merge duplicates or clean empty sections in one click.
        </p>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {categories.length > 1 && (
          <button
            className="btn secondary"
            type="button"
            disabled={autoOptimize.isPending}
            onClick={() => autoOptimize.mutate()}
            title="Sort most-ordered categories first and push empty categories to the bottom"
          >
            {autoOptimize.isPending ? 'Optimizing…' : '✨ Auto-Optimize Order'}
          </button>
        )}
        {emptyCount > 0 && (
          <button
            className="btn secondary"
            type="button"
            disabled={cleanupEmpty.isPending}
            onClick={() => cleanupEmpty.mutate()}
          >
            {cleanupEmpty.isPending ? 'Cleaning…' : `🧹 Clean Empty (${emptyCount})`}
          </button>
        )}
        <Link className="btn secondary" to="/dashboard/menu">
          🍽️ Menu Items
        </Link>
        <button className="btn" onClick={() => open()}>
          ➕ Add category
        </button>
      </div>
    </div>
    {notice && (
      <div className="notice success" style={{ marginBottom: 14 }}>
        ✓ {notice}
      </div>
    )}
    {error && !modalOpen && !deleting && (
      <div className="form-error" style={{ marginBottom: 14 }}>
        {error}
      </div>
    )}
    {duplicates.length > 0 && (
      <section className="surface" style={{ padding: 14, marginBottom: 16, borderLeft: '4px solid #f59e0b' }}>
        <strong style={{ fontSize: 14, display: 'block', marginBottom: 8 }}>
          💡 Duplicate Categories Detected ({duplicates.length})
        </strong>
        <div style={{ display: 'grid', gap: 8 }}>
          {duplicates.map((dup) => (
            <div key={`${dup.sourceId}-${dup.targetId}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, fontSize: 13 }}>
              <span>
                <strong>{dup.sourceName}</strong> ({dup.sourceDishCount} {dup.sourceDishCount === 1 ? 'dish' : 'dishes'}) looks similar to <strong>{dup.targetName}</strong> ({dup.targetDishCount} {dup.targetDishCount === 1 ? 'dish' : 'dishes'})
              </span>
              <button
                type="button"
                className="btn secondary small"
                disabled={mergeCategories.isPending}
                onClick={() => mergeCategories.mutate(dup)}
              >
                Merge into {dup.targetName}
              </button>
            </div>
          ))}
        </div>
      </section>
    )}
    <section className="surface table-wrap">
      {categories.length === 0 ? (
        <EmptyState
          title="No categories yet"
          description="Start with a few sections such as Small plates, Mains and Drinks."
          action={<button className="btn small" onClick={() => open()}>Create a category</button>}
        />
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>Category</th>
              <th>Dishes</th>
              <th>Demand</th>
              <th>Description</th>
              <th style={{ textAlign: 'center' }}>Display Order</th>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {categories.map((category) => {
              const dishCount = countByCategory.get(category._id) ?? insightsById[category._id]?.dishCount ?? 0;
              const stats = insightsById[category._id];
              return (
                <tr key={category._id}>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 16 }}>📂</span>
                      <strong style={{ fontSize: 14 }}>{category.name}</strong>
                    </div>
                  </td>
                  <td>
                    <span className="pill gray" style={{ fontSize: 11, fontWeight: 700 }}>
                      {dishCount} {dishCount === 1 ? 'dish' : 'dishes'}
                    </span>
                  </td>
                  <td style={{ fontSize: 12 }}>
                    {stats && stats.orderCount > 0 ? (
                      <span>
                        <strong>{stats.orderCount}</strong> ordered · <span className="muted">{money(stats.revenuePaise)}</span>
                      </span>
                    ) : (
                      <span className="muted">No orders yet</span>
                    )}
                  </td>
                  <td style={{ maxWidth: 280, color: category.description ? 'inherit' : 'var(--muted)', fontSize: 12 }}>
                    {category.description || '—'}
                  </td>
                  <td style={{ textAlign: 'center' }}>
                    <span style={{ fontWeight: 650, fontSize: 12, color: 'var(--muted)' }}>#{category.displayOrder}</span>
                  </td>
                  <td>
                    <span className={`pill ${category.active ? '' : 'gray'}`}>
                      {category.active ? '● Active' : '○ Hidden'}
                    </span>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <div className="toolbar" style={{ justifyContent: 'flex-end', gap: 6 }}>
                      <button className="btn secondary small" onClick={() => open(category)}>
                        ✏️ Edit
                      </button>
                      <button
                        className="btn ghost small"
                        style={{ color: '#b91c1c' }}
                        onClick={() => setDeleting(category)}
                      >
                        🗑️ Delete
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
    {modalOpen && <Modal title={editing ? 'Edit category' : 'Add category'} onClose={() => { if (!save.isPending) { setModalOpen(false); setError(''); } }}><form className="form-grid" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}><div className="field"><label htmlFor="category-name">Name</label><input className="input" id="category-name" required maxLength={80} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></div><div className="field"><label htmlFor="category-description">Description</label><textarea className="textarea" id="category-description" maxLength={300} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></div><div className="field"><label htmlFor="category-order">Display order</label><input className="input" id="category-order" type="number" min="0" value={form.displayOrder} onChange={(event) => setForm({ ...form, displayOrder: event.target.value })} /></div><details style={{ padding: '10px 14px', background: 'var(--paper-elevated)', borderRadius: 10, border: '1px solid var(--line)' }}><summary style={{ fontSize: 13, fontWeight: 650, cursor: 'pointer', color: 'var(--ink)' }}>Hindi &amp; Marathi Translations (Optional)</summary><div className="form-grid" style={{ marginTop: 12 }}><div className="field"><label htmlFor="cat-hi-name">Hindi Name</label><input id="cat-hi-name" className="input" maxLength={80} value={form.hiName} onChange={(e) => setForm({ ...form, hiName: e.target.value })} placeholder="e.g. स्टार्टर्स" /></div><div className="field"><label htmlFor="cat-mr-name">Marathi Name</label><input id="cat-mr-name" className="input" maxLength={80} value={form.mrName} onChange={(e) => setForm({ ...form, mrName: e.target.value })} placeholder="e.g. स्टार्टर्स" /></div></div></details><label style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 13 }}><input type="checkbox" checked={form.active} onChange={(event) => setForm({ ...form, active: event.target.checked })} /> Show category to customers</label>{error && <div className="form-error">{error}</div>}<button className="btn full" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save category'}</button></form></Modal>}
    {deleting && <Modal title="Delete category?" onClose={() => { setDeleting(null); setError(''); }}><p className="muted">Delete “{deleting.name}”? Categories with menu items must be emptied first.</p>{error && <div className="form-error" style={{ marginBottom: 12 }}>{error}</div>}<div className="toolbar" style={{ justifyContent: 'end' }}><button className="btn secondary" onClick={() => { setDeleting(null); setError(''); }}>Cancel</button><button className="btn danger" onClick={() => remove.mutate(deleting)} disabled={remove.isPending}>{remove.isPending ? 'Deleting…' : 'Delete category'}</button></div></Modal>}
  </>;
}
