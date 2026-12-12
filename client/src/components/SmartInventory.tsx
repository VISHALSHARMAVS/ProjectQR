import {useState} from 'react';
import {useQuery,useMutation,useQueryClient} from '@tanstack/react-query';
import {api} from '../lib/api';
import {money} from '../lib/format';
import {useStaff} from '../hooks/useStaff';

type PurchaseSettings = {
  lowStockThresholdQty: number;
  safetyStockQty: number;
  leadTimeDays: number;
  purchasePackQty: number;
};
type Row=PurchaseSettings & {averageDailyUse:number;packCount:number|null;id:string;name:string;baseUnit:'g'|'ml'|'pcs';currentStockQty:number;status:'SHORTAGE'|'OUT'|'LOW'|'HEALTHY';reorderQty:number;daysOfCover:number|null};
type Dish={menuItemId:string;name:string;available:boolean;possibleServings:number|null;limitingIngredients:string[]};
type Data={ingredients:Row[];dishes:Dish[];summary:{ingredients:number;shortages:number;outOfStock:number;lowStock:number;stockValuePaise:number;reorderItems:number;atRiskDishes:number}};
const qty=(n:number,u:Row['baseUnit'])=>Math.abs(n)>=1000&&u!=='pcs'?(n/1000).toLocaleString('en-IN',{maximumFractionDigits:5})+' '+(u==='g'?'kg':'L'):n.toLocaleString('en-IN',{maximumFractionDigits:2})+' '+u;
export default function SmartInventory(){
  const staff=useStaff();const qc=useQueryClient();
  const [mode,setMode]=useState<'reorder'|'dishes'|'reconcile'>('reorder');
  const [selection,setSelection]=useState<Row|null>(null);
  const [count,setCount]=useState('');const [note,setNote]=useState('');
  const canManage=staff.data?.user.role==='owner'||Boolean(staff.data?.user.permissions?.canManageStock);
  const query=useQuery({queryKey:['inventory-intelligence'],queryFn:()=>api.get<Data>('/recipes/inventory-intelligence'),refetchInterval:20000});
  const refresh=()=>{setSelection(null);for(const k of ['inventory-intelligence','recipes-ingredients','recipes-costing','recipes-ledger'])void qc.invalidateQueries({queryKey:[k]});};
  const reconcile=useMutation({mutationFn:({row,count,note}:{row:Row;count:number;note:string})=>api.post('/recipes/ingredients/'+row.id+'/reconcile',{countedQty:count,expectedQty:row.currentStockQty,note}),onSuccess:refresh});
  const saveThreshold=useMutation({mutationFn:({row,settings}:{row:Row;settings:PurchaseSettings})=>api.patch('/recipes/ingredients/'+row.id+'/threshold',settings),onSuccess:refresh});
  if(query.isError)return <div className="notice">Inventory intelligence unavailable. <button className="btn secondary small" onClick={()=>void query.refetch()}>Retry</button></div>;
  const data=query.data;if(!data)return <p className="muted">Loading inventory intelligence…</p>;
  const s=data.summary;
  const open=(r:Row)=>{setSelection(r);setCount('');setNote('');reconcile.reset();saveThreshold.reset();};
  return <section className="card" style={{padding:16}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,flexWrap:'wrap'}}><div><h3 style={{margin:0}}>Inventory intelligence</h3><p className="muted" style={{margin:'4px 0 12px'}}>Flexible stock control · recorded shortages never silently reset</p></div><button className="btn secondary small" onClick={()=>void query.refetch()}>Refresh</button></div>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:8}}>
      {[['Stock value',money(s.stockValuePaise)],['Ingredients',s.ingredients],['Negative stock',s.shortages],['Out of stock',s.outOfStock],['Low stock',s.lowStock],['Dishes at risk',s.atRiskDishes]].map(([label,value])=><div key={label} style={{border:'1px solid var(--line)',borderRadius:8,padding:10}}><span className="muted" style={{fontSize:12}}>{label}</span><div style={{fontSize:20,fontWeight:750,color:label==='Negative stock'&&s.shortages?'#b91c1c':undefined}}>{value}</div></div>)}
    </div>
    <div style={{display:'flex',gap:8,flexWrap:'wrap',margin:'14px 0'}}>{([['reorder','Purchase suggestions'],['dishes','Dish capacity'],['reconcile','Stock count & thresholds']] as const).map(([id,label])=><button key={id} className={'btn small '+(mode===id?'':'secondary')} onClick={()=>{setMode(id);setSelection(null);}}>{label}</button>)}</div>
    {mode==='reorder'&&<>
      <p className="muted">Based on the last 30 days of net order usage. We suggest enough for seven days plus delivery time and safety stock, or the threshold if higher. No orders are placed.</p>
      {s.reorderItems === 0 && <p>No reorder suggestions yet.</p>}
      {data.ingredients.filter(r=>r.reorderQty>0).sort((a,b)=>Number(b.status==='SHORTAGE')-Number(a.status==='SHORTAGE')).map(r=>(
        <div key={r.id} style={{display:'flex',justifyContent:'space-between',flexWrap:'wrap',gap:8,padding:'10px 0',borderTop:'1px solid var(--line)'}}>
          <div>
            <strong>{r.name}</strong> · {qty(r.currentStockQty,r.baseUnit)} on hand
            <div className="muted">{r.daysOfCover === null ? 'No recorded net usage' : qty(r.averageDailyUse,r.baseUnit)+' per day · '+r.daysOfCover.toFixed(1)+' days of cover'}</div>
            <div className="muted">{7 + r.leadTimeDays} days including delivery · {qty(r.safetyStockQty,r.baseUnit)} safety stock · {qty(r.lowStockThresholdQty,r.baseUnit)} threshold</div>
          </div>
          <div>
            <strong>Buy {qty(r.reorderQty,r.baseUnit)}</strong>
            {r.packCount !== null && <div className="muted">{r.packCount} {r.packCount===1?'pack':'packs'} × {qty(r.purchasePackQty,r.baseUnit)}</div>}
          </div>
        </div>
      ))}
    </>}
    {mode==='dishes'&&<><p className="muted">Estimated portions based on current recipe, yield and wastage. Shared stock is not reserved for each dish; estimates cannot be added together.</p>{data.dishes.map(d=><div key={d.menuItemId} style={{display:'flex',justifyContent:'space-between',gap:8,padding:'8px 0',borderTop:'1px solid var(--line)'}}><span><strong>{d.name}</strong>{d.limitingIngredients.length>0&&<div className="muted">Limiting: {d.limitingIngredients.join(', ')}</div>}</span><strong style={{color:d.possibleServings===0?'#b91c1c':undefined}}>{d.possibleServings===null?'No recipe':d.possibleServings+' portions'}</strong></div>)}</>}
    {mode==='reconcile'&&<><p className="muted">Count actual physical stock before adjusting the recorded balance. All changes are recorded in the ledger.</p>{data.ingredients.map(r=><div key={r.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,padding:'8px 0',borderTop:'1px solid var(--line)'}}><span><strong>{r.name}</strong> · {qty(r.currentStockQty,r.baseUnit)} · Reorder at {qty(r.lowStockThresholdQty,r.baseUnit)}</span>{canManage&&<button className="btn secondary small" onClick={()=>open(r)}>Count / settings</button>}</div>)}</>}
    {selection&&mode==='reconcile'&&<div style={{marginTop:12,border:'1px solid var(--line)',padding:12,borderRadius:8}}>
      <strong>{selection.name} — recorded {qty(selection.currentStockQty,selection.baseUnit)}</strong>
      <form onSubmit={e=>{e.preventDefault();if(count.trim()&&note.trim().length>=3)reconcile.mutate({row:selection,count:Number(count),note:note.trim()});}} style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:8}}><input className="input" type="number" required min="0" step="any" placeholder={'Physical count ('+selection.baseUnit+')'} value={count} onChange={e=>setCount(e.target.value)}/><input className="input" required minLength={3} placeholder="Reason for adjustment" value={note} onChange={e=>setNote(e.target.value)}/><button className="btn small" disabled={reconcile.isPending||saveThreshold.isPending}>Reconcile</button></form>
      <form key={selection.id} onSubmit={e=>{
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        saveThreshold.mutate({row:selection,settings:{
          lowStockThresholdQty:Number(fields.get('threshold')),
          leadTimeDays:Number(fields.get('lead')),
          safetyStockQty:Number(fields.get('safety')),
          purchasePackQty:Number(fields.get('pack'))
        }});
      }} style={{display:'flex',gap:8,alignItems:'end',flexWrap:'wrap',marginTop:12}}>
        <label>Reorder threshold ({selection.baseUnit})
          <input className="input" name="threshold" type="number" required min="0" max="1000000" step="any" defaultValue={selection.lowStockThresholdQty}/>
        </label>
        <label>Delivery time (days)
          <input className="input" name="lead" type="number" required min="0" max="365" defaultValue={selection.leadTimeDays}/>
        </label>
        <label>Safety stock ({selection.baseUnit})
          <input className="input" name="safety" type="number" required min="0" max="1000000" step="any" defaultValue={selection.safetyStockQty}/>
        </label>
        <label>Pack size ({selection.baseUnit}, 0 for loose)
          <input className="input" name="pack" type="number" required min="0" max="1000000" step={selection.baseUnit==='pcs'?1:0.01} defaultValue={selection.purchasePackQty}/>
        </label>
        <button className="btn secondary small" disabled={saveThreshold.isPending||reconcile.isPending}>Save purchase settings</button>
      </form>
      {(reconcile.error||saveThreshold.error)&&<p className="form-error" role="alert">{(reconcile.error||saveThreshold.error)?.message}</p>}<button className="btn ghost small" onClick={()=>setSelection(null)}>Close</button>
    </div>}
  </section>;
}
