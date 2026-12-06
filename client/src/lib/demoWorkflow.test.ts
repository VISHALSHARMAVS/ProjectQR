import { describe, expect, it } from 'vitest';
import { calculateDemoBill, getNextDemoOrderStatus } from './demoWorkflow';
import { initialDemoOrders } from './demoData';
import type { OrderStatus } from '../types';

describe('demo order workflow', () => {
  it('keeps menu prices tax-inclusive in the amount due', () => {
    expect(calculateDemoBill(34_000, 5)).toEqual({
      subtotalPaise: 34_000,
      includedTaxPaise: 1_619,
      totalPaise: 34_000
    });
  });

  it('moves an order through the allowed kitchen sequence only', () => {
    const path: OrderStatus[] = ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'DELIVERED'];
    path.slice(0, -1).forEach((status, index) => {
      expect(getNextDemoOrderStatus(status)).toBe(path[index + 1]);
    });
    expect(getNextDemoOrderStatus('DELIVERED')).toBeNull();
    expect(getNextDemoOrderStatus('REJECTED')).toBeNull();
  });

  it('keeps sample order totals aligned with the displayed menu prices', () => {
    expect(initialDemoOrders.every((order) => order.totalPaise === order.subtotalPaise)).toBe(true);
  });
});
