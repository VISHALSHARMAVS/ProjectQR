import type { OrderStatus } from '../types';

const nextOrderStatus: Partial<Record<OrderStatus, OrderStatus>> = {
  NEW: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'READY',
  READY: 'DELIVERED'
};

export function getNextDemoOrderStatus(status: OrderStatus): OrderStatus | null {
  return nextOrderStatus[status] ?? null;
}

export function calculateDemoBill(subtotalPaise: number, gstPercentage: number) {
  const safeSubtotalPaise = Math.max(0, Math.round(subtotalPaise));
  const safeGstPercentage = Math.max(0, gstPercentage);
  const includedTaxPaise = safeGstPercentage === 0
    ? 0
    : Math.round(safeSubtotalPaise * safeGstPercentage / (100 + safeGstPercentage));

  return {
    subtotalPaise: safeSubtotalPaise,
    includedTaxPaise,
    totalPaise: safeSubtotalPaise
  };
}
