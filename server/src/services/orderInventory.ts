import type { ClientSession, Types } from 'mongoose';
import { DiningTable } from '../models/DiningTable.js';
import { MenuItem } from '../models/MenuItem.js';
import { Order } from '../models/Order.js';
import { IngredientStockLedger, Recipe, RestaurantIngredient } from '../models/RecipeAndInventory.js';
import { Restaurant } from '../models/Restaurant.js';
import { AppError } from '../utils/errors.js';
import { withInventoryWrite } from '../utils/inventoryWrite.js';
import { cartRequirements } from '../utils/recipeEngine.js';
import { decrementOrderStock, rollbackOrderStock } from '../utils/stockControl.js';

type CheckoutOrder = InstanceType<typeof Order>;
type IngredientDebit = { restaurantIngredientId: string; quantity: number; unitCostPaise: number };
type Session = ClientSession | null;

function shortage() {
  return new AppError(409, 'INSUFFICIENT_STOCK', 'There is not enough stock for all items together. Review your cart and try again.');
}

async function planIngredients(order: CheckoutOrder, session: Session) {
  const { restaurantId, items } = order;
  const restaurant = await Restaurant.findById(restaurantId).select('inventoryMode').session(session).lean();
  const strict = restaurant?.inventoryMode === 'AUTOMATIC_STRICT';
  const ingredients: IngredientDebit[] = [];
  if (restaurant?.inventoryMode === 'MANUAL') return { strict, ingredients };
  const recipes = await Recipe.find({ restaurantId, menuItemId: { $in: items.map(i => i.menuItemId) } })
    .select('menuItemId ingredients yieldServings').session(session).lean();
  const required = cartRequirements(items, recipes);
  if (!required.size) return { strict, ingredients };
  const rows = await RestaurantIngredient.find({ restaurantId, _id: { $in: [...required.keys()] }, active: true })
    .select('currentStockQty costPerBaseUnitPaise').sort('_id').session(session).lean();
  if (strict && rows.length !== required.size) throw shortage();
  for (const row of rows) {
    const restaurantIngredientId = String(row._id);
    const needed = required.get(restaurantIngredientId)!;
    const coverage = Number((row.currentStockQty / needed).toPrecision(15));
    if (strict && coverage < 1) throw shortage();
    // Compare relative quantities so an empty balance cannot cover a small dose.
    const quantity = coverage === 1 ? row.currentStockQty : Number(needed.toPrecision(15));
    ingredients.push({ restaurantIngredientId, quantity, unitCostPaise: row.costPerBaseUnitPaise });
  }
  return { strict, ingredients };
}

async function moveIngredient(order: CheckoutOrder, line: IngredientDebit, session: Session,
  direction: 'ORDER_CONSUMPTION' | 'ORDER_ROLLBACK', strict = false) {
  const { restaurantId, _id: orderId } = order;
  const { restaurantIngredientId, quantity, unitCostPaise } = line;
  const debit = direction === 'ORDER_CONSUMPTION';
  const deltaBaseQty = debit ? -quantity : quantity;
  const updated = await RestaurantIngredient.findOneAndUpdate(
    { restaurantId, _id: restaurantIngredientId, ...(strict ? { active: true, currentStockQty: { $gte: quantity } } : {}) },
    { $inc: { currentStockQty: deltaBaseQty } },
    { session, returnDocument: 'after' }
  ).lean();
  if (!updated) throw shortage();
  try {
    await IngredientStockLedger.create([{
      restaurantId, orderId, restaurantIngredientId, type: direction, deltaBaseQty,
      balanceAfterQty: updated.currentStockQty, unitCostPaise,
      note: debit ? 'Allocated on order' : 'Released on rejection'
    }], { session });
  } catch (error) {
    if (!session) await RestaurantIngredient.updateOne({ restaurantId, _id: restaurantIngredientId },
      { $inc: { currentStockQty: -deltaBaseQty } });
    throw error;
  }
}

