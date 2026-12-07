import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import type { MenuItem } from '../../types';

interface PosDataResponse {
  integration: {
    provider: 'generic_webhook' | 'petpooja' | 'urbanpiper' | 'posist';
    enabled: boolean;
    webhookUrl: string;
    webhookSecretConfigured: boolean;
    inboundApiKeyPrefix: string;
  };
  mappings: { _id: string; entityType: 'MENU_ITEM' | 'TABLE'; mesaId: string; externalId: string; externalName: string }[];
  outbox: { _id: string; eventType: string; eventId: string; status: string; attempts: number; lastError: string; createdAt: string }[];
}

export default function PosConnectPage() {
  const queryClient = useQueryClient();
  const [provider, setProvider] = useState<'generic_webhook' | 'petpooja' | 'urbanpiper' | 'posist'>('generic_webhook');
  const [enabled, setEnabled] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [newApiKey, setNewApiKey] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  // Mapping form
  const [mesaItemId, setMesaItemId] = useState('');
  const [externalId, setExternalId] = useState('');
  const [externalName, setExternalName] = useState('');

  const posQuery = useQuery({
    queryKey: ['pos-connect'],
    queryFn: async () => {
      const res = await api.get<PosDataResponse>('/connect/pos');
      setProvider(res.integration.provider);
      setEnabled(res.integration.enabled);
      setWebhookUrl(res.integration.webhookUrl);
      return res;
    }
  });

  const menuQuery = useQuery({
    queryKey: ['restaurant-menu'],
    queryFn: () => api.get<{ items: MenuItem[] }>('/menu')
  });

  const saveConfig = async (rotateApiKey = false) => {
    setMsg('');
    setErr('');
    try {
      const res = await api.patch<{ newApiKey?: string }>('/connect/pos', {
        provider,
        enabled,
        webhookUrl: webhookUrl.trim(),
        ...(webhookSecret.trim() ? { webhookSecret: webhookSecret.trim() } : {}),
        rotateApiKey
      });
      if (res.newApiKey) setNewApiKey(res.newApiKey);
      setWebhookSecret('');
      setMsg(rotateApiKey ? 'POS configuration saved & new API key generated.' : 'POS configuration saved.');
      await queryClient.invalidateQueries({ queryKey: ['pos-connect'] });
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Failed to save POS settings.');
    }
  };

  const addMapping = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mesaItemId || !externalId.trim()) return;
    setMsg('');
    setErr('');
    try {
      await api.post('/connect/pos/mappings', {
        provider,
        entityType: 'MENU_ITEM',
        mesaId: mesaItemId,
        externalId: externalId.trim(),
        externalName: externalName.trim()
      });
      setExternalId('');
      setExternalName('');
      setMsg('External POS mapping saved.');
      await queryClient.invalidateQueries({ queryKey: ['pos-connect'] });
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Could not save mapping.');
    }
  };

  return (
    <section>
      <div className="page-head">
        <span className="eyebrow">Mesa Connect</span>
        <h1 style={{ margin: '4px 0 6px' }}>Any-POS Webhook &amp; API Ecosystem</h1>
        <p className="muted" style={{ margin: 0 }}>
          Connect Petpooja, UrbanPiper, Posist, or any custom POS with signed outbound webhooks and scoped Partner API keys.
        </p>
      </div>

      {msg && <div className="notice" style={{ marginBottom: 12 }}>{msg}</div>}
      {err && <div className="form-error" style={{ marginBottom: 12 }}>{err}</div>}
      {newApiKey && (
        <div className="notice" style={{ marginBottom: 14, borderColor: 'var(--green)' }}>
          <strong>Copy your new Partner API Key now (shown once):</strong>{' '}
          <code style={{ userSelect: 'all' }}>{newApiKey}</code>
        </div>
      )}

      <div className="card" style={{ padding: 16, marginBottom: 16 }}>
        <h3 style={{ margin: '0 0 10px' }}>POS Connector Settings</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
          <select className="select" value={provider} onChange={(e) => setProvider(e.target.value as PosDataResponse['integration']['provider'])}>
            <option value="generic_webhook">Generic Webhook / Custom POS</option>
            <option value="petpooja">Petpooja Adapter</option>
            <option value="urbanpiper">UrbanPiper Adapter</option>
            <option value="posist">Posist / Restroworks Adapter</option>
          </select>
          <input className="input" placeholder="Outbound POS Webhook URL (https://...)" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} />
          <input className="input" type="password" placeholder={posQuery.data?.integration.webhookSecretConfigured ? 'Secret saved (enter to replace)' : 'Webhook signing secret'} value={webhookSecret} onChange={(e) => setWebhookSecret(e.target.value)} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, flexWrap: 'wrap', gap: 8 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Enable live POS sync (API key prefix: <code>{posQuery.data?.integration.inboundApiKeyPrefix || 'Not generated'}</code>)
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn secondary small" onClick={() => void saveConfig(true)}>Rotate API Key</button>
            <button type="button" className="btn small" onClick={() => void saveConfig(false)}>Save Settings</button>
          </div>
        </div>
      </div>

      <form onSubmit={(e) => void addMapping(e)} className="card" style={{ padding: 16, marginBottom: 16 }}>
        <h3 style={{ margin: '0 0 10px' }}>External Item ID Mappings</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <select className="select" value={mesaItemId} onChange={(e) => setMesaItemId(e.target.value)} style={{ flex: 2 }}>
            <option value="">Select Mesa dish…</option>
            {(menuQuery.data?.items || []).map((m) => (
              <option key={m._id} value={m._id}>{m.name}</option>
            ))}
          </select>
          <input className="input" required placeholder="XYZ POS Item ID" value={externalId} onChange={(e) => setExternalId(e.target.value)} style={{ flex: 1 }} />
          <input className="input" placeholder="POS Label (opt)" value={externalName} onChange={(e) => setExternalName(e.target.value)} style={{ flex: 1 }} />
          <button type="submit" className="btn small">Map Item</button>
        </div>

        {(posQuery.data?.mappings?.length ?? 0) > 0 && (
          <div style={{ display: 'grid', gap: 6, marginTop: 12 }}>
            {posQuery.data!.mappings.map((m) => (
              <div key={m._id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 6 }}>
                <span>{m.entityType}: <code>{m.externalId}</code> {m.externalName ? `(${m.externalName})` : ''}</span>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => void api.delete(`/connect/pos/mappings/${m._id}`).then(() => queryClient.invalidateQueries({ queryKey: ['pos-connect'] }))}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </form>

      <div className="card" style={{ padding: 16 }}>
        <h3 style={{ margin: '0 0 10px' }}>Webhook Outbox Deliveries</h3>
        {!posQuery.data?.outbox?.length ? (
          <p className="muted" style={{ margin: 0 }}>No POS events queued yet.</p>
        ) : (
          <div style={{ display: 'grid', gap: 6 }}>
            {posQuery.data.outbox.map((ev) => (
              <div key={ev._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, padding: '6px 8px', border: '1px solid var(--line)', borderRadius: 6 }}>
                <div>
                  <strong>{ev.eventType}</strong> · <span className={`pill ${ev.status === 'DELIVERED' ? 'green' : 'amber'}`}>{ev.status}</span>
                  {ev.lastError && <span className="muted" style={{ marginLeft: 8 }}>{ev.lastError}</span>}
                </div>
                {ev.status === 'FAILED' && (
                  <button
                    type="button"
                    className="btn secondary small"
                    onClick={() => void api.post(`/connect/pos/outbox/${ev._id}/retry`, {}).then(() => queryClient.invalidateQueries({ queryKey: ['pos-connect'] }))}
                  >
                    Retry
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
