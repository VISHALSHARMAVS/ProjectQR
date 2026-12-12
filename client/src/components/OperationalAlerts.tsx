import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { useOrderSocket } from '../hooks/useOrderSocket';
import { api } from '../lib/api';
import { enableAlertAudio, playOperationalAlert } from '../lib/audio';
import { showStaffNotification } from '../hooks/useStaffAlertAudio';
import type { StaffIdentity } from '../hooks/useStaff';

type Kind = 'unaccepted' | 'preparation' | 'waiter' | 'bill' | 'clearing';
type Timings = Record<Kind, [number, number, number]>;
interface Alert {
  id: string; kind: Kind | 'inventory'; title: string; tableLabel: string; elapsedMinutes: number;
  level: 'initial' | 'reminder' | 'critical'; sequence: number; path: string;
}
interface Snapshot { alerts: Alert[]; timings: Timings; serverTime: number }
const labels: Record<Kind, string> = { unaccepted: 'Unaccepted order', preparation: 'Past preparation ETA', waiter: 'Waiter request', bill: 'Bill request', clearing: 'Table cleaning' };
function loadSeen(key: string): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(key) || '{}') as Record<string, number>; } catch { return {}; }
}

export default function OperationalAlerts({ identity }: { identity: StaffIdentity }) {
  const queryClient = useQueryClient();
  const location = useLocation();
  // Other staff screens already subscribe for their own order and service actions.
  useOrderSocket(!['/dashboard/orders', '/dashboard/floor-map', '/dashboard/kitchen', '/dashboard/reviews'].includes(location.pathname));
  const storageKey = 'mesa-operational-alerts:' + identity.restaurant.id + ':' + identity.user.id;
  const seenRef = useRef<Record<string, number>>({});
  const [expanded, setExpanded] = useState(false);
  const [edit, setEdit] = useState<Timings | null>(null);
  const [soundStatus, setSoundStatus] = useState('');
  const query = useQuery({
    queryKey: ['operational-alerts', identity.restaurant.id, identity.user.id],
    queryFn: () => api.get<Snapshot>('/restaurant/operational-alerts'),
    refetchInterval: 10_000, refetchIntervalInBackground: true, refetchOnWindowFocus: true, staleTime: 0
  });
  const save = useMutation({
    mutationFn: (timings: Timings) => api.patch<{ timings: Timings }>('/restaurant/operational-alerts/settings', timings),
    onSuccess: () => { setEdit(null); void queryClient.invalidateQueries({ queryKey: ['operational-alerts'] }); void queryClient.invalidateQueries({ queryKey: ['floor-map'] }); }
  });
  useEffect(() => {
    if (!query.data || query.isError) return;
    const seen = { ...seenRef.current, ...loadSeen(storageKey) };
    const fresh = query.data.alerts.filter(a => (seen[a.id] ?? 0) < a.sequence);
    // Existing Live Orders and Floor Map already ring for immediate waiter/bill socket events.
    const alreadyOnServicePage = ['/dashboard/orders', '/dashboard/floor-map', '/dashboard/kitchen'].includes(location.pathname);
    const audible = fresh.filter(a => !(alreadyOnServicePage && (a.kind === 'waiter' || a.kind === 'bill') && a.sequence === 1 && a.elapsedMinutes === 0));
    const next: Record<string, number> = {};
    for (const a of query.data.alerts) next[a.id] = Math.max(seen[a.id] ?? 0, a.sequence);
    seenRef.current = next;
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* private browsing */ }
    if (audible.length === 0) return;
    const top = audible[0]!;
    // Batch simultaneous alerts so a busy restaurant is not hit by overlapping chimes.
    if (localStorage.getItem('pqr-kitchen-sound') !== 'false') playOperationalAlert(top.kind, top.level === 'critical');
    const escalation = top.level === 'critical' && ['owner', 'manager'].includes(identity.user.role);
    showStaffNotification(escalation ? 'Mesa manager escalation' : 'Mesa operational alert', top.tableLabel + ': ' + top.title + (audible.length > 1 ? ' (+' + (audible.length - 1) + ' more)' : ''));
  }, [query.data, query.isError, storageKey, identity.user.role, location.pathname]);
  const enableSound = async () => {
    const ready = await enableAlertAudio();
    if (ready) { localStorage.setItem('pqr-kitchen-sound', 'true'); playOperationalAlert('clearing'); }
    setSoundStatus(ready ? 'Sound enabled on this device' : 'Browser blocked sound; visual alerts remain active');
    if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission().catch(() => {});
  };
  const alerts = query.data?.alerts ?? [];
  const critical = alerts.filter(a => a.level === 'critical').length;
  if (!query.data && !query.isError) return null;
  return <section className="surface" aria-label="Operational alerts" style={{ padding: 12, marginBottom: 12, borderLeft: alerts.length ? '4px solid ' + (critical ? '#b91c1c' : '#b45309') : undefined }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
      <strong role="status" aria-live="polite">Operational alerts: {alerts.length} active{critical ? ' · ' + critical + ' critical' : ''}{query.isError ? ' · Connection lost; retrying' : ''}</strong>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn secondary small" type="button" onClick={() => void enableSound()}>Enable / test alert sound</button>
        <button className="btn secondary small" type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? 'Hide alerts' : 'View alerts'}</button>
        {identity.user.role === 'owner' && query.data && <button className="btn secondary small" type="button" onClick={() => setEdit(edit ? null : structuredClone(query.data!.timings))}>Alert timings</button>}
      </div>
    </div>
    {soundStatus && <p className="muted" role="status">{soundStatus}</p>}
    {alerts.length > 0 && !expanded && <p style={{ margin: '8px 0 0' }}><Link to={alerts[0]!.path}>{alerts[0]!.tableLabel}: {alerts[0]!.title}</Link>{alerts.length > 1 ? ' · +' + (alerts.length - 1) + ' more' : ''}</p>}
    {expanded && <div style={{ maxHeight: 300, overflowY: 'auto', marginTop: 8 }}>
      {!alerts.length && <p className="muted">No outstanding operational alerts.</p>}
      {alerts.map(a => <div key={a.id} style={{ padding: '8px 0', borderTop: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <div><strong>{a.tableLabel}: {a.title}</strong>{a.kind !== 'inventory' && <div className="muted">{a.elapsedMinutes} min{a.kind === 'preparation' ? ' over ETA' : ' waiting'} · {a.level === 'critical' && ['owner','manager'].includes(identity.user.role) ? 'Manager escalation' : a.level}</div>}</div>
        {a.path !== location.pathname && <Link className="btn secondary small" to={a.path}>{a.kind === 'inventory' ? 'View stock' : 'Open task'}</Link>}
      </div>)}
    </div>}
    {edit && <form onSubmit={e => { e.preventDefault(); save.mutate(edit); }} style={{ marginTop: 12 }}>
      <p className="muted">Minutes from order/request creation, ETA, or clearing flag. Critical reminders repeat every five minutes. Zero means immediate.</p>
      {Object.entries(labels).map(([raw, label]) => {
        const kind = raw as Kind;
        return <fieldset key={kind} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}><legend>{label}</legend>
          {['First', 'Reminder', 'Escalation'].map((name, i) => <label key={name}>{name} <input type="number" min={kind === 'unaccepted' || i > 0 ? 1 : 0} max={i === 0 ? 120 : i === 1 ? 180 : 240} required value={edit[kind][i]} onChange={e => { const value = Number(e.target.value); setEdit(prev => { if (!prev) return prev; const tuple: [number,number,number] = [...prev[kind]]; tuple[i] = value; return { ...prev, [kind]: tuple }; }); }} style={{ width: 75 }} /></label>)}
        </fieldset>;
      })}
      <button className="btn small" type="submit" disabled={save.isPending}>Save timings</button> {save.isError && <span role="alert">{save.error.message}</span>}
    </form>}
  </section>;
}
