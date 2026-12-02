import { MenuItem } from '../models/MenuItem.js';
import type { OrderDoc } from '../models/Order.js';

export interface PrepItemInput {
  preparationMinutes?: number | null;
  learnedPrepMinutes?: number | null;
  prepSampleCount?: number;
}

/**
 * Compute a Zomato-style ETA range (min–max minutes) from:
 * - Each dish's learned prep time (if >= 3 samples) blended with its base `preparationMinutes`
 * - Current active kitchen queue depth (`activeOrdersCount`)
 */
export function estimateOrderEtaRange(
  items: PrepItemInput[],
  activeOrdersCount: number
): { estimatedMinMinutes: number; estimatedMaxMinutes: number } {
  const perDishMinutes = items.map((item) => {
    const base = item.preparationMinutes ?? null;
    const learned = item.learnedPrepMinutes ?? null;
    const samples = item.prepSampleCount ?? 0;

    if (learned !== null && samples >= 3) {
      return base !== null ? (learned * 0.7) + (base * 0.3) : learned;
    }
    return base ?? learned ?? 15;
  });

  const bottleneck = perDishMinutes.length > 0 ? Math.max(...perDishMinutes) : 15;
  const queueBuffer = Math.min(15, Math.max(0, activeOrdersCount) * 2);

  const estimatedMinMinutes = Math.max(3, Math.round(bottleneck + queueBuffer * 0.5));
  const estimatedMaxMinutes = Math.max(estimatedMinMinutes + 3, Math.round(bottleneck + 4 + queueBuffer));
  return { estimatedMinMinutes, estimatedMaxMinutes };
}

/**
 * Self-learning hook called when an order transitions to READY.
 * Updates each dish's `learnedPrepMinutes` via an Exponential Moving Average (alpha = 0.25),
 * ignoring extreme outliers (< 1 min or > 120 mins).
 */
export async function recordCompletedPrepTime(order: Pick<OrderDoc, 'restaurantId' | 'items' | 'statusHistory' | 'createdAt'>, readyAt = new Date()): Promise<void> {
  const preparingEvent = order.statusHistory.find((e) => e.status === 'PREPARING');
  const acceptedEvent = order.statusHistory.find((e) => e.status === 'ACCEPTED');
  const startTime = preparingEvent?.at ?? acceptedEvent?.at ?? order.createdAt;
  if (!startTime) return;

  const elapsedMinutes = (readyAt.getTime() - new Date(startTime).getTime()) / 60_000;
  if (!Number.isFinite(elapsedMinutes) || elapsedMinutes < 1 || elapsedMinutes > 120) {
    return;
  }

  const uniqueIds = Array.from(new Set(order.items.map((item) => String(item.menuItemId))));
  if (!uniqueIds.length) return;

  const docs = await MenuItem.find({ _id: { $in: uniqueIds }, restaurantId: order.restaurantId })
    .select('_id learnedPrepMinutes prepSampleCount')
    .lean();

  const alpha = 0.25;
  await Promise.allSettled(
    docs.map((doc) => {
      const prevSamples = doc.prepSampleCount ?? 0;
      const prevLearned = doc.learnedPrepMinutes ?? elapsedMinutes;
      const nextLearned = prevSamples === 0
        ? Math.round(elapsedMinutes * 10) / 10
        : Math.round(((prevLearned * (1 - alpha)) + (elapsedMinutes * alpha)) * 10) / 10;

      return MenuItem.updateOne(
        { _id: doc._id, restaurantId: order.restaurantId },
        {
          $set: { learnedPrepMinutes: Math.min(600, Math.max(1, nextLearned)) },
          $inc: { prepSampleCount: 1 }
        }
      );
    })
  );
}
