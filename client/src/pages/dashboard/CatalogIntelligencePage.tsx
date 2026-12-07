import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import { BarcodeScannerModal } from '../../components/BarcodeScannerModal';
import type { MenuItem } from '../../types';

interface SearchFoodItem {
  _id: string;
  mesaFoodId?: string;
  recordType?: 'PREPARED_DISH' | 'PACKAGED_PRODUCT';
  ean: string;
  name: string;
  displayName: string;
  displayDescription: string;
  translationMissing?: boolean;
  defaultCategoryName: string;
  dietary: 'VEG' | 'NON_VEG' | 'EGG';
  servingLabel?: string;
  suggestedPricePaise: number;
  verificationStatus?: string;
  revision?: number;
  linkedMenuItemId?: string | null;
}

interface SearchResponse {
  items: SearchFoodItem[];
  pagination: { page: number; limit: number; totalCount: number; totalPages: number };
}

interface FoodDetailResponse {
  food: SearchFoodItem & { aliases?: string[]; provenance?: { sourceName?: string; license?: string } };
  revisions: { _id: string; revision: number; action: string; reason: string; createdAt: string }[];
  aliases: { _id: string; alias: string; language: string }[];
  translations: { _id: string; language: string; name: string; verificationStatus: string }[];
  ingredients: { _id: string; ingredientId: string; name: string; category: string }[];
}

interface CsvPreviewResponse {
  dryRun: boolean;
  summary: {
    totalValidRows: number;
    errorCount: number;
    createdCount: number;
    updatedCount: number;
    skippedDuplicates: number;
    formulaNeutralizedCount: number;
  };
  errors: { rowNumber: number; message: string }[];
  previewRows: { rowNumber: number; name: string; action: 'create' | 'update' | 'skip'; matchedMasterId: string | null }[];
}

