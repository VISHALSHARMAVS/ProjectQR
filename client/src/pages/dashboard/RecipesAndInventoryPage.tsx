import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import SmartInventory from '../../components/SmartInventory';
import { money } from '../../lib/format';
import type { MenuItem } from '../../types';

interface RestaurantIngredientItem {
  _id: string;
  name: string;
  baseUnit: 'g' | 'ml' | 'pcs';
  currentStockQty: number;
  lowStockThresholdQty: number;
  costPerBaseUnitPaise: number;
  isLowStock?: boolean;
  nutritionPer100?: { caloriesKcal?: number | null; proteinG?: number | null; carbsG?: number | null; fatG?: number | null };
}

interface CostingDish {
  menuItemId: string;
  name: string;
  sellingPricePaise: number;
  computedCostPaise: number | null;
  grossMarginPaise: number | null;
  foodCostPercent: number | null;
  hasRecipe: boolean;
}

interface LedgerEntry {
  _id: string;
  ingredientName: string;
  baseUnit: string;
  type: string;
  deltaBaseQty: number;
  balanceAfterQty: number;
  note: string;
  createdAt: string;
}

export default function RecipesAndInventoryPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'ingredients' | 'recipes' | 'ledger'>('ingredients');
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  // Add ingredient state
  const [ingName, setIngName] = useState('');
  const [ingUnit, setIngUnit] = useState<'g' | 'ml' | 'pcs'>('g');
  const [ingStock, setIngStock] = useState('0');
  const [ingThreshold, setIngThreshold] = useState('200');
  const [ingCostPaise, setIngCostPaise] = useState('0');
  const [ingCal, setIngCal] = useState('');

  // Stock adjustment modal/inline
  const [stockIngId, setStockIngId] = useState('');
  const [stockType, setStockType] = useState<'PURCHASE' | 'WASTAGE' | 'ADJUSTMENT'>('PURCHASE');
  const [stockQty, setStockQty] = useState('');
  const [stockNote, setStockNote] = useState('');
  const [stockUnit, setStockUnit] = useState<'g'|'kg'|'ml'|'l'|'pcs'>('g');
  const [stockCost, setStockCost] = useState('');
  const [stockSaving, setStockSaving] = useState(false);
  const [stockSearch, setStockSearch] = useState('');
  const [stockFilter, setStockFilter] = useState('ALL');

  // Recipe builder state
  const [selectedMenuId, setSelectedMenuId] = useState('');
  const [yieldServings, setYieldServings] = useState('1');
  const [instructions, setInstructions] = useState('');
  const [syncNutrition, setSyncNutrition] = useState(true);
  const [lines, setLines] = useState<{ restaurantIngredientId: string; quantity: string; unit: 'g' | 'kg' | 'ml' | 'l' | 'pcs'; wastagePercent: string }[]>([]);
  const [hasStarterRecipe, setHasStarterRecipe] = useState(false);

  const ingredientsQuery = useQuery({
    queryKey: ['recipes-ingredients'],
    queryFn: () => api.get<{ ingredients: RestaurantIngredientItem[] }>('/recipes/ingredients')
  });

  const costingQuery = useQuery({
    queryKey: ['recipes-costing'],
    queryFn: () => api.get<{ dishes: CostingDish[]; lowStockIngredients: RestaurantIngredientItem[] }>('/recipes/costing-summary')
  });

  const menuQuery = useQuery({
    queryKey: ['restaurant-menu'],
    queryFn: () => api.get<{ items: MenuItem[] }>('/menu')
  });

  const ledgerQuery = useQuery({
    queryKey: ['recipes-ledger'],
    enabled: tab === 'ledger',
    queryFn: () => api.get<{ entries: LedgerEntry[] }>('/recipes/ledger')
  });

  const createIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    setErrMsg('');
    try {
      await api.post('/recipes/ingredients', {
        name: ingName.trim(),
        baseUnit: ingUnit,
        currentStockQty: Number(ingStock) || 0,
        lowStockThresholdQty: Number(ingThreshold) || 0,
        costPerBaseUnitPaise: Number(ingCostPaise) || 0,
        ...(ingCal.trim() ? { nutritionPer100: { caloriesKcal: Number(ingCal) } } : {})
      });
      setIngName('');
      setMsg('Ingredient added to inventory.');
      await queryClient.invalidateQueries({ queryKey: ['recipes-ingredients'] });
      await queryClient.invalidateQueries({ queryKey: ['recipes-costing'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-intelligence'] });
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Could not add ingredient.');
    }
  };

  const submitStockMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockIngId || !Number(stockQty) || stockSaving) return;
    setStockSaving(true);
    setMsg('');
    setErrMsg('');
    try {
      await api.post(`/recipes/ingredients/${encodeURIComponent(stockIngId)}/stock`, {
        type: stockType,
        quantity: Number(stockQty),
        unit: stockUnit,
        ...(stockType === 'PURCHASE' && stockCost.trim() ? {unitCostPaise:Number(stockCost)} : {}),
        note: stockNote.trim()
      });
      setStockQty('');
      setStockNote('');
      setStockCost('');
      setStockIngId('');
      setMsg('Stock ledger updated.');
      await queryClient.invalidateQueries({ queryKey: ['recipes-ingredients'] });
      await queryClient.invalidateQueries({ queryKey: ['recipes-costing'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-intelligence'] });
      await queryClient.invalidateQueries({ queryKey: ['recipes-ledger'] });
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Stock update failed.');
    } finally { setStockSaving(false); }
  };

  const loadMenuRecipe = async (menuId: string) => {
    setSelectedMenuId(menuId);
    setHasStarterRecipe(false);
    if (!menuId) {
      setLines([]);
      setInstructions('');
      setYieldServings('1');
      return;
    }
    try {
      const res = await api.get<{
        recipe: {
          yieldServings: number;
          instructions: string;
          ingredients: { restaurantIngredientId: string; quantity: number; unit: 'g' | 'kg' | 'ml' | 'l' | 'pcs'; wastagePercent: number }[];
        } | null;
        masterStarterRecipe: { ingredients: unknown[] } | null;
      }>(`/recipes/menu/${encodeURIComponent(menuId)}`);
      setHasStarterRecipe(Boolean(res.masterStarterRecipe));
      if (res.recipe) {
        setYieldServings(String(res.recipe.yieldServings || 1));
        setInstructions(res.recipe.instructions || '');
        setLines(res.recipe.ingredients.map((l) => ({
          restaurantIngredientId: String(l.restaurantIngredientId),
          quantity: String(l.quantity),
          unit: l.unit,
          wastagePercent: String(l.wastagePercent ?? 0)
        })));
      } else {
        setYieldServings('1');
        setInstructions('');
        setLines([]);
      }
    } catch {
      setLines([]);
    }
  };

  const adoptStarterRecipe = async () => {
    if (!selectedMenuId) return;
    setMsg('');
    setErrMsg('');
    try {
      const res = await api.post<{
        createdIngredientsCount: number;
        costing: { computedCostPaise: number; foodCostPercent: number };
      }>(`/recipes/menu/${encodeURIComponent(selectedMenuId)}/adopt-starter`, {});
      setMsg(`Loaded Master starter recipe (${res.createdIngredientsCount} new ingredient(s) added). Adjust local prices/quantities anytime. Estimated cost: ${money(res.costing.computedCostPaise)} (${res.costing.foodCostPercent}%).`);
      await queryClient.invalidateQueries({ queryKey: ['recipes-ingredients'] });
      await queryClient.invalidateQueries({ queryKey: ['recipes-costing'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-intelligence'] });
      await loadMenuRecipe(selectedMenuId);
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Could not load starter recipe.');
    }
  };

  const saveRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMenuId || !lines.length) return;
    setMsg('');
    setErrMsg('');
    try {
      const res = await api.patch<{ costing: { computedCostPaise: number; foodCostPercent: number; grossMarginPaise: number } }>(
        `/recipes/menu/${encodeURIComponent(selectedMenuId)}`,
        {
          yieldServings: Number(yieldServings) || 1,
          instructions,
          syncNutritionToMenu: syncNutrition,
          ingredients: lines.map((l) => ({
            restaurantIngredientId: l.restaurantIngredientId,
            quantity: Number(l.quantity) || 1,
            unit: l.unit,
            wastagePercent: Number(l.wastagePercent) || 0
          }))
        }
      );
      setMsg(`Recipe saved! Cost: ${money(res.costing.computedCostPaise)} (${res.costing.foodCostPercent}% food cost)`);
      await queryClient.invalidateQueries({ queryKey: ['recipes-costing'] });
      void queryClient.invalidateQueries({ queryKey: ['inventory-intelligence'] });
      await queryClient.invalidateQueries({ queryKey: ['restaurant-menu'] });
    } catch (err) {
      setErrMsg(err instanceof ApiError ? err.message : 'Could not save recipe.');
    }
  };

  const selectedStockIngredient = ingredientsQuery.data?.ingredients.find(i=>i._id===stockIngId);
  const filteredIngredients = (ingredientsQuery.data?.ingredients ?? []).filter(i=>i.name.toLowerCase().includes(stockSearch.toLowerCase()) && (stockFilter==='ALL'||(stockFilter==='SHORTAGE'&&i.currentStockQty<0)||(stockFilter==='OUT'&&i.currentStockQty===0)||(stockFilter==='LOW'&&i.currentStockQty>0&&i.isLowStock)||(stockFilter==='HEALTHY'&&i.currentStockQty>0&&!i.isLowStock)));
  return (
    <section>
      <div className="page-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <span className="eyebrow">Inventory &amp; Costing</span>
          <h1 style={{ margin: '4px 0 6px' }}>Smart Inventory &amp; Food Cost</h1>
          <p className="muted" style={{ margin: 0 }}>
            Track raw ingredients, compute dish margins &amp; nutrition from recipes, and auto-deduct stock on orders.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className={`btn ${tab === 'ingredients' ? '' : 'ghost'}`} onClick={() => setTab('ingredients')}>Ingredients &amp; Stock</button>
          <button type="button" className={`btn ${tab === 'recipes' ? '' : 'ghost'}`} onClick={() => setTab('recipes')}>Recipes &amp; Costing</button>
          <button type="button" className={`btn ${tab === 'ledger' ? '' : 'ghost'}`} onClick={() => setTab('ledger')}>Stock Ledger</button>
        </div>
      </div>

      {msg && <div className="notice" style={{ marginBottom: 12 }}>{msg}</div>}
      {errMsg && <div className="form-error" style={{ marginBottom: 12 }}>{errMsg}</div>}

      {(costingQuery.data?.lowStockIngredients?.length ?? 0) > 0 && (
        <div className="notice" style={{ marginBottom: 14, borderColor: '#f59e0b' }}>
          <strong>Ingredients needing attention:</strong>{' '}
          {costingQuery.data!.lowStockIngredients.map((i) => `${i.name} (${i.currentStockQty} ${i.baseUnit})`).join(', ')}
        </div>
      )}

      {tab === 'ingredients' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <SmartInventory />
          <form onSubmit={(e) => void createIngredient(e)} className="card" style={{ padding: 16 }}>
            <h3 style={{ margin: '0 0 10px' }}>Add Raw Ingredient</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
              <input className="input" required placeholder="Ingredient (e.g. Paneer)" value={ingName} onChange={(e) => setIngName(e.target.value)} />
              <select className="select" value={ingUnit} onChange={(e) => setIngUnit(e.target.value as 'g' | 'ml' | 'pcs')}>
                <option value="g">Grams (g)</option>
                <option value="ml">Milliliters (ml)</option>
                <option value="pcs">Pieces (pcs)</option>
              </select>
              <input className="input" type="number" min="0" placeholder="Opening qty" value={ingStock} onChange={(e) => setIngStock(e.target.value)} />
              <input className="input" type="number" min="0" placeholder="Low alert qty" value={ingThreshold} onChange={(e) => setIngThreshold(e.target.value)} />
              <input className="input" type="number" min="0" placeholder="Cost (paise/unit)" value={ingCostPaise} onChange={(e) => setIngCostPaise(e.target.value)} />
              <input className="input" type="number" min="0" placeholder="kcal / 100 (opt)" value={ingCal} onChange={(e) => setIngCal(e.target.value)} />
            </div>
            <button type="submit" className="btn small" style={{ marginTop: 10 }}>Add Ingredient</button>
          </form>

          <div className="card" style={{ padding: 16 }}>
            <h3 style={{ margin: '0 0 10px' }}>Current Raw Stock</h3>
            <div style={{display:'flex',gap:8,flexWrap:'wrap',marginBottom:12}}><input className="input" placeholder="Search ingredient" value={stockSearch} onChange={e=>setStockSearch(e.target.value)}/><select className="select" value={stockFilter} onChange={e=>setStockFilter(e.target.value)}><option value="ALL">All stock</option><option value="SHORTAGE">Negative stock</option><option value="OUT">Out of stock</option><option value="LOW">Low stock</option><option value="HEALTHY">Healthy</option></select></div>
            {!filteredIngredients.length ? (
              <p className="muted">No ingredients added yet.</p>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {filteredIngredients.map((ing) => (
                  <div key={ing._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <strong>{ing.name}</strong>{' '}
                      <span className={`pill ${ing.currentStockQty <= 0 ? 'red' : ing.isLowStock ? 'amber' : 'green'}`} style={{ fontSize: 11, ...(ing.currentStockQty<=0?{color:'#b91c1c',background:'#fee2e2'}:{}) }}>
                        {Math.abs(ing.currentStockQty)>=1000&&ing.baseUnit!=='pcs' ? (ing.currentStockQty/1000).toLocaleString('en-IN',{maximumFractionDigits:3})+' '+(ing.baseUnit==='g'?'kg':'L') : ing.currentStockQty+' '+ing.baseUnit}{ing.currentStockQty<0?' · SHORTAGE':ing.currentStockQty===0?' · OUT OF STOCK':ing.isLowStock?' · LOW':''}
                      </span>
                      <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                        Cost: {money(ing.costPerBaseUnitPaise*(ing.baseUnit==='pcs'?1:1000))}/{ing.baseUnit==='g'?'kg':ing.baseUnit==='ml'?'L':'pcs'}
                      </span>
                    </div>
                    <button type="button" className="btn secondary small" onClick={() => {setStockIngId(ing._id);setStockUnit(ing.baseUnit);setStockQty('');setStockNote('');setStockCost('');}}>
                      Adjust Stock
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {stockIngId && (
            <form onSubmit={(e) => void submitStockMove(e)} className="card" style={{ padding: 16 }}>
              <h3 style={{ margin: '0 0 10px' }}>Record Stock Movement — {selectedStockIngredient?.name}</h3>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <select className="select" value={stockType} onChange={(e) => setStockType(e.target.value as 'PURCHASE' | 'WASTAGE' | 'ADJUSTMENT')}>
                  <option value="PURCHASE">Purchase (+)</option>
                  <option value="WASTAGE">Wastage (-)</option>
                  <option value="ADJUSTMENT">Adjustment (+/-)</option>
                </select>
                <input className="input" type="number" step="any" required placeholder="Quantity" value={stockQty} onChange={(e) => setStockQty(e.target.value)} />
                <select className="select" value={stockUnit} onChange={e=>setStockUnit(e.target.value as typeof stockUnit)}>{(selectedStockIngredient?.baseUnit==='g'?['g','kg']:selectedStockIngredient?.baseUnit==='ml'?['ml','l']:['pcs']).map(u=><option key={u} value={u}>{u}</option>)}</select>
                {stockType==='PURCHASE'&&<input className="input" type="number" min="0" step="any" placeholder={'Cost paise/'+(selectedStockIngredient?.baseUnit??'unit')+' (optional)'} value={stockCost} onChange={e=>setStockCost(e.target.value)}/>}
                <input className="input" placeholder="Note (e.g. Morning delivery)" value={stockNote} onChange={(e) => setStockNote(e.target.value)} style={{ flex: 1 }} />
                <button type="submit" className="btn small" disabled={stockSaving}>{stockSaving?'Saving…':'Save'}</button>
                <button type="button" className="btn ghost small" onClick={() => setStockIngId('')}>Cancel</button>
              </div>
            </form>
          )}
        </div>
      )}

      {tab === 'recipes' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <form onSubmit={(e) => void saveRecipe(e)} className="card" style={{ padding: 16 }}>
            <h3 style={{ margin: '0 0 10px' }}>Edit Dish Recipe &amp; Prep Method</h3>
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, marginBottom: 10 }}>
              <select className="select" required value={selectedMenuId} onChange={(e) => void loadMenuRecipe(e.target.value)}>
                <option value="">Select dish…</option>
                {(menuQuery.data?.items || []).map((m) => (
                  <option key={m._id} value={m._id}>{m.name} ({money(m.pricePaise)})</option>
                ))}
              </select>
              <input className="input" type="number" step="0.5" min="0.5" placeholder="Yield servings" value={yieldServings} onChange={(e) => setYieldServings(e.target.value)} />
            </div>

            {hasStarterRecipe && (
              <div className="notice" style={{ marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <span style={{ fontSize: 12 }}>
                  <strong>Standard Starter Recipe available</strong> from Master Menu — load it in 1 click, then adjust quantities &amp; local prices.
                </span>
                <button type="button" className="btn secondary small" onClick={() => void adoptStarterRecipe()}>
                  Load Starter Recipe
                </button>
              </div>
            )}

            {lines.map((line, idx) => (
              <div key={idx} style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                <select
                  className="select"
                  value={line.restaurantIngredientId}
                  onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, restaurantIngredientId: e.target.value } : l)))}
                  style={{ flex: 2 }}
                >
                  <option value="">Ingredient…</option>
                  {(ingredientsQuery.data?.ingredients || []).map((ing) => (
                    <option key={ing._id} value={ing._id}>{ing.name} ({ing.baseUnit})</option>
                  ))}
                </select>
                <input className="input" type="number" step="0.1" min="0.1" placeholder="Qty" value={line.quantity} onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, quantity: e.target.value } : l)))} style={{ width: 90 }} />
                <select className="select" value={line.unit} onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, unit: e.target.value as 'g' | 'kg' | 'ml' | 'l' | 'pcs' } : l)))}>
                  <option value="g">g</option>
                  <option value="kg">kg</option>
                  <option value="ml">ml</option>
                  <option value="l">l</option>
                  <option value="pcs">pcs</option>
                </select>
                <input className="input" type="number" min="0" max="80" placeholder="Waste %" value={line.wastagePercent} onChange={(e) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, wastagePercent: e.target.value } : l)))} style={{ width: 90 }} />
                <button type="button" className="btn ghost small" onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}>Remove</button>
              </div>
            ))}

            <button
              type="button"
              className="btn secondary small"
              onClick={() => setLines((prev) => [...prev, { restaurantIngredientId: '', quantity: '100', unit: 'g', wastagePercent: '0' }])}
            >
              + Add Ingredient Line
            </button>

            <textarea
              className="input"
              rows={3}
              placeholder="Kitchen prep & cooking instructions..."
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              style={{ width: '100%', marginTop: 10 }}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, flexWrap: 'wrap', gap: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                <input type="checkbox" checked={syncNutrition} onChange={(e) => setSyncNutrition(e.target.checked)} />
                Sync recipe-calculated nutrition to guest menu
              </label>
              <button type="submit" className="btn" disabled={!selectedMenuId || lines.length === 0}>Save Recipe &amp; Compute Cost</button>
            </div>
          </form>

          <div className="card" style={{ padding: 16 }}>
            <h3 style={{ margin: '0 0 10px' }}>Menu Food Cost &amp; Margin Summary</h3>
            <div style={{ display: 'grid', gap: 8 }}>
              {(costingQuery.data?.dishes || []).map((d) => (
                <button
                  key={d.menuItemId}
                  type="button"
                  onClick={() => {
                    void loadMenuRecipe(d.menuItemId);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '8px 10px',
                    border: selectedMenuId === d.menuItemId ? '1.5px solid var(--green)' : '1px solid var(--line)',
                    borderRadius: 8,
                    background: 'var(--paper)',
                    color: 'var(--ink)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    width: '100%'
                  }}
                >
                  <div>
                    <strong>{d.name}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>Sell: {money(d.sellingPricePaise)}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    {d.hasRecipe && d.computedCostPaise !== null ? (
                      <>
                        <strong>Cost: {money(d.computedCostPaise)} ({d.foodCostPercent}%)</strong>
                        <div className="muted" style={{ fontSize: 12 }}>Margin: {money(d.grossMarginPaise ?? 0)}</div>
                      </>
                    ) : (
                      <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--green)' }}>Select / Adopt Recipe →</span>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'ledger' && (
        <div className="card" style={{ padding: 16 }}>
          <h3 style={{ margin: '0 0 10px' }}>Recent Inventory Movements</h3>
          {!ledgerQuery.data?.entries.length ? (
            <p className="muted">No stock movements recorded yet.</p>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {ledgerQuery.data.entries.map((e) => (
                <div key={e._id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13 }}>
                  <div>
                    <strong>{e.ingredientName}</strong> · {e.type} {e.note ? `(${e.note})` : ''}
                  </div>
                  <div>
                    <strong>{e.deltaBaseQty > 0 ? `+${e.deltaBaseQty}` : e.deltaBaseQty} {e.baseUnit}</strong>
                    <span className="muted" style={{ marginLeft: 8 }}>Bal: {e.balanceAfterQty}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
