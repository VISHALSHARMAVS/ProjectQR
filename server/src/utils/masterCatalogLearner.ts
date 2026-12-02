import type { Types } from 'mongoose';
import { MasterMenuItem } from '../models/MasterMenuItem.js';

export interface MasterImportSignal {
  masterItemId: string;
  pricePaise: number;
}

export interface MasterOrderSignal {
  masterItemId?: Types.ObjectId | string | null;
  quantity: number;
}

/**
 * Self-improving Master Catalog feedback loop:
 * - Every restaurant import increases `importCount` (+10 popularityScore) and calibrates `avgAdoptedPricePaise`.
 * - Every restaurant price edit on a cloned MenuItem refines `avgAdoptedPricePaise`.
 * - Every customer/staff order increases `orderCount` (+2 popularityScore per portion ordered).
 */
export async function recordMasterImports(signals: MasterImportSignal[]): Promise<void> {
  if (!signals.length) return;
  await Promise.allSettled(
    signals.map(async ({ masterItemId, pricePaise }) => {
      const existing = await MasterMenuItem.findById(masterItemId)
        .select('suggestedPricePaise priceSampleCount avgAdoptedPricePaise')
        .lean();
      if (!existing) return;

      const prevCount = existing.priceSampleCount ?? 0;
      const prevAvg = existing.avgAdoptedPricePaise || existing.suggestedPricePaise;
      const nextCount = prevCount + 1;
      const nextAvg = Math.round(((prevAvg * prevCount) + pricePaise) / nextCount);

      await MasterMenuItem.updateOne(
        { _id: masterItemId },
        {
          $inc: { importCount: 1, popularityScore: 10 },
          $set: { priceSampleCount: nextCount, avgAdoptedPricePaise: nextAvg }
        }
      );
    })
  );
}

export async function recordMasterPriceFeedback(
  masterItemId: Types.ObjectId | string | null | undefined,
  pricePaise: number
): Promise<void> {
  if (!masterItemId || !Number.isFinite(pricePaise) || pricePaise < 0) return;
  const existing = await MasterMenuItem.findById(masterItemId)
    .select('suggestedPricePaise priceSampleCount avgAdoptedPricePaise')
    .lean();
  if (!existing) return;

  const prevCount = existing.priceSampleCount ?? 0;
  const prevAvg = existing.avgAdoptedPricePaise || existing.suggestedPricePaise;
  const nextCount = prevCount + 1;
  const nextAvg = Math.round(((prevAvg * prevCount) + pricePaise) / nextCount);

  await MasterMenuItem.updateOne(
    { _id: masterItemId },
    { $set: { priceSampleCount: nextCount, avgAdoptedPricePaise: nextAvg } }
  );
}

export async function recordMasterOrders(items: MasterOrderSignal[]): Promise<void> {
  const byMasterId = new Map<string, number>();
  for (const item of items) {
    if (!item.masterItemId) continue;
    const id = String(item.masterItemId);
    byMasterId.set(id, (byMasterId.get(id) ?? 0) + Math.max(1, item.quantity));
  }
  if (byMasterId.size === 0) return;

  await Promise.allSettled(
    Array.from(byMasterId.entries()).map(([masterItemId, qty]) =>
      MasterMenuItem.updateOne(
        { _id: masterItemId },
        { $inc: { orderCount: qty, popularityScore: qty * 2 } }
      )
    )
  );
}
