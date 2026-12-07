import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import {
  ExternalPosMapping,
  PosIntegration,
  PosWebhookOutbox
} from '../models/LivingAndPos.js';

export function hashPosApiKey(rawKey: string): string {
  return createHash('sha256').update(rawKey.trim()).digest('hex');
}

export function generatePosApiKey(): { rawKey: string; hash: string; prefix: string } {
  const rawKey = `mesa_pos_${randomBytes(18).toString('hex')}`;
  return {
    rawKey,
    hash: hashPosApiKey(rawKey),
    prefix: rawKey.slice(0, 16)
  };
}

export function signPosWebhookPayload(rawJson: string, secret: string, timestampSeconds: number): string {
  const sig = createHmac('sha256', secret)
    .update(`${timestampSeconds}.${rawJson}`)
    .digest('hex');
  return `t=${timestampSeconds},v1=${sig}`;
}

export async function deliverOutboxEntry(outboxId: string | Types.ObjectId): Promise<{ delivered: boolean; error?: string }> {
  const entry = await PosWebhookOutbox.findById(outboxId).lean();
  if (!entry || entry.status === 'DELIVERED') return { delivered: true };

  const integration = await PosIntegration.findOne({ restaurantId: entry.restaurantId, enabled: true });
  if (!integration || !integration.webhookUrl) {
    await PosWebhookOutbox.updateOne(
      { _id: entry._id },
      { $set: { status: 'FAILED', lastError: 'POS webhook URL is not configured or disabled.' } }
    );
    return { delivered: false, error: 'POS webhook URL not configured.' };
  }

  const rawJson = JSON.stringify(entry.payload);
  const ts = Math.floor(Date.now() / 1000);
  const signature = integration.webhookSecret
    ? signPosWebhookPayload(rawJson, integration.webhookSecret, ts)
    : '';

  try {
    const response = await fetch(integration.webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Mesa-Event': entry.eventType,
        'X-Mesa-Event-Id': entry.eventId,
        ...(signature ? { 'X-Mesa-Signature': signature } : {})
      },
      body: rawJson,
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    await PosWebhookOutbox.updateOne(
      { _id: entry._id },
      { $set: { status: 'DELIVERED', deliveredAt: new Date(), lastError: '' }, $inc: { attempts: 1 } }
    );
    return { delivered: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Delivery failed';
    const nextAttemptAt = new Date(Date.now() + Math.min(300_000, 10_000 * Math.pow(2, entry.attempts || 0)));
    await PosWebhookOutbox.updateOne(
      { _id: entry._id },
      {
        $set: { status: 'FAILED', lastError: message.slice(0, 400), nextAttemptAt },
        $inc: { attempts: 1 }
      }
    );
    return { delivered: false, error: message };
  }
}

export async function enqueuePosEvent(params: {
  restaurantId: string | Types.ObjectId;
  eventType: 'order.created' | 'order.status_changed' | 'order.settled' | 'table.vacated';
  eventId: string;
  payload: Record<string, unknown>;
}): Promise<void> {
  const integration = await PosIntegration.findOne({ restaurantId: params.restaurantId, enabled: true }).lean();
  if (!integration) return;

  // Enrich payload with external POS mappings if present
  const mappings = await ExternalPosMapping.find({
    restaurantId: params.restaurantId,
    provider: integration.provider
  }).lean();
  const mapByMesaId = new Map(mappings.map((m) => [String(m.mesaId), m.externalId]));

  const mesaTableId = params.payload.tableId || (params.payload.table as { id?: string } | undefined)?.id;
  const enrichedPayload = {
    eventId: params.eventId,
    eventType: params.eventType,
    provider: integration.provider,
    occurredAt: new Date().toISOString(),
    externalTableId: mesaTableId ? (mapByMesaId.get(String(mesaTableId)) || null) : null,
    data: params.payload
  };

  try {
    const doc = await PosWebhookOutbox.create({
      restaurantId: params.restaurantId,
      provider: integration.provider,
      eventType: params.eventType,
      eventId: params.eventId,
      payload: enrichedPayload,
      status: 'PENDING'
    });
    if (integration.webhookUrl) {
      await deliverOutboxEntry(doc._id);
    }
  } catch {
    // Ignore duplicate eventId (idempotent outbox) or transient errors
  }
}