export default function CatalogIntelligencePage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'explorer' | 'csv'>('explorer');
  const [q, setQ] = useState('');
  const [recordType, setRecordType] = useState('');
  const [dietary, setDietary] = useState('');
  const [lang, setLang] = useState<'en' | 'hi' | 'mr'>('en');
  const [page, setPage] = useState(1);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [selectedFoodId, setSelectedFoodId] = useState<string | null>(null);
  const [linkMenuId, setLinkMenuId] = useState('');
  const [correctionNote, setCorrectionNote] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [importingId, setImportingId] = useState<string | null>(null);

  // CSV state
  const [csvText, setCsvText] = useState('');
  const [overwritePrices, setOverwritePrices] = useState(false);
  const [csvResult, setCsvResult] = useState<CsvPreviewResponse | null>(null);
  const [csvError, setCsvError] = useState('');
  const [csvBusy, setCsvBusy] = useState(false);

  const searchQuery = useQuery({
    queryKey: ['catalog-intel-search', q, recordType, dietary, lang, page],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: '18', lang });
      if (q.trim()) params.set('q', q.trim());
      if (recordType) params.set('recordType', recordType);
      if (dietary) params.set('dietary', dietary);
      return api.get<SearchResponse>(`/catalog-intel/search?${params.toString()}`);
    }
  });

  const menuQuery = useQuery({
    queryKey: ['restaurant-menu'],
    queryFn: () => api.get<{ items: MenuItem[] }>('/menu')
  });

  const detailQuery = useQuery({
    queryKey: ['catalog-intel-detail', selectedFoodId],
    enabled: Boolean(selectedFoodId),
    queryFn: () => api.get<FoodDetailResponse>(`/catalog-intel/foods/${encodeURIComponent(selectedFoodId!)}`)
  });

  const linkToMenu = async (masterFoodId: string) => {
    if (!linkMenuId) return;
    setActionMsg('');
    try {
      await api.post(`/catalog-intel/menu/${encodeURIComponent(linkMenuId)}/link`, { masterFoodId });
      setActionMsg('Linked menu item to canonical master record.');
      await queryClient.invalidateQueries({ queryKey: ['catalog-intel-search'] });
      await queryClient.invalidateQueries({ queryKey: ['restaurant-menu'] });
    } catch (err) {
      setActionMsg(err instanceof ApiError ? err.message : 'Failed to link menu item.');
    }
  };

  const unlinkMenu = async (menuItemId: string) => {
    setActionMsg('');
    try {
      await api.delete(`/catalog-intel/menu/${encodeURIComponent(menuItemId)}/link`);
      setActionMsg('Unlinked menu item from master record.');
      await queryClient.invalidateQueries({ queryKey: ['catalog-intel-search'] });
      await queryClient.invalidateQueries({ queryKey: ['restaurant-menu'] });
    } catch (err) {
      setActionMsg(err instanceof ApiError ? err.message : 'Failed to unlink.');
    }
  };

  const addToMenu = async (masterItemId: string) => {
    setActionMsg('');
    setImportingId(masterItemId);
    try {
      await api.post('/master-menu/import', { items: [{ masterItemId }] });
      await queryClient.invalidateQueries({ queryKey: ['catalog-intel-search'] });
      await queryClient.invalidateQueries({ queryKey: ['restaurant-menu'] });
    } catch (err) {
      setActionMsg(err instanceof ApiError ? err.message : 'Failed to add item to menu.');
    } finally {
      setImportingId(null);
    }
  };

  const submitCorrection = async (targetId: string) => {
    if (!correctionNote.trim()) return;
    setActionMsg('');
    try {
      await api.post('/catalog-intel/submissions', {
        submissionType: 'CORRECTION',
        targetId,
        payload: { note: correctionNote.trim() }
      });
      setCorrectionNote('');
      setActionMsg('Correction submitted to platform review queue.');
    } catch (err) {
      setActionMsg(err instanceof ApiError ? err.message : 'Failed to submit correction.');
    }
  };

  const runCsvImport = async (dryRun: boolean) => {
    setCsvBusy(true);
    setCsvError('');
    try {
      const res = await api.post<CsvPreviewResponse>('/catalog-intel/import.csv', {
        csvText,
        dryRun,
        overwriteExistingPrices: overwritePrices
      });
      setCsvResult(res);
      if (!dryRun) {
        await queryClient.invalidateQueries({ queryKey: ['restaurant-menu'] });
      }
    } catch (err) {
      setCsvError(err instanceof ApiError ? err.message : 'CSV import failed.');
    } finally {
      setCsvBusy(false);
    }
  };

  return (
    <section>
      <div className="page-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <span className="eyebrow">Catalog Intelligence</span>
          <h1 style={{ margin: '4px 0 6px' }}>Master Food &amp; GTIN Catalog</h1>
          <p className="muted" style={{ margin: 0 }}>
            Search canonical dishes, verify GTIN barcodes, link menu overrides, and run bulk CSV imports.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn secondary" onClick={() => setScannerOpen(true)}>
            Barcode Scanner
          </button>
          <button
            type="button"
            className={`btn ${tab === 'explorer' ? '' : 'ghost'}`}
            onClick={() => setTab('explorer')}
          >
            Explorer
          </button>
          <button
            type="button"
            className={`btn ${tab === 'csv' ? '' : 'ghost'}`}
            onClick={() => setTab('csv')}
          >
            Bulk CSV Import/Export
          </button>
        </div>
      </div>

      {tab === 'explorer' ? (
        <div>
          <div className="card" style={{ padding: 14, marginBottom: 16, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              className="input"
              placeholder="Search name, alias, MFD-ID, or barcode…"
              value={q}
              onChange={(e) => { setQ(e.target.value); setPage(1); }}
              style={{ flex: '1 1 220px' }}
            />
            <select className="select" value={recordType} onChange={(e) => { setRecordType(e.target.value); setPage(1); }}>
              <option value="">All types</option>
              <option value="PREPARED_DISH">Prepared Dishes</option>
              <option value="PACKAGED_PRODUCT">Packaged Products</option>
            </select>
            <select className="select" value={dietary} onChange={(e) => { setDietary(e.target.value); setPage(1); }}>
              <option value="">All dietary</option>
              <option value="VEG">Veg</option>
              <option value="NON_VEG">Non-Veg</option>
              <option value="EGG">Egg</option>
            </select>
            <select className="select" value={lang} onChange={(e) => setLang(e.target.value as 'en' | 'hi' | 'mr')}>
              <option value="en">English (en)</option>
              <option value="hi">Hindi (hi)</option>
              <option value="mr">Marathi (mr)</option>
            </select>
          </div>

          {searchQuery.isLoading ? (
            <p className="muted">Searching catalog…</p>
          ) : searchQuery.error ? (
            <div className="form-error">Could not load master catalog.</div>
          ) : !searchQuery.data?.items.length ? (
            <div className="card" style={{ padding: 24, textAlign: 'center' }}>
              <strong>No matching canonical foods found</strong>
              <p className="muted" style={{ margin: '6px 0 0' }}>Try clearing filters or scanning a packaged GTIN barcode.</p>
            </div>
          ) : (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 12 }}>
                {searchQuery.data.items.map((item) => (
                  <div key={item._id} className="card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="pill gray" style={{ fontFamily: 'monospace', fontSize: 11 }}>
                        {item.mesaFoodId || (item.recordType === 'PACKAGED_PRODUCT' ? `EAN ${item.ean}` : `ID #${item.ean}`)}
                      </span>
                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                        {item.linkedMenuItemId && (
                          <span className="pill green" style={{ fontSize: 10 }}>In Menu</span>
                        )}
                        <span className={`pill ${item.verificationStatus === 'VERIFIED' ? 'green' : 'amber'}`} style={{ fontSize: 10 }}>
                          {item.verificationStatus || 'VERIFIED'}
                        </span>
                      </div>
                    </div>
                    <div>
                      <strong style={{ fontSize: 15 }}>{item.displayName}</strong>
                      {item.translationMissing && (
                        <span className="muted" style={{ fontSize: 11, marginLeft: 6 }}>(fallback)</span>
                      )}
                      <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                        {item.defaultCategoryName} · {item.dietary} · ₹{Math.round((item.suggestedPricePaise || 0) / 100)}
                      </div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: 6 }}>
                      <span className="muted" style={{ fontSize: 11 }}>
                        {item.recordType === 'PACKAGED_PRODUCT' ? 'Packaged' : 'Dish'} · Rev #{item.revision ?? 1}
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {item.linkedMenuItemId ? (
                          <button
                            type="button"
                            className="btn ghost small"
                            title="Disconnect this master record from your restaurant menu item without deleting your item"
                            onClick={() => void unlinkMenu(item.linkedMenuItemId!)}
                          >
                            Unlink
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn small"
                            disabled={importingId === item._id}
                            onClick={() => void addToMenu(item._id)}
                          >
                            {importingId === item._id ? 'Adding…' : '+ Add'}
                          </button>
                        )}
                        <button type="button" className="btn secondary small" onClick={() => { setSelectedFoodId(item._id); setActionMsg(''); }}>
                          Inspect
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  Page {searchQuery.data.pagination.page} of {searchQuery.data.pagination.totalPages} ({searchQuery.data.pagination.totalCount} records)
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn secondary small" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</button>
                  <button type="button" className="btn secondary small" disabled={page >= searchQuery.data.pagination.totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
                </div>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="card" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
            <div>
              <h3 style={{ margin: 0 }}>Bulk CSV Import &amp; Export</h3>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
                Formula-injection protected. Existing prices stay untouched unless you opt in.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <a className="btn secondary small" href="/api/catalog-intel/import-template.csv" download>Download Template</a>
              <a className="btn secondary small" href="/api/catalog-intel/export.csv" download>Export Current Menu CSV</a>
            </div>
          </div>

          <textarea
            className="input"
            rows={7}
            placeholder="Paste CSV rows here or upload a .csv file below..."
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            style={{ width: '100%', fontFamily: 'monospace', fontSize: 12 }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={overwritePrices} onChange={(e) => setOverwritePrices(e.target.checked)} />
              Overwrite prices on matching existing dishes
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn secondary" disabled={csvBusy || !csvText.trim()} onClick={() => void runCsvImport(true)}>
                Dry-Run Preview
              </button>
              <button type="button" className="btn" disabled={csvBusy || !csvText.trim()} onClick={() => void runCsvImport(false)}>
                Commit Import
              </button>
            </div>
          </div>

          {csvError && <div className="form-error" style={{ marginTop: 10 }}>{csvError}</div>}
          {csvResult && (
            <div style={{ marginTop: 14, padding: 12, borderRadius: 10, border: '1px solid var(--line)', background: 'var(--paper-elevated)' }}>
              <strong>{csvResult.dryRun ? 'Dry-Run Summary' : 'Import Complete'}</strong>
              <p className="muted" style={{ margin: '4px 0 8px', fontSize: 13 }}>
                Created: {csvResult.summary.createdCount} · Updated: {csvResult.summary.updatedCount} · Skipped duplicates: {csvResult.summary.skippedDuplicates} · Errors: {csvResult.summary.errorCount}
              </p>
              {csvResult.errors.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: 'var(--red, #b91c1c)' }}>
                  {csvResult.errors.map((e, i) => (
                    <li key={i}>Row {e.rowNumber}: {e.message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {selectedFoodId && detailQuery.data && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Master Food Detail">
          <div className="modal" style={{ maxWidth: 620, width: '94vw', maxHeight: '88vh', overflowY: 'auto' }}>
            <div className="modal-head">
              <div>
                <span className="pill gray" style={{ fontFamily: 'monospace', fontSize: 11 }}>
                  {detailQuery.data.food.mesaFoodId || detailQuery.data.food.ean}
                </span>
                <h3 style={{ margin: '4px 0 0' }}>{detailQuery.data.food.name}</h3>
              </div>
              <button type="button" className="btn ghost small" onClick={() => setSelectedFoodId(null)}>Close</button>
            </div>

            <p className="muted" style={{ fontSize: 13, marginTop: 8 }}>
              {detailQuery.data.food.defaultCategoryName} · {detailQuery.data.food.dietary} · Rev #{detailQuery.data.food.revision ?? 1} · Status: {detailQuery.data.food.verificationStatus || 'VERIFIED'}
            </p>
            {detailQuery.data.food.provenance?.sourceName && (
              <p className="muted" style={{ fontSize: 12 }}>
                Provenance: {detailQuery.data.food.provenance.sourceName} {detailQuery.data.food.provenance.license ? `(${detailQuery.data.food.provenance.license})` : ''}
              </p>
            )}

            <div style={{ marginTop: 12, padding: 10, borderRadius: 8, border: '1px solid var(--line)' }}>
              <strong style={{ fontSize: 13 }}>Link to Existing Restaurant Menu Item</strong>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <select className="select" value={linkMenuId} onChange={(e) => setLinkMenuId(e.target.value)} style={{ flex: 1 }}>
                  <option value="">Select menu item…</option>
                  {(menuQuery.data?.items || []).map((m) => (
                    <option key={m._id} value={m._id}>{m.name}</option>
                  ))}
                </select>
                <button type="button" className="btn small" disabled={!linkMenuId} onClick={() => void linkToMenu(detailQuery.data.food._id)}>
                  Link
                </button>
              </div>
            </div>

            <div style={{ marginTop: 12, padding: 10, borderRadius: 8, border: '1px solid var(--line)' }}>
              <strong style={{ fontSize: 13 }}>Submit Metadata Correction</strong>
              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <input className="input" placeholder="Describe correction or alias…" value={correctionNote} onChange={(e) => setCorrectionNote(e.target.value)} style={{ flex: 1 }} />
                <button type="button" className="btn secondary small" disabled={!correctionNote.trim()} onClick={() => void submitCorrection(detailQuery.data.food._id)}>
                  Submit
                </button>
              </div>
            </div>

            {actionMsg && <p style={{ marginTop: 8, fontSize: 13, color: 'var(--green)' }}>{actionMsg}</p>}

            {detailQuery.data.revisions.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <strong style={{ fontSize: 13 }}>Revision History</strong>
                <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: 12 }}>
                  {detailQuery.data.revisions.map((r) => (
                    <li key={r._id}>Rev #{r.revision} ({r.action}): {r.reason || 'Updated'}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {scannerOpen && <BarcodeScannerModal onClose={() => setScannerOpen(false)} />}
    </section>
  );
}
