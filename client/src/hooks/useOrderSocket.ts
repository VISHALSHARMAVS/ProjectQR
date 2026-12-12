import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import type { OrderRecord } from '../types';

export function useOrderSocket(
  enabled = true,
  onNewOrder?: () => void,
  onServiceRequest?: (req: unknown) => void,
  onTableVacated?: (payload: unknown) => void,
  onOrderSettled?: (order: unknown) => void,
  onReviewAlert?: (review: unknown) => void
) {
  const queryClient = useQueryClient();
  const [connected, setConnected] = useState(false);
  const onNewOrderRef = useRef(onNewOrder);
  const onServiceRequestRef = useRef(onServiceRequest);
  const onTableVacatedRef = useRef(onTableVacated);
  const onOrderSettledRef = useRef(onOrderSettled);
  const onReviewAlertRef = useRef(onReviewAlert);
  useEffect(() => { onNewOrderRef.current = onNewOrder; }, [onNewOrder]);
  useEffect(() => { onServiceRequestRef.current = onServiceRequest; }, [onServiceRequest]);
  useEffect(() => { onTableVacatedRef.current = onTableVacated; }, [onTableVacated]);
  useEffect(() => { onOrderSettledRef.current = onOrderSettled; }, [onOrderSettled]);
  useEffect(() => { onReviewAlertRef.current = onReviewAlert; }, [onReviewAlert]);
  useEffect(() => {
    if (!enabled) return;
    const socket = io({ withCredentials: true, autoConnect: false });
    const seenEvents = new Set<string>();
    const isNewEvent = (key: string) => {
      if (seenEvents.has(key)) return false;
      seenEvents.add(key);
      if (seenEvents.size > 250) seenEvents.delete(seenEvents.values().next().value!);
      return true;
    };
    const refreshInventory = () => {
      for (const key of ['customer-menu', 'staff-menu', 'staff-menu-items', 'recipes-ingredients',
        'recipes-costing', 'recipes-ledger', 'inventory-intelligence', 'operational-alerts']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    };
    let inventoryTimer: ReturnType<typeof setTimeout> | undefined;
    socket.on('inventory:changed', () => {
      if (inventoryTimer) return;
      inventoryTimer = setTimeout(() => {
        inventoryTimer = undefined;
        refreshInventory();
      }, 200);
    });
    const sync = (): void => {
      void queryClient.invalidateQueries({ queryKey: ['customer-session'] });
      void queryClient.invalidateQueries({ queryKey: ['customer-order'] });
      void queryClient.invalidateQueries({ queryKey: ['customer-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['table-cart'] });
      void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['service-requests'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['floor-map'] });
      void queryClient.invalidateQueries({ queryKey: ['operational-alerts'] });
      void queryClient.invalidateQueries({ queryKey: ['restaurant-reviews'] });
    };
    socket.on('connection:ready', () => {
      setConnected(true);
      refreshInventory();
      sync();
    });
    const offline = () => setConnected(false);
    socket.on('disconnect', offline);
    socket.on('connect_error', offline);
    socket.on('order:new', (order: OrderRecord) => {
      if (!order?.id || !isNewEvent(`order:${order.id}`)) return;
      const receivedAt = performance.now();
      void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['floor-map'] });
      void queryClient.invalidateQueries({ queryKey: ['operational-alerts'] });
      if (import.meta.env.DEV) {
        console.debug('[Mesa] Order event to queue refresh request (ms)', Math.round(performance.now() - receivedAt));
      }
      onNewOrderRef.current?.();
    });
    socket.on('table-cart:updated', () => {
      void queryClient.invalidateQueries({ queryKey: ['table-cart'] });
    });
    socket.on('service-request:new', (payload) => {
      if (!payload?.id || !isNewEvent(`request:${payload.id}`)) return;
      void queryClient.invalidateQueries({ queryKey: ['service-requests'] });
      void queryClient.invalidateQueries({ queryKey: ['floor-map'] });
      void queryClient.invalidateQueries({ queryKey: ['operational-alerts'] });
      onServiceRequestRef.current?.(payload);
    });
    socket.on('service-request:resolved', () => {
      void queryClient.invalidateQueries({ queryKey: ['service-requests'] });
      void queryClient.invalidateQueries({ queryKey: ['floor-map'] });
      void queryClient.invalidateQueries({ queryKey: ['operational-alerts'] });
    });
    socket.on('order:status', sync);
    socket.on('order:settled', (payload) => {
      onOrderSettledRef.current?.(payload);
      sync();
    });
    socket.on('review:alert', (payload) => {
      onReviewAlertRef.current?.(payload);
      void queryClient.invalidateQueries({ queryKey: ['restaurant-reviews'] });
    });
    socket.on('table:clearing_needed', sync);
    socket.on('table:vacated', (payload) => {
      onTableVacatedRef.current?.(payload);
      sync();
    });
    socket.connect();
    return () => {
      clearTimeout(inventoryTimer);
      socket.off('disconnect', offline);
      socket.disconnect();
    };
  }, [enabled, queryClient]);
  return enabled && connected;
}
