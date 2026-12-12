import { z } from 'zod';

const timing = z.tuple([z.number().int().min(0).max(120), z.number().int().min(1).max(180), z.number().int().min(2).max(240)])
  .refine(([first, reminder, escalation]) => first < reminder && reminder < escalation, 'Use increasing alert timings.');
export const alertTimingsSchema = z.object({
  unaccepted: timing, preparation: timing, waiter: timing, bill: timing, clearing: timing
}).strict().refine((v) => v.unaccepted[0] >= 1, 'Unaccepted order reminder must start at one minute or later.');
export type AlertTimings = z.infer<typeof alertTimingsSchema>;
export type AlertKind = keyof AlertTimings;
export const DEFAULT_ALERT_TIMINGS: AlertTimings = {
  unaccepted: [2, 4, 5], preparation: [0, 5, 10], waiter: [0, 2, 5], bill: [0, 2, 5], clearing: [0, 5, 8]
};
export function readAlertTimings(value: unknown): AlertTimings {
  const result = alertTimingsSchema.safeParse(value);
  return result.success ? result.data : DEFAULT_ALERT_TIMINGS;
}
export function alertStage(ageMinutes: number, [first, reminder, escalation]: AlertTimings[AlertKind]) {
  if (!Number.isFinite(ageMinutes) || ageMinutes < first) return null;
  if (ageMinutes >= escalation) return { level: 'critical' as const, sequence: 3 + Math.floor((ageMinutes - escalation) / 5) };
  if (ageMinutes >= reminder) return { level: 'reminder' as const, sequence: 2 };
  return { level: 'initial' as const, sequence: 1 };
}
export function preparationDue(createdAt: Date, estimatedMaxMinutes: number | null | undefined): number | null {
  if (!estimatedMaxMinutes || !Number.isFinite(estimatedMaxMinutes)) return null;
  return new Date(createdAt).getTime() + estimatedMaxMinutes * 60_000;
}
export function isCurrentVisit(order: { visitId?: string | null; createdAt: Date }, table: { currentVisitId?: string | null; clearedAt?: Date | null }): boolean {
  if (order.visitId && table.currentVisitId) return order.visitId === table.currentVisitId;
  return !table.clearedAt || new Date(order.createdAt).getTime() > new Date(table.clearedAt).getTime();
}
export function receivesAlert(role: string, kind: AlertKind): boolean {
  if (role === 'owner' || role === 'manager' || role === 'staff') return true;
  if (kind === 'preparation' || kind === 'unaccepted') return role === 'kitchen' || role === 'cashier';
  return role === 'waiter' || role === 'cashier';
}
