import type { Server as SocketServer } from 'socket.io';
import { MenuItem, type MenuItemDoc } from '../models/MenuItem.js';
import { AppError } from './errors.js';

export interface StockOrderLine {
  menuItemId: string;
  quantity: number;
}

export interface DecrementedStockEntry {
  menuItemId: string;
  quantity: number;
  flippedUnavailable: boolean;
}

/** Aggregate total requested quantity per menuItemId across multiple order lines. */
export function aggregateOrderQuantities(items: StockOrderLine[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const item of items) {
    totals.set(item.menuItemId, (totals.get(item.menuItemId) ?? 0) + item.quantity);
  }
  return totals;
}

/** Restore previously decremented stock entries (used on partial failure or order save rollback). */
export async function rollbackOrderStock(
  restaurantId: string | import('mongoose').Types.ObjectId,
  decremented: DecrementedStockEntry[],
  socket?: SocketServer | null
): Promise<void> {
  for (const entry of decremented) {
    const update: Record<string, unknown> = { $inc: { dailyStock: entry.quantity } };
    if (entry.flippedUnavailable) {
      update.$set = { available: true };
    }
    const restored = await MenuItem.findOneAndUpdate(
      { _id: entry.menuItemId, restaurantId, dailyStock: { $ne: null } },
      update,
      { returnDocument: 'after' }
    ).select('_id available dailyStock').lean();
    if (restored && socket) {
      socket.to(`restaurant:${restaurantId}`).emit('menu:item_updated', {
        id: String(restored._id),
        available: restored.available,
        dailyStock: restored.dailyStock
      });
    }
  }
}

/**
 * Atomically decrement dailyStock for tracked menu items in an order.
 * Items with `dailyStock === null` are unlimited and skipped.
 * When `dailyStock` reaches 0, `available` is automatically set to `false`.
 */
export async function decrementOrderStock(params: {
  restaurantId: string | import('mongoose').Types.ObjectId;
  items: StockOrderLine[];
  menuItemMap: Map<string, Pick<MenuItemDoc, '_id' | 'name'> & { dailyStock?: number | null }>;
  socket?: SocketServer | null;
}): Promise<DecrementedStockEntry[]> {
  const totals = aggregateOrderQuantities(params.items);
  const decremented: DecrementedStockEntry[] = [];
  const socketUpdates: Array<{ id: string; available: boolean; dailyStock: number | null }> = [];

  for (const [menuItemId, totalQty] of totals.entries()) {
    const menuItem = params.menuItemMap.get(menuItemId);
    if (!menuItem || menuItem.dailyStock === null || menuItem.dailyStock === undefined) {
      continue;
    }

    const updated = await MenuItem.findOneAndUpdate(
      {
        _id: menuItemId,
        restaurantId: params.restaurantId,
        available: true,
        dailyStock: { $gte: totalQty }
      },
      { $inc: { dailyStock: -totalQty } },
      { returnDocument: 'after' }
    ).select('_id name available dailyStock').lean();

    if (!updated) {
      await rollbackOrderStock(params.restaurantId, decremented, params.socket);
      const latest = await MenuItem.findOne({ _id: menuItemId, restaurantId: params.restaurantId })
        .select('name dailyStock available')
        .lean();
      const remaining = latest?.dailyStock;
      const itemName = latest?.name ?? menuItem.name;
      if (remaining === 0 || latest?.available === false) {
        throw new AppError(409, 'ITEM_UNAVAILABLE', `${itemName} just sold out. Review your cart and try again.`);
      }
      if (typeof remaining === 'number') {
        throw new AppError(409, 'INSUFFICIENT_STOCK', `Only ${remaining} left for ${itemName}. Adjust the quantity and try again.`);
      }
      throw new AppError(409, 'ITEM_UNAVAILABLE', `${itemName} is no longer available.`);
    }

    let flippedUnavailable = false;
    let finalAvailable = updated.available;
    const remainingAfter = updated.dailyStock ?? null;
    if (remainingAfter !== null && remainingAfter <= 0) {
      const zeroUpdate = await MenuItem.findOneAndUpdate(
        { _id: menuItemId, restaurantId: params.restaurantId, dailyStock: { $lte: 0 } },
        { $set: { dailyStock: 0, available: false } },
        { returnDocument: 'after' }
      ).select('_id available dailyStock').lean();
      if (zeroUpdate) {
        flippedUnavailable = true;
        finalAvailable = zeroUpdate.available;
      }
    }

    decremented.push({ menuItemId, quantity: totalQty, flippedUnavailable });
    socketUpdates.push({
      id: String(updated._id),
      available: finalAvailable,
      dailyStock: remainingAfter !== null && remainingAfter <= 0 ? 0 : remainingAfter
    });
  }

  if (params.socket) {
    for (const payload of socketUpdates) {
      params.socket.to(`restaurant:${params.restaurantId}`).emit('menu:item_updated', payload);
    }
  }

  return decremented;
}