export async function placeOrderWithInventory(order: CheckoutOrder) {
  const { restaurantId, tableId, visitId, items } = order;
  const saveStandalone = await withInventoryWrite(String(restaurantId), async session => {
    const lines = items.map(item => ({ menuItemId: String(item.menuItemId), quantity: item.quantity }));
    const ids = new Set(lines.map(line => line.menuItemId));
    const menu = await MenuItem.find({ restaurantId, _id: { $in: [...ids] }, available: true })
      .select('name dailyStock').session(session).lean();
    if (menu.length !== ids.size) throw new AppError(409, 'ITEM_UNAVAILABLE', 'One or more items are no longer available.');
    const { strict, ingredients } = await planIngredients(order, session);
    const tracksStock = ingredients.length > 0 || menu.some(item => item.dailyStock != null);
    if (strict && tracksStock && !session) {
      throw new AppError(503, 'STOCK_TRANSACTIONS_REQUIRED',
        'Automatic Strict needs a MongoDB replica set. Ask the restaurant to check inventory settings.');
    }
    const daily = await decrementOrderStock({
      restaurantId, items: lines, menuItemMap: new Map(menu.map(item => [String(item._id), item])), session
    });
    const applied: IngredientDebit[] = [];
    const undoStandalone = async () => {
      await rollbackOrderStock(restaurantId, daily);
      for (const line of applied) {
        await RestaurantIngredient.updateOne({ restaurantId, _id: line.restaurantIngredientId },
          { $inc: { currentStockQty: line.quantity } });
      }
      if (applied.length) await IngredientStockLedger.deleteMany({ restaurantId, orderId: order._id });
    };
    try {
      const table = await DiningTable.findOneAndUpdate(
        { _id: tableId, restaurantId, active: true, ...(visitId != null ? { currentVisitId: visitId } : {}) },
        { $inc: { stateVersion: 1 }, $set: { needsClearing: false, clearingNeededAt: null } },
        { session, returnDocument: 'after' }
      );
      if (!table) throw new AppError(409, 'TABLE_VACATED', 'This table visit was closed. Please scan the table QR code again.');
      for (const line of ingredients) {
        await moveIngredient(order, line, session, 'ORDER_CONSUMPTION', strict);
        applied.push(line);
      }
      if (daily.length || ingredients.length) {
        order.set('inventorySnapshot', { daily, ingredients });
        order.inventoryState = order.status === 'NEW' ? 'RESERVED' : 'CONSUMED';
      }
      if (session) {
        await order.save({ session });
        return;
      }
      // Release the standalone stock lock before saving so another guest can
      // reclaim a stalled checkout. The unique cart claim still selects the winner.
      return async () => {
        try {
          await order.save();
        } catch (error) {
          await withInventoryWrite(String(restaurantId), undoStandalone);
          throw error;
        }
      };
    } catch (error) {
      if (!session) await undoStandalone();
      throw error;
    }
  });
  await saveStandalone?.();
}

async function settleReservation(order: CheckoutOrder, session: Session) {
  const { inventorySnapshot, restaurantId, _id: orderId } = order;
  if (!inventorySnapshot || order.inventoryState !== 'RESERVED' || order.status === 'NEW') return;
  const rejected = order.status === 'REJECTED';
  if (rejected) {
    const released = await IngredientStockLedger.find({ restaurantId, orderId, type: 'ORDER_ROLLBACK' })
      .select('restaurantIngredientId').session(session).lean();
    const done = new Set(released.map(line => String(line.restaurantIngredientId)));
    for (const line of inventorySnapshot.ingredients) {
      if (!done.has(line.restaurantIngredientId)) await moveIngredient(order, line, session, 'ORDER_ROLLBACK');
    }
    await rollbackOrderStock(restaurantId, inventorySnapshot.daily, null, session);
  }
  await Order.updateOne({ _id: orderId, restaurantId, inventoryState: 'RESERVED' },
    { $set: { inventoryState: rejected ? 'RELEASED' : 'CONSUMED' } }, { session: session ?? undefined, timestamps: false });
}

export async function updateOrderWithInventory(
  restaurantId: Types.ObjectId, update: (session: Session) => Promise<CheckoutOrder | null>
) {
  return withInventoryWrite(String(restaurantId), async session => {
    const updated = await update(session);
    if (updated) await settleReservation(updated, session);
    return updated;
  });
}

export async function recoverOrderInventory(restaurantId: Types.ObjectId, orderId: Types.ObjectId) {
  await withInventoryWrite(String(restaurantId), async session => {
    const order = await Order.findOne({ _id: orderId, restaurantId, inventoryState: 'RESERVED' }).select('+inventorySnapshot').session(session);
    if (order) await settleReservation(order, session);
  });
}

export async function recoverPendingInventory() {
  const pending = Order.find({ inventoryState: 'RESERVED', status: { $ne: 'NEW' } })
    .select('_id restaurantId').lean().cursor();
  for await (const order of pending) {
    try {
      await recoverOrderInventory(order.restaurantId, order._id);
    } catch (error) {
      console.error('[Inventory] Could not settle order', order._id, error);
    }
  }
}
