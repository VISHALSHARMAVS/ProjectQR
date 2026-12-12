import { menuAvailability } from '../services/menuAvailability.js';
import type { Types } from 'mongoose';
import { DishPairing } from '../models/DishPairing.js';
import { MasterMenuItem } from '../models/MasterMenuItem.js';
import { MenuItem } from '../models/MenuItem.js';

/**
 * Self-learning co-occurrence tracker:
 * Records every distinct pair of dishes ordered together in the same ticket.
 */
export async function recordOrderPairings(
  restaurantId: Types.ObjectId | string,
  menuItemIds: Array<Types.ObjectId | string>
): Promise<void> {
  const uniqueIds = Array.from(new Set(menuItemIds.map(String))).sort();
  if (uniqueIds.length < 2) return;

  const ops = [];
  for (let i = 0; i < uniqueIds.length; i++) {
    for (let j = i + 1; j < uniqueIds.length; j++) {
      ops.push({
        updateOne: {
          filter: { restaurantId, itemA: uniqueIds[i], itemB: uniqueIds[j] },
          update: { $inc: { count: 1 } },
          upsert: true
        }
      });
    }
  }

  if (ops.length > 0) {
    await DishPairing.bulkWrite(ops, { ordered: false }).catch(() => {});
  }
}

export interface SmartUpsellItem {
  id: string;
  name: string;
  pricePaise: number;
  dietary: 'VEG' | 'NON_VEG' | 'EGG';
  imageUrl: string;
  reason: string;
  score: number;
}

/**
 * Recommend up to `limit` available dishes not currently in the cart,
 * strictly respecting the cart's dietary preference:
 * - Pure VEG cart -> never recommends NON_VEG or EGG
 * - VEG + EGG cart -> never recommends NON_VEG
 */
export async function getSmartCartUpsells(params: {
  restaurantId: Types.ObjectId | string;
  cartMenuItemIds: string[];
  limit?: number;
}): Promise<SmartUpsellItem[]> {
  const limit = params.limit ?? 3;
  const cartIds = Array.from(new Set(params.cartMenuItemIds.map(String)));
  if (cartIds.length === 0) return [];

  const [menu, pairings] = await Promise.all([
    MenuItem.find({
      restaurantId: params.restaurantId,
      available: true,
      dailyStock: { $ne: 0 }
    })
      .select('_id available dailyStock categoryId masterItemId ean name pricePaise dietary imageUrl isBestseller isChefSpecial variants addons')
      .lean(),
    DishPairing.find({
      restaurantId: params.restaurantId,
      $or: [{ itemA: { $in: cartIds } }, { itemB: { $in: cartIds } }]
    })
      .sort({ count: -1 })
      .limit(100)
      .lean()
  ]);

  const allAvailable = (await menuAvailability(params.restaurantId, menu, true)).filter(item => item.available);
  const cartIdSet = new Set(cartIds);
  const cartItems = allAvailable.filter((item) => cartIdSet.has(String(item._id)));
  const cartCategories = new Set(cartItems.map((i) => String(i.categoryId)));

  const hasNonVeg = cartItems.some((i) => i.dietary === 'NON_VEG');
  const hasEgg = cartItems.some((i) => i.dietary === 'EGG');
  const allowedDietary = new Set<'VEG' | 'NON_VEG' | 'EGG'>(['VEG']);
  if (hasEgg || hasNonVeg) allowedDietary.add('EGG');
  if (hasNonVeg) allowedDietary.add('NON_VEG');

  // Sum co-occurrence score per candidate item
  const pairScore = new Map<string, number>();
  for (const p of pairings) {
    const a = String(p.itemA);
    const b = String(p.itemB);
    if (cartIdSet.has(a) && !cartIdSet.has(b)) {
      pairScore.set(b, (pairScore.get(b) ?? 0) + p.count);
    } else if (cartIdSet.has(b) && !cartIdSet.has(a)) {
      pairScore.set(a, (pairScore.get(a) ?? 0) + p.count);
    }
  }

  const candidates = allAvailable.filter((item) => {
    const id = String(item._id);
    if (cartIdSet.has(id)) return false;
    const dietary = (item.dietary ?? 'VEG') as 'VEG' | 'NON_VEG' | 'EGG';
    if (!allowedDietary.has(dietary)) return false;
    // Skip items with required variants/addons so 1-tap "+ Add" works directly
    if ((item.variants && item.variants.length > 0) || (item.addons && item.addons.length > 0)) return false;
    return true;
  });

  // Cold-start fallback: when a new restaurant has few/no local pairings yet,
  // use global Master Menu popularity for dishes linked via masterItemId or ean.
  const masterPopularity = new Map<string, number>();
  if (pairings.length < 5) {
    const masterIds = candidates.map((c) => c.masterItemId).filter(Boolean);
    const eans = candidates.map((c) => (c.ean || '').toUpperCase()).filter(Boolean);
    if (masterIds.length > 0 || eans.length > 0) {
      const masterDocs = await MasterMenuItem.find({
        active: true,
        $or: [
          ...(masterIds.length > 0 ? [{ _id: { $in: masterIds } }] : []),
          ...(eans.length > 0 ? [{ ean: { $in: eans } }] : [])
        ]
      })
        .select('_id ean popularityScore orderCount')
        .lean();
      for (const m of masterDocs) {
        const pop = Math.min(20, Math.round(((m.popularityScore ?? 0) + (m.orderCount ?? 0)) / 5));
        masterPopularity.set(String(m._id), pop);
        if (m.ean) masterPopularity.set(m.ean.toUpperCase(), pop);
      }
    }
  }

  const scored: SmartUpsellItem[] = candidates.map((item) => {
    const id = String(item._id);
    const coCount = pairScore.get(id) ?? 0;
    const crossCategoryBonus = !cartCategories.has(String(item.categoryId)) ? 2 : 0;
    const badgeBonus = (item.isBestseller ? 3 : 0) + (item.isChefSpecial ? 2 : 0);
    const coldStartBonus = (item.masterItemId ? masterPopularity.get(String(item.masterItemId)) : undefined)
      ?? (item.ean ? masterPopularity.get(item.ean.toUpperCase()) : undefined)
      ?? 0;
    const score = coCount * 10 + crossCategoryBonus + badgeBonus + coldStartBonus;

    return {
      id,
      name: item.name,
      pricePaise: item.pricePaise,
      dietary: (item.dietary ?? 'VEG') as 'VEG' | 'NON_VEG' | 'EGG',
      imageUrl: item.imageUrl ?? '',
      reason: coCount > 0 ? 'Frequently ordered together' : (item.isBestseller || coldStartBonus >= 4) ? 'Guest favorite' : 'Pairs well with your meal',
      score
    };
  });

  return scored
    .sort((a, b) => b.score - a.score || a.pricePaise - b.pricePaise)
    .slice(0, limit);
}
