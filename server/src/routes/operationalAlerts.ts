import { inventoryAlerts } from '../utils/inventoryAlerts.js';
import { Router } from 'express';
import { requireRoles, requireStaff } from '../middleware/auth.js';
import { Restaurant } from '../models/Restaurant.js';
import { DiningTable } from '../models/DiningTable.js';
import { Order } from '../models/Order.js';
import { ServiceRequest } from '../models/ServiceRequest.js';
import { AppError } from '../utils/errors.js';
import { alertStage, alertTimingsSchema, isCurrentVisit, preparationDue, readAlertTimings, receivesAlert, type AlertKind } from '../utils/operationalAlerts.js';

export const operationalAlertsRouter = Router();
operationalAlertsRouter.use(requireStaff);
operationalAlertsRouter.get('/', async (req, res) => {
  const { restaurantId, role } = req.staff!;
  const restaurant = await Restaurant.findById(restaurantId).select('operationalAlertTimings').lean();
  if (!restaurant) throw new AppError(404, 'NOT_FOUND', 'Restaurant not found.');
  const timings = readAlertTimings(restaurant.operationalAlertTimings);
  const now = Date.now();
  const showStock = role === 'owner' || role === 'kitchen' || req.staff!.permissions?.canManageStock || req.staff!.permissions?.canEditMenu;
  const [tables, orders, requests, stock] = await Promise.all([
    DiningTable.find({ restaurantId, active: true }).select('_id label tableType currentVisitId clearedAt needsClearing clearingNeededAt updatedAt').lean(),
    Order.find({ restaurantId, status: { $in: ['NEW', 'ACCEPTED', 'PREPARING'] } })
      .select('_id tableId visitId orderNumber status createdAt estimatedMaxMinutes').lean(),
    role === 'kitchen' ? Promise.resolve([]) : ServiceRequest.find({ restaurantId, status: 'PENDING', type: { $in: ['WAITER', 'BILL'] } })
      .select('_id tableId type createdAt').lean(),
    showStock ? inventoryAlerts(restaurantId, role === 'kitchen' ? '/dashboard/kitchen' : '/dashboard/recipes') : []
  ]);
  const byTable = new Map(tables.map(t => [String(t._id), t]));
  const alerts: { id: string; kind: AlertKind; title: string; tableLabel: string; elapsedMinutes: number; level: 'initial' | 'reminder' | 'critical'; sequence: number; path: string }[] = [];
  function add(kind: AlertKind, id: string, title: string, tableLabel: string, start: number, path: string) {
    if (!receivesAlert(role, kind)) return;
    const age = (now - start) / 60_000;
    const stage = alertStage(age, timings[kind]);
    if (!stage) return;
    alerts.push({ id: kind + ':' + id, kind, title, tableLabel, elapsedMinutes: Math.floor(age), ...stage, path });
  }
  for (const order of orders) {
    const table = byTable.get(String(order.tableId));
    if (!table || !isCurrentVisit(order, table)) continue;
    const path = role === 'kitchen' ? '/dashboard/kitchen' : '/dashboard/orders';
    if (order.status === 'NEW') {
      add('unaccepted', String(order._id), 'Order ' + order.orderNumber + ' not accepted', table.label, new Date(order.createdAt).getTime(), path);
    } else {
      // estimatedMaxMinutes already includes rush buffers; do not add them twice.
      const due = preparationDue(order.createdAt, order.estimatedMaxMinutes);
      if (due !== null) add('preparation', String(order._id), 'Order ' + order.orderNumber + ' past preparation ETA', table.label, due, path);
    }
  }
  for (const request of requests) {
    const table = byTable.get(String(request.tableId));
    if (!table || (table.clearedAt && new Date(request.createdAt).getTime() <= new Date(table.clearedAt).getTime())) continue;
    add(request.type === 'BILL' ? 'bill' : 'waiter', String(request._id), request.type === 'BILL' ? 'Bill requested' : 'Waiter requested', table.label, new Date(request.createdAt).getTime(), '/dashboard/floor-map');
  }
  for (const table of tables) {
    if (!table.needsClearing || table.tableType === 'ROOM') continue;
    const at = new Date(table.clearingNeededAt ?? table.updatedAt).getTime();
    add('clearing', String(table._id) + ':' + at, 'Table needs cleaning', table.label, at, '/dashboard/floor-map');
  }
  alerts.sort((a,b) => b.sequence - a.sequence || b.elapsedMinutes - a.elapsedMinutes || a.id.localeCompare(b.id));
  res.set('Cache-Control', 'no-store');
  res.json({ alerts: [...alerts, ...stock], timings, serverTime: now });
});
operationalAlertsRouter.patch('/settings', requireRoles('owner'), async (req, res) => {
  const parsed = alertTimingsSchema.safeParse(req.body);
  if (!parsed.success) throw new AppError(400, 'INVALID_INPUT', parsed.error.issues[0]?.message ?? 'Invalid alert timings.');
  await Restaurant.updateOne({ _id: req.staff!.restaurantId }, { $set: { operationalAlertTimings: parsed.data } });
  res.json({ timings: parsed.data });
});
