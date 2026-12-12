import {useState} from 'react';
import {useQuery,useMutation,useQueryClient} from '@tanstack/react-query';
import {api} from '../lib/api';
import {money} from '../lib/format';
import {useStaff} from '../hooks/useStaff';

type Row={id:string;name:string;baseUnit:'g'|'ml'|'pcs';currentStockQty:number;lowStockThresholdQty:number;status:'SHORTAGE'|'OUT'|'LOW'|'HEALTHY';reorderQty:number;daysOfCover:number|null};
type Dish={menuItemId:string;name:string;available:boolean;possibleServings:number|null;limitingIngredients:string[]};
type Data={ingredients:Row[];dishes:Dish[];summary:{ingredients:number;shortages:number;outOfStock:number;lowStock:number;stockValuePaise:number;reorderItems:number;atRiskDishes:number}};
const qty=(n:number,u:Row['baseUnit'])=>Math.abs(n)>=1000&&u!=='pcs'?(n/1000).toLocaleString('en-IN',{maximumFractionDigits:3})+' '+(u==='g'?'kg':'L'):n.toLocaleString('en-IN',{maximumFractionDigits:2})+' '+u;
export default function SmartInventory(){
  const staff=useStaff();const qc=useQueryClient();
  const [mode,setMode]=useState<'reorder'|'dishes'|'reconcile'>('reorder');
  const [selection,setSelection]=useState<Row|null>(null);
  const [count,setCount]=useState('');const [note,setNote]=useState('');const [threshold,setThreshold]=useState('');
  const canManage=staff.data?.user.role==='owner'||Boolean(staff.data?.user.permissions?.canManageStock);
  const query=useQuery({queryKey:['inventory-intelligence'],queryFn:()=>api.get<Data>('/recipes/inventory-intelligence'),refetchInterval:20000});
  const refresh=()=>{setSelection(null);for(const k of ['inventory-intelligence','recipes-ingredients','recipes-costing','recipes-ledger'])void qc.invalidateQueries({queryKey:[k]});};
  const reconcile=useMutation({mutationFn:({row,count,note}:{row:Row;count:number;note:string})=>api.post('/recipes/ingredients/'+row.id+'/reconcile',{countedQty:count,expectedQty:row.currentStockQty,note}),onSuccess:refresh});
  const saveThreshold=useMutation({mutationFn:({row,value}:{row:Row;value:number})=>api.patch('/recipes/ingredients/'+row.id+'/threshold',{lowStockThresholdQty:value}),onSuccess:refresh});
  if(query.isError)return <div className="notice">Inventory intelligence unavailable. <button className="btn secondary small" onClick={()=>void query.refetch()}>Retry</button></div>;
  const data=query.data;if(!data)return <p className="muted">Loading inventory intelligence…</p>;
  const s=data.summary;
  const open=(r:Row)=>{setSelection(r);setCount('');setNote('');setThreshold(String(r.lowStockThresholdQty));reconcile.reset();saveThreshold.reset();};
  return <section className="card" style={{padding:16}}>
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,flexWrap:'wrap'}}><div><h3 style={{margin:0}}>Inventory intelligence</h3><p className="muted" style={{margin:'4px 0 12px'}}>Flexible stock control · recorded shortages never silently reset</p></div><button className="btn secondary small" onClick={()=>void query.refetch()}>Refresh</button></div>
    <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(130px,1fr))',gap:8}}>
      {[['Stock value',money(s.stockValuePaise)],['Ingredients',s.ingredients],['Negative stock',s.shortages],['Out of stock',s.outOfStock],['Low stock',s.lowStock],['Dishes at risk',s.atRiskDishes]].map(([label,value])=><div key={label} style={{border:'1px solid var(--line)',borderRadius:8,padding:10}}><span className="muted" style={{fontSize:12}}>{label}</span><div style={{fontSize:20,fontWeight:750,color:label==='Negative stock'&&s.shortages?'#b91c1c':undefined}}>{value}</div></div>)}
    </div>
    <div style={{display:'flex',gap:8,flexWrap:'wrap',margin:'14px 0'}}>{([['reorder','Purchase suggestions'],['dishes','Dish capacity'],['reconcile','Stock count & thresholds']] as const).map(([id,label])=><button key={id} className={'btn small '+(mode===id?'':'secondary')} onClick={()=>{setMode(id);setSelection(null);}}>{label}</button>)}</div>
    {mode==='reorder'&&<><p className="muted">Suggested quantities target seven days of recorded consumption or the reorder threshold, whichever is higher. Not a purchase order.</p>{data.ingredients.filter(r=>r.reorderQty>0).length===0&&<p>No reorder suggestions yet.</p>}{data.ingredients.filter(r=>r.reorderQty>0).sort((a,b)=>Number(b.status==='SHORTAGE')-Number(a.status==='SHORTAGE')).map(r=><div key={r.id} style={{display:'flex',justifyContent:'space-between',gap:8,padding:'8px 0',borderTop:'1px solid var(--line)'}}><span><strong>{r.name}</strong> · {qty(r.currentStockQty,r.baseUnit)}{r.daysOfCover!==null?' · '+r.daysOfCover.toFixed(1)+' days cover':''}</span><strong>Buy {qty(r.reorderQty,r.baseUnit)}</strong></div>)}</>}
    {mode==='dishes'&&<><p className="muted">Estimated portions based on current recipe, yield and wastage. Shared stock is not reserved for each dish; estimates cannot be added together.</p>{data.dishes.map(d=><div key={d.menuItemId} style={{display:'flex',justifyContent:'space-between',gap:8,padding:'8px 0',borderTop:'1px solid var(--line)'}}><span><strong>{d.name}</strong>{d.limitingIngredients.length>0&&<div className="muted">Limiting: {d.limitingIngredients.join(', ')}</div>}</span><strong style={{color:d.possibleServings===0?'#b91c1c':undefined}}>{d.possibleServings===null?'No recipe':d.possibleServings+' portions'}</strong></div>)}</>}
    {mode==='reconcile'&&<><p className="muted">Count actual physical stock before adjusting the recorded balance. All changes are recorded in the ledger.</p>{data.ingredients.map(r=><div key={r.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8,padding:'8px 0',borderTop:'1px solid var(--line)'}}><span><strong>{r.name}</strong> · {qty(r.currentStockQty,r.baseUnit)} · Reorder at {qty(r.lowStockThresholdQty,r.baseUnit)}</span>{canManage&&<button className="btn secondary small" onClick={()=>open(r)}>Count / settings</button>}</div>)}</>}
    {selection&&mode==='reconcile'&&<div style={{marginTop:12,border:'1px solid var(--line)',padding:12,borderRadius:8}}>
      <strong>{selection.name} — recorded {qty(selection.currentStockQty,selection.baseUnit)}</strong>
      <form onSubmit={e=>{e.preventDefault();if(count.trim()&&note.trim().length>=3)reconcile.mutate({row:selection,count:Number(count),note:note.trim()});}} style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:8}}><input className="input" type="number" required min="0" step="any" placeholder={'Physical count ('+selection.baseUnit+')'} value={count} onChange={e=>setCount(e.target.value)}/><input className="input" required minLength={3} placeholder="Reason for adjustment" value={note} onChange={e=>setNote(e.target.value)}/><button className="btn small" disabled={reconcile.isPending||saveThreshold.isPending}>Reconcile</button></form>
      <form onSubmit={e=>{e.preventDefault();saveThreshold.mutate({row:selection,value:Number(threshold)});}} style={{display:'flex',gap:8,flexWrap:'wrap',marginTop:8}}><label>Reorder threshold ({selection.baseUnit}) <input className="input" type="number" required min="0" step="any" value={threshold} onChange={e=>setThreshold(e.target.value)}/></label><button className="btn secondary small" disabled={saveThreshold.isPending||reconcile.isPending}>Save threshold</button></form>
      {(reconcile.error||saveThreshold.error)&&<p className="form-error" role="alert">{(reconcile.error||saveThreshold.error)?.message}</p>}<button className="btn ghost small" onClick={()=>setSelection(null)}>Close</button>
    </div>}
  </section>;
}
