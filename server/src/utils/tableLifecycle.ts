import type { Server as SocketServer } from 'socket.io';
import type { Types } from 'mongoose';
import { DiningTable, type DiningTableDoc } from '../models/DiningTable.js';
import { Order, type OrderDoc } from '../models/Order.js';

export interface TableClearingEligibility {
  eligible: boolean;
  reason?: 'NO_COMPLETED_ORDERS' | 'ACTIVE_ORDER_IN_PROGRESS' | 'UNPAID_ORDER';
}

export function buildCurrentVisitOrderFilter(
  restaurantId: string | Types.ObjectId,
  table: Pick<DiningTableDoc, '_id' | 'currentVisitId' | 'clearedAt'>
): Record<string, unknown> {
  const baseFilter: Record<string, unknown> = {
    restaurantId,
    tableId: table._id,
    status: { $ne: 'REJECTED' }
  };

  if (table.currentVisitId) {
    const legacyFilter: Record<string, unknown> = {
      $or: [{ visitId: null }, { visitId: '' }, { visitId: { $exists: false } }]
    };
    if (table.clearedAt) {
      legacyFilter.createdAt = { $gt: table.clearedAt };
    }
    baseFilter.$or = [{ visitId: table.currentVisitId }, legacyFilter];
    return baseFilter;
  }

  if (table.clearedAt) {
    baseFilter.createdAt = { $gt: table.clearedAt };
  }
  return baseFilter;
}

export async function evaluateTableClearingEligibility(
  restaurantId: string | Types.ObjectId,
  table: Pick<DiningTableDoc, '_id' | 'currentVisitId' | 'clearedAt'>
): Promise<TableClearingEligibility> {
  const orders = await Order.find(buildCurrentVisitOrderFilter(restaurantId, table))
    .select('status paymentStatus')
    .lean();

  if (orders.length === 0) {
    return { eligible: false, reason: 'NO_COMPLETED_ORDERS' };
  }
  if (orders.some((ord) => ord.status !== 'DELIVERED')) {
    return { eligible: false, reason: 'ACTIVE_ORDER_IN_PROGRESS' };
  }
  if (orders.some((ord) => ord.paymentStatus !== 'PAID')) {
    return { eligible: false, reason: 'UNPAID_ORDER' };
  }
  return { eligible: true };
}

export async function tryMarkTableForClearing(
  order: Pick<OrderDoc, 'restaurantId' | 'tableId' | 'status' | 'paymentStatus'>,
  at: Date,
  orderSocket: SocketServer | null
): Promise<boolean> {
  if (order.status !== 'DELIVERED' && order.status !== 'REJECTED') return false;
  if (order.status === 'DELIVERED' && order.paymentStatus !== 'PAID') return false;

  const table = await DiningTable.findOne({
    _id: order.tableId,
    restaurantId: order.restaurantId
  })
    .select('_id label currentVisitId clearedAt needsClearing stateVersion')
    .lean() as (Pick<DiningTableDoc, '_id' | 'label' | 'currentVisitId' | 'clearedAt' | 'needsClearing' | 'stateVersion'> | null);

  if (!table || table.needsClearing) return false;

  const eligibility = await evaluateTableClearingEligibility(order.restaurantId, table);
  if (!eligibility.eligible) return false;

  const casFilter: Record<string, unknown> = {
    _id: table._id,
    restaurantId: order.restaurantId,
    needsClearing: { $ne: true }
  };
  if (table.currentVisitId !== undefined) {
    casFilter.currentVisitId = table.currentVisitId;
  }
  if (typeof table.stateVersion === 'number') {
    casFilter.stateVersion = table.stateVersion;
  } else {
    casFilter.$or = [{ stateVersion: 0 }, { stateVersion: { $exists: false } }];
  }

  const updatedTable = await DiningTable.findOneAndUpdate(
    casFilter,
    {
      $set: { needsClearing: true, clearingNeededAt: at },
      $inc: { stateVersion: 1 }
    },
    { returnDocument: 'after' }
  ).select('_id label');

  if (!updatedTable) return false;

  orderSocket?.to(`restaurant:${order.restaurantId}`).emit('table:clearing_needed', {
    tableId: String(updatedTable._id),
    tableLabel: updatedTable.label,
    needsClearing: true
  });
  return true;
}
