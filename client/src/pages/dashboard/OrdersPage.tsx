import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import { elapsedSince, formatTableLabel, money } from '../../lib/format';
import { playComplaintAlertChime, playKitchenChime, playPaymentSuccessChime, playWaiterCallAlert } from '../../lib/audio';
import { EmptyState, ErrorPanel, Loading, Modal, StatusPill } from '../../components/ui';
import { useOrderSocket } from '../../hooks/useOrderSocket';
import { printOrderReceipt } from '../../lib/printer';
import { useStaff } from '../../hooks/useStaff';
import { showStaffNotification, useStaffAlertAudio } from '../../hooks/useStaffAlertAudio';
import { ItemStockModal } from '../../components/ItemStockModal';
import { ManualOrderModal } from '../../components/ManualOrderModal';
import type { OrderRecord, OrderStatus } from '../../types';

interface OrderList {
  orders: OrderRecord[];
  nextCursor: string | null;
  pendingCounts: Record<string, number>;
}
interface ServiceRequestList {
  requests: ServiceRequestItem[];
  nextCursor: string | null;
  pendingCount: number;
}
interface ServiceRequestItem {
  id: string;
  type: 'WATER' | 'CUTLERY' | 'BILL' | 'WAITER';
  tableLabel: string;
  notes: string;
  createdAt: string;
}

const serviceLabels: Record<ServiceRequestItem['type'], { title: string; icon: string }> = {
  WAITER: { title: 'Call Waiter', icon: '🙋' },
  BILL: { title: 'Bill Requested', icon: '🧾' },
  WATER: { title: 'Drinking Water', icon: '💧' },
  CUTLERY: { title: 'Plates & Cutlery', icon: '🍴' }
};

const filters: { label: string; value: string }[] = [
  { label: 'Active', value: 'ACTIVE' }, { label: 'New', value: 'NEW' }, { label: 'Accepted', value: 'ACCEPTED' },
  { label: 'Preparing', value: 'PREPARING' }, { label: 'Ready', value: 'READY' }, { label: 'Delivered', value: 'DELIVERED' },
  { label: 'Rejected', value: 'REJECTED' }, { label: 'All statuses', value: '' }
];
const next: Partial<Record<OrderStatus, { status: OrderStatus; label: string }>> = {
  NEW: { status: 'ACCEPTED', label: 'Accept order' },
  ACCEPTED: { status: 'PREPARING', label: 'Start preparing' },
  PREPARING: { status: 'READY', label: 'Mark ready' },
  READY: { status: 'DELIVERED', label: 'Mark delivered' }
};

export default function OrdersPage({ kitchen = false }: { kitchen?: boolean }) {
  const queryClient = useQueryClient();
  const staff = useStaff();
  const userRole = staff.data?.user.role;
  const perms = staff.data?.user.permissions;
  const canSettleBills = userRole === 'owner' || Boolean(perms?.canSettleBills);
  const canPunchOrders = userRole === 'owner' || Boolean(perms?.canPunchOrders);
  const canManageStock = userRole === 'owner' || Boolean(perms?.canManageStock);
  const canManageReviews = userRole === 'owner' || Boolean(perms?.canManageReviews);
  const restaurant = staff.data?.restaurant;
  const restaurantName = restaurant?.name || 'Restaurant';
  const gstin = restaurant?.gstin;
  const gstPercentage = restaurant?.gstPercentage ?? 5;
  const upiId = restaurant?.upiId;
  const [punchOrderOpen, setPunchOrderOpen] = useState(false);
  const [stockModalOpen, setStockModalOpen] = useState(false);
  const [filter, setFilter] = useState('ACTIVE');
  const [now, setNow] = useState(() => Date.now());
  const [rejectionOrder, setRejectionOrder] = useState<OrderRecord | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [settlingOrder, setSettlingOrder] = useState<OrderRecord | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'UPI' | 'CARD' | 'ROOM_CHARGE' | 'OTHER'>('CASH');
  const [discountType, setDiscountType] = useState<'FLAT' | 'PERCENT'>('FLAT');
  const [discountInput, setDiscountInput] = useState('0');
  const [discountReason, setDiscountReason] = useState('');
  const [printOnSettle, setPrintOnSettle] = useState(true);
  const [settleError, setSettleError] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const audio = useStaffAlertAudio();
  const [activeAlert, setActiveAlert] = useState<ServiceRequestItem | null>(null);
  const seenOrderIdsRef = useRef<Set<string> | null>(null);
  const lastSocketAlertAtRef = useRef<number>(0);

  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 15_000); return () => window.clearInterval(timer); }, []);

  const triggerNewOrderAlert = () => {
    setNotice('New order received.');
    audio.play(playKitchenChime);
    showStaffNotification('New Mesa order', 'An order is ready to review.');
    window.setTimeout(() => setNotice(''), 6000);
  };

  const onNewOrder = () => {
    lastSocketAlertAtRef.current = Date.now();
    triggerNewOrderAlert();
  };

  const onServiceRequest = (req: unknown) => {
    const data = req as ServiceRequestItem;
    const label = formatTableLabel(data.tableLabel ?? 'Table');
    setNotice(`${label} requested assistance!`);

    audio.play(data.type === 'WAITER' || data.type === 'BILL' ? playWaiterCallAlert : playKitchenChime);

    if (data.type === 'WAITER' || data.type === 'BILL') {
      setActiveAlert(data);
    }

    showStaffNotification(`${label}: ${serviceLabels[data.type]?.title ?? 'Assistance'}`, 'Staff attention requested.');

    window.setTimeout(() => setNotice(''), 6000);
  };

  const onOrderSettled = (payload: unknown) => {
    const data = payload as { tableLabel?: string; finalPaidPaise?: number; autoConfirmed?: boolean };
    audio.play(playPaymentSuccessChime);
    setNotice(`💰 ${data.tableLabel || 'Table'} settled: ${data.autoConfirmed ? 'Auto-Confirmed UPI' : 'Paid'}`);
    window.setTimeout(() => setNotice(''), 6000);
    void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
  };

  const onReviewAlert = (payload: unknown) => {
    const data = payload as { tableLabel?: string; rating?: number; comment?: string };
    audio.play(playComplaintAlertChime);
    setNotice(`🚨 Alert: ${data.tableLabel || 'Table'} submitted ${data.rating || 1}★ feedback. Immediate recovery recommended!`);
    window.setTimeout(() => setNotice(''), 8000);
    void queryClient.invalidateQueries({ queryKey: ['restaurant-reviews'] });
  };

  const connected = useOrderSocket(Boolean(staff.data), onNewOrder, onServiceRequest, undefined, onOrderSettled, onReviewAlert);

  const query = useInfiniteQuery({
    queryKey: ['staff-orders', filter],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (filter) params.set('status', filter);
      if (pageParam) params.set('cursor', pageParam);
      return api.get<OrderList>(`/restaurant/orders?${params}`);
    },
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval: connected ? 60_000 : 5_000
  });

  // Fallback alert if a NEW order arrives via polling while Socket.IO is reconnecting
  useEffect(() => {
    const pages = query.data?.pages;
    if (!pages) return;
    const allOrders = pages.flatMap((p) => p.orders);
    if (seenOrderIdsRef.current === null) {
      seenOrderIdsRef.current = new Set(allOrders.map((o) => o.id));
      return;
    }
    const unseenNew = allOrders.some((o) => o.status === 'NEW' && !seenOrderIdsRef.current!.has(o.id));
    for (const o of allOrders) seenOrderIdsRef.current.add(o.id);
    if (unseenNew && Date.now() - lastSocketAlertAtRef.current > 3000) {
      lastSocketAlertAtRef.current = Date.now();
      triggerNewOrderAlert();
    }
  }, [query.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const serviceRequests = useInfiniteQuery({
    queryKey: ['service-requests'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => api.get<ServiceRequestList>(
      pageParam ? `/restaurant/service-requests?${new URLSearchParams({ cursor: pageParam })}` : '/restaurant/service-requests'
    ),
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval: connected ? 60_000 : 5_000
  });

  // Fallback alert if a NEW order arrives via polling while Socket.IO is reconnecting
  useEffect(() => {
    const pages = query.data?.pages;
    if (!pages) return;
    const allOrders = pages.flatMap((p) => p.orders);
    if (seenOrderIdsRef.current === null) {
      seenOrderIdsRef.current = new Set(allOrders.map((o) => o.id));
      return;
    }
    const unseenNew = allOrders.some((o) => o.status === 'NEW' && !seenOrderIdsRef.current!.has(o.id));
    for (const o of allOrders) seenOrderIdsRef.current.add(o.id);
    if (unseenNew && Date.now() - lastSocketAlertAtRef.current > 3000) {
      lastSocketAlertAtRef.current = Date.now();
      triggerNewOrderAlert();
    }
  }, [query.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const resolveRequest = useMutation({
    mutationFn: (id: string) => api.patch(`/restaurant/service-requests/${id}/resolve`, {}),
    onSuccess: async (_, id) => {
      if (activeAlert?.id === id) setActiveAlert(null);
      await queryClient.invalidateQueries({ queryKey: ['service-requests'] });
    }
  });

  const update = useMutation({
    mutationFn: ({ order, status, reason }: { order: OrderRecord; status: OrderStatus; reason?: string }) => api.patch(`/restaurant/orders/${order.id}/status`, { status, rejectionReason: reason ?? '' }),
    onSuccess: async () => { setError(''); setRejectionOrder(null); setRejectionReason(''); await queryClient.invalidateQueries({ queryKey: ['staff-orders'] }); await queryClient.invalidateQueries({ queryKey: ['dashboard'] }); },
    onError: (cause: Error) => setError(cause instanceof ApiError ? cause.message : 'The order status could not be changed.')
  });

  const vacateTableMutation = useMutation({
    mutationFn: (tableId: string) => api.post(`/tables/${encodeURIComponent(tableId)}/vacate`, {}),
    onSuccess: () => {
      setNotice('Table marked as clean and vacant. Guest session ended.');
      void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
      void queryClient.invalidateQueries({ queryKey: ['floor-map'] });
      window.setTimeout(() => setNotice(''), 4000);
    },
    onError: (cause: Error) => {
      setError(cause instanceof ApiError ? cause.message : 'Could not clear table.');
    }
  });

  const addRushMutation = useMutation({
    mutationFn: (orderId: string) =>
      api.patch<{ order: OrderRecord }>(`/restaurant/orders/${orderId}/eta`, { addMinutes: 5 }),
    onSuccess: () => {
      setNotice('Added +5 mins rush buffer to order ETA.');
      void queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
      window.setTimeout(() => setNotice(''), 3000);
    },
    onError: (cause: Error) => {
      setError(cause instanceof ApiError ? cause.message : 'Could not update ETA.');
    }
  });

  const settleMutation = useMutation({
    mutationFn: ({
      orderId,
      paymentMethod,
      discountPaise,
      discountReason
    }: {
      orderId: string;
      paymentMethod: 'CASH' | 'UPI' | 'CARD' | 'ROOM_CHARGE' | 'OTHER';
      discountPaise: number;
      discountReason: string;
    }) =>
      api.patch<{ order: OrderRecord }>(`/restaurant/orders/${orderId}/settle`, {
        paymentMethod,
        discountPaise,
        discountReason
      }),
    onSuccess: async (data) => {
      setSettleError('');
      if (printOnSettle) {
        printOrderReceipt(data.order, restaurantName, 'BILL', gstin, gstPercentage, upiId);
      }
      setSettlingOrder(null);
      setNotice(`Order ${data.order.orderNumber} successfully settled.`);
      await queryClient.invalidateQueries({ queryKey: ['staff-orders'] });
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      window.setTimeout(() => setNotice(''), 4000);
    },
    onError: (cause: Error) => setSettleError(cause instanceof ApiError ? cause.message : 'Could not settle this order.')
  });

  const reject = (): void => { if (rejectionOrder) update.mutate({ order: rejectionOrder, status: 'REJECTED', reason: rejectionReason }); };
  if (query.isLoading) return <Loading label="Loading orders…" />;
  if (!query.data) return <ErrorPanel message={query.error instanceof ApiError ? query.error.message : 'Orders could not be loaded.'} retry={() => void query.refetch()} />;
  const orders = query.data.pages.flatMap((page) => page.orders);
  const pendingCounts = query.data.pages[0]?.pendingCounts ?? {};
  const requests = serviceRequests.data?.pages.flatMap((page) => page.requests) ?? [];
  const heading = kitchen ? 'Kitchen' : 'Orders';

  return <>
    <div className="heading-row">
      <div>
        <span className="eyebrow">Live order queue</span>
        <h1>{heading}</h1>
        <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>Orders sync live across your team in real time.</p>
      </div>
      <div className="toolbar" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {!kitchen && canPunchOrders && (
          <button
            type="button"
            className="btn small"
            style={{ background: '#16a34a', borderColor: '#15803d', color: 'white', fontWeight: 700 }}
            onClick={() => setPunchOrderOpen(true)}
          >
            New manual order
          </button>
        )}
        {!kitchen && canManageReviews && (
          <Link
            to="/dashboard/reviews"
            className="btn secondary small"
            style={{ color: '#b45309', borderColor: '#fde68a' }}
            title="View customer dining feedback & complaints"
          >
            ⭐ Reviews & Alerts
          </Link>
        )}
        {canManageStock && (
          <button
            type="button"
            className="btn secondary small"
            onClick={() => setStockModalOpen(true)}
            title="Manage dish availability and daily limits"
          >
            📦 Item Stock
          </button>
        )}
        <button className="btn secondary small" onClick={() => void query.refetch()}>
          Refresh
        </button>
      </div>
    </div>

    <div className="toolbar" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
      <span className="muted" role="status">{connected ? 'Live updates on' : 'Connecting…'}</span>
      <span className="muted" role="status">
        {audio.muted ? 'Sound muted' : audio.ready ? 'Sound on' : audio.blocked ? 'Sound blocked. Alerts still appear.' : 'Sound off'}
      </span>
      {audio.ready && !audio.muted
        ? <button type="button" className="btn ghost small" onClick={audio.mute}>Mute</button>
        : <button type="button" className="btn secondary small" onClick={() => void audio.testSound()}>
          {audio.muted ? 'Unmute' : 'Enable sound'}
        </button>}
      <details>
        <summary>Alert settings</summary>
        <div className="toolbar" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="btn secondary small" onClick={() => void audio.testSound()}>Test order sound</button>
          <button type="button" className="btn secondary small" onClick={() => void audio.testWaiter()}>Test waiter sound</button>
        </div>
      </details>
    </div>

    <div className="orders-filter-bar">
      {filters.map((option) => {
        const isActive = filter === option.value;
        const count = option.value === 'ACTIVE'
          ? Object.values(pendingCounts).reduce((total, value) => total + value, 0)
          : pendingCounts[option.value];
        const isNew = option.value === 'NEW' && Boolean(count);

        return (
          <button
            key={option.value}
            type="button"
            className={`orders-filter-chip ${isActive ? 'active' : ''} ${isNew ? 'has-new' : ''}`}
            onClick={() => setFilter(option.value)}
          >
            <span>{option.label}</span>
            {count !== undefined && <span className="orders-count-badge">{count}</span>}
          </button>
        );
      })}
    </div>

    {/* High-priority full-screen modal alert for Waiter Call and Bill Request */}
    {activeAlert && (
      <div className="modal-backdrop" role="presentation" style={{ zIndex: 1100 }}>
        <section
          className="modal surface"
          role="alertdialog"
          aria-modal="true"
          aria-label="Waiter Call Alert"
          style={{
            width: 'min(440px, 94%)',
            border: '2px solid #ea580c',
            boxShadow: '0 20px 45px rgba(234, 88, 12, 0.28)'
          }}
        >
          <div style={{ textAlign: 'center', padding: '10px 0 16px' }}>
            <div
              style={{
                width: 68,
                height: 68,
                borderRadius: '50%',
                background: '#ffedd5',
                color: '#c2410c',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 34,
                margin: '0 auto 12px'
              }}
            >
              {serviceLabels[activeAlert.type]?.icon || '🔔'}
            </div>
            <span className="eyebrow" style={{ color: 'var(--orange)', letterSpacing: '0.15em', fontWeight: 800 }}>
              GUEST ASSISTANCE ALERT
            </span>
            <h2 style={{ fontSize: 30, margin: '6px 0 4px', color: 'var(--ink)', fontWeight: 800 }}>
              {formatTableLabel(activeAlert.tableLabel)}
            </h2>
            <p style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--orange)' }}>
              {serviceLabels[activeAlert.type]?.title}
            </p>
            {activeAlert.notes && (
              <div style={{ marginTop: 14, padding: '9px 13px', background: 'var(--soft-orange)', border: '1px solid var(--line)', borderRadius: 8, fontSize: 13, color: 'var(--ink)', textAlign: 'left' }}>
                <strong>Guest note:</strong> {activeAlert.notes}
              </div>
            )}
          </div>
          {resolveRequest.isError && <p className="form-error" role="alert">Could not acknowledge this request. Try again.</p>}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
            <button type="button" className="btn secondary" onClick={() => void audio.testWaiter()}>
              Replay sound
            </button>
            <button
              type="button"
              className="btn secondary"
              onClick={() => setActiveAlert(null)}
            >
              Dismiss
            </button>
            <button
              type="button"
              className="btn"
              style={{ background: 'var(--orange)', borderColor: 'transparent' }}
              disabled={resolveRequest.isPending}
              onClick={() => resolveRequest.mutate(activeAlert.id)}
            >
              {resolveRequest.isPending ? 'Marking…' : '✓ Acknowledge'}
            </button>
          </div>
        </section>
      </div>
    )}

    {serviceRequests.isError && <ErrorPanel message="Assistance requests could not be loaded." retry={() => void serviceRequests.refetch()} />}
    {requests.length > 0 && (
      <div className="surface" style={{ padding: '14px 18px', marginBottom: 16, borderLeft: '4px solid var(--orange)', background: 'var(--soft-orange)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <strong style={{ fontSize: 14, color: 'var(--orange)', display: 'flex', alignItems: 'center', gap: 6 }}>
            🔔 Table Assistance Requests ({serviceRequests.data?.pages[0]?.pendingCount ?? requests.length})
          </strong>
          <small className="muted">Live updates from guests</small>
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          {requests.map((req) => (
            <div key={req.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '9px 12px', background: 'var(--paper)', borderRadius: 8, border: '1px solid var(--line)' }}>
              <div>
                <strong>{formatTableLabel(req.tableLabel)}</strong>: <span style={{ fontWeight: 650 }}>{req.type === 'WATER' ? '💧 Drinking Water' : req.type === 'CUTLERY' ? '🍴 Extra Plates / Cutlery' : req.type === 'BILL' ? '🧾 Request Bill' : '🙋 Call Waiter'}</span>
                {req.notes && <small className="muted" style={{ display: 'block', marginTop: 2 }}>Note: {req.notes}</small>}
              </div>
              <button
                className="btn secondary small"
                disabled={resolveRequest.isPending}
                onClick={() => resolveRequest.mutate(req.id)}
              >
                ✓ Mark done
              </button>
            </div>
          ))}
        </div>
        {serviceRequests.hasNextPage && <button className="btn secondary small" disabled={serviceRequests.isFetching}
          onClick={() => void serviceRequests.fetchNextPage()}>
          {serviceRequests.isFetchingNextPage ? 'Loading…' : 'Load more requests'}
        </button>}
      </div>
    )}

    {notice && <div className="notice success" role="status" aria-live="polite" style={{ marginBottom: 14 }}>{notice}</div>}
    {error && !rejectionOrder && <div className="form-error" style={{ marginBottom: 14 }} role="alert">{error}</div>}
    {orders.length === 0 ? <section className="surface"><EmptyState
      title={filter === 'ACTIVE' ? 'No active orders' : filter === 'NEW' ? 'No new orders' : 'No orders in this view'}
      description={filter === 'ACTIVE' || filter === 'NEW' ? 'New orders will appear here.' : 'Choose another filter to see more orders.'}
      action={filter === 'ACTIVE' ? <button type="button" className="btn secondary small" onClick={() => setFilter('')}>View order history</button> : undefined}
    /></section> : <section className="order-grid">{orders.map((order) => {
      const action = next[order.status];
      const isActiveStatus = ['NEW', 'ACCEPTED', 'PREPARING'].includes(order.status);
      const currentTime = now;
      const elapsedMinutes = Math.max(0, Math.floor((currentTime - new Date(order.createdAt).getTime()) / 60_000));

      let urgencyClass = '';
      let urgencyBadge = null;
      if (isActiveStatus) {
        if (elapsedMinutes >= 20) {
          urgencyClass = 'urgency-critical';
          urgencyBadge = (
            <span className="order-urgency-tag critical">
              🔥 {elapsedMinutes}m - Critical
            </span>
          );
        } else if (elapsedMinutes >= 10) {
          urgencyClass = 'urgency-warning';
          urgencyBadge = (
            <span className="order-urgency-tag warning">
              ⚠️ {elapsedMinutes}m - Delayed
            </span>
          );
        } else {
          urgencyBadge = (
            <span className="order-urgency-tag normal">
              ⏱️ {elapsedMinutes}m
            </span>
          );
        }
      }

      return (
        <article className={`order-card surface ${urgencyClass}`} key={order.id}>
          <header>
            <div>
              <h3>{order.orderNumber}</h3>
              <span className="muted" style={{ display: 'block', marginTop: 4, fontSize: 12 }}>
                {formatTableLabel(order.table.label)} · {new Date(order.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {order.paymentStatus === 'PAID' ? (
                <span className="pill" style={{ background: '#dcfce7', color: '#15803d', fontWeight: 700, fontSize: 11, padding: '2px 8px' }}>
                  ✓ {order.autoConfirmed ? '⚡ AUTO-PAID (UPI)' : `PAID (${order.paymentMethod})`}
                </span>
              ) : order.status !== 'REJECTED' ? (
                <span className="pill" style={{ background: '#fef3c7', color: '#b45309', fontWeight: 700, fontSize: 11, padding: '2px 8px' }}>
                  UNPAID
                </span>
              ) : null}
              <StatusPill status={order.status} />
            </div>
          </header>
          <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="pill gray">{elapsedSince(order.createdAt, now)}</span>
            {isActiveStatus && order.estimatedMinMinutes && order.estimatedMaxMinutes && (
              <span className="pill green" style={{ fontSize: 11, fontWeight: 700 }}>
                ⏱️ ETA {order.estimatedMinMinutes}–{order.estimatedMaxMinutes}m
              </span>
            )}
            {urgencyBadge}
          </div>                <ul className="order-items">
                  {order.items.map((item, idx) => (
                    <li key={idx}>
                      <span>
                        <strong>{item.quantity} × {item.name}</strong>
                        {item.selectedVariant && (
                          <span className="pill" style={{ fontSize: 10, marginLeft: 6, background: '#e0e7ff', color: '#3730a3', padding: '1px 6px' }}>
                            {item.selectedVariant.name}
                          </span>
                        )}
                        {item.selectedAddons && item.selectedAddons.length > 0 && (
                          <small style={{ color: '#4b5563', display: 'block', marginTop: 1 }}>
                            + {item.selectedAddons.map((a) => a.name).join(', ')}
                          </small>
                        )}
                        {item.notes && <small style={{ display: 'block' }}>Note: {item.notes}</small>}
                      </span>
                      <span>{money(item.subtotalPaise)}</span>
                    </li>
                  ))}
                </ul>{order.notes && <div className="notice" style={{ fontSize: 12 }}><strong>Order note:</strong> {order.notes}</div>}{order.rejectionReason && <div className="form-error" style={{ fontSize: 12 }}><strong>Rejection reason:</strong> {order.rejectionReason}</div>}                <div className="total-row" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                  <div>
                    <span>Total</span>
                    {order.discountPaise && order.discountPaise > 0 ? (
                      <small style={{ color: '#b91c1c', display: 'block', fontSize: 11 }}>
                        Discount: -{money(order.discountPaise)} ({order.discountReason || 'Discount'})
                      </small>
                    ) : null}
                  </div>
                  <strong>{money(order.paymentStatus === 'PAID' ? (order.finalPaidPaise ?? order.totalPaise) : order.totalPaise)}</strong>
                </div>
                <div className="order-actions" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
                  <button
                    type="button"
                    className="btn secondary small"
                    onClick={() => printOrderReceipt(order, restaurantName, 'KOT')}
                    title="Print 80mm Kitchen Order Ticket"
                  >
                    🖨️ KOT
                  </button>
                  {isActiveStatus && (
                    <button
                      type="button"
                      className="btn secondary small"
                      disabled={addRushMutation.isPending}
                      onClick={() => addRushMutation.mutate(order.id)}
                      title="Add +5 mins kitchen rush delay to guest ETA"
                    >
                      ⏱️ +5m
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn secondary small"
                    onClick={() => printOrderReceipt(order, restaurantName, 'BILL', gstin, gstPercentage, upiId)}
                    title="Print Customer Bill Receipt (with GST Breakdown)"
                  >
                    🧾 Bill
                  </button>
                  {!kitchen && canSettleBills && order.status !== 'REJECTED' && order.paymentStatus !== 'PAID' && (
                    <button
                      type="button"
                      className="btn small"
                      style={{ background: 'var(--green)', borderColor: 'transparent', color: 'white' }}
                      onClick={() => {
                        setSettlingOrder(order);
                        setPaymentMethod('CASH');
                        setDiscountType('FLAT');
                        setDiscountInput('0');
                        setDiscountReason('');
                        setSettleError('');
                      }}
                      title="Settle bill & record tender (Cash/UPI/Card)"
                    >
                      💳 Settle
                    </button>
                  )}
                  {order.paymentStatus === 'PAID' && (
                    order.table.needsClearing ? (
                      <button
                        type="button"
                        className="btn small"
                        style={{ background: '#b45309', borderColor: '#b45309', color: 'white' }}
                        onClick={() => { if (order.table.id) vacateTableMutation.mutate(order.table.id); }}
                        disabled={vacateTableMutation.isPending}
                        title="Clear table and end customer session for new guests"
                      >
                        🧹 Clear Table
                      </button>
                    ) : (
                      <span
                        className="pill"
                        style={{ background: '#dcfce7', color: '#15803d', fontWeight: 700, fontSize: 11, padding: '4px 8px' }}
                        title="Table is clean and vacant"
                      >
                        ✓ Table Cleared
                      </span>
                    )
                  )}
                  {action && (
                    <button
                      className="btn small"
                      onClick={() => update.mutate({ order, status: action.status })}
                      disabled={update.isPending}
                    >
                      {action.label}
                    </button>
                  )}
                  {order.status === 'NEW' && (
                    <button
                      className="btn danger small"
                      onClick={() => { setRejectionOrder(order); setRejectionReason(''); setError(''); }}
                    >
                      Reject
                    </button>
                  )}
                </div>
              </article>
            );
          })}</section>}
    {query.isFetchNextPageError && <p role="alert">More orders could not be loaded. Try again.</p>}
    {query.hasNextPage && <button className="btn secondary" disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
      {query.isFetchingNextPage ? 'Loading…' : 'Load more orders'}
    </button>}
    {rejectionOrder && <Modal title="Reject this order?" onClose={() => { setRejectionOrder(null); setError(''); }}><p className="muted">Tell the customer why {rejectionOrder.orderNumber} cannot be accepted. This message will appear on their tracking page.</p><div className="field" style={{ margin: '15px 0' }}><label htmlFor="reject-reason">Reason</label><textarea className="textarea" id="reject-reason" autoFocus required minLength={2} maxLength={300} value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)} placeholder="e.g. One of the items is unavailable" /></div>{error && <div className="form-error" style={{ marginBottom: 12 }}>{error}</div>}<div className="toolbar" style={{ justifyContent: 'end' }}><button className="btn secondary" onClick={() => setRejectionOrder(null)}>Cancel</button><button className="btn danger" onClick={reject} disabled={update.isPending || rejectionReason.trim().length < 2}>{update.isPending ? 'Updating…' : 'Reject order'}</button></div></Modal>}
    {settlingOrder && (
      <Modal
        title={`Settle Order ${settlingOrder.orderNumber}`}
        onClose={() => { setSettlingOrder(null); setSettleError(''); }}
        width={480}
      >
        <div style={{ fontSize: 13, marginBottom: 14, color: 'var(--ink)' }}>
          <strong>{formatTableLabel(settlingOrder.table.label)}</strong> · Gross Total: <strong>{money(settlingOrder.totalPaise)}</strong>
        </div>

        {/* Discount Section */}
        <div style={{ padding: 12, background: 'var(--paper-elevated)', borderRadius: 10, border: '1px solid var(--line)', marginBottom: 14 }}>
          <label style={{ fontSize: 12, fontWeight: 700, display: 'block', marginBottom: 6 }}>
            Discount / Courtesy (Optional)
          </label>
          <div style={{ display: 'flex', gap: 8, marginBottom: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className={`btn small ${discountType === 'FLAT' ? '' : 'secondary'}`}
                onClick={() => setDiscountType('FLAT')}
              >
                Flat (₹)
              </button>
              <button
                type="button"
                className={`btn small ${discountType === 'PERCENT' ? '' : 'secondary'}`}
                onClick={() => setDiscountType('PERCENT')}
              >
                Percentage (%)
              </button>
            </div>
            <input
              className="input"
              type="number"
              min="0"
              max={discountType === 'PERCENT' ? 100 : settlingOrder.totalPaise / 100}
              value={discountInput}
              onChange={(e) => setDiscountInput(e.target.value)}
              placeholder={discountType === 'PERCENT' ? 'e.g. 10%' : 'e.g. ₹50'}
              style={{ flex: '1 1 100px', minWidth: 90 }}
            />
          </div>
          <input
            className="input"
            maxLength={80}
            value={discountReason}
            onChange={(e) => setDiscountReason(e.target.value)}
            placeholder="Reason (e.g. Owner courtesy / Staff discount)"
            style={{ fontSize: 12 }}
          />
        </div>

        {/* Net Payable Display */}
        {(() => {
          const val = Number(discountInput) || 0;
          const discountPaise = discountType === 'PERCENT'
            ? Math.round((settlingOrder.totalPaise * Math.min(100, Math.max(0, val))) / 100)
            : Math.min(settlingOrder.totalPaise, Math.round(val * 100));
          const netPayablePaise = Math.max(0, settlingOrder.totalPaise - discountPaise);

          return (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 14px', background: 'var(--soft-green)', borderRadius: 10, border: '1px solid var(--green)', marginBottom: 16 }}>
                <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--green)' }}>Net Amount to Collect:</span>
                <strong style={{ fontSize: 20, color: 'var(--green)' }}>{money(netPayablePaise)}</strong>
              </div>

              {/* Payment Method / Tender Selection */}
              <div className="field" style={{ marginBottom: 16 }}>
                <label style={{ fontWeight: 700, marginBottom: 8, display: 'block' }}>Choose Payment Mode (Tender)</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
                  {[
                    { id: 'CASH', label: '💵 Cash in Drawer' },
                    { id: 'UPI', label: '📱 UPI / QR Code' },
                    { id: 'CARD', label: '💳 Credit / Debit Card' },
                    { id: 'ROOM_CHARGE', label: '🏨 Charge to Room' },
                    { id: 'OTHER', label: '✨ Other / Complimentary' }
                  ].map((method) => (
                    <button
                      type="button"
                      key={method.id}
                      className={`btn ${paymentMethod === method.id ? '' : 'secondary'}`}
                      style={{ textAlign: 'left', padding: '12px 10px', fontSize: 13 }}
                      onClick={() => setPaymentMethod(method.id as 'CASH' | 'UPI' | 'CARD' | 'ROOM_CHARGE' | 'OTHER')}
                    >
                      {method.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Dynamic Instant UPI QR Preview */}
              {paymentMethod === 'UPI' && (
                <div style={{ textAlign: 'center', padding: 14, background: 'var(--soft-green)', borderRadius: 12, border: '1px solid var(--green)', marginBottom: 16 }}>
                  <span style={{ fontSize: 11, fontWeight: 800, color: 'var(--green)', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                    Instant UPI QR Code (GPay / PhonePe / Paytm)
                  </span>
                  {upiId ? (
                    <>
                      <img
                        src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&margin=6&data=${encodeURIComponent(`upi://pay?pa=${upiId}&pn=${encodeURIComponent(restaurantName)}&am=${(netPayablePaise / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(settlingOrder.orderNumber)}`)}`}
                        alt="UPI QR Code"
                        style={{ width: 140, height: 140, display: 'block', margin: '10px auto', borderRadius: 8, background: '#ffffff', padding: 6, boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }}
                      />
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>
                        UPI VPA: {upiId}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--green)', marginTop: 2 }}>
                        Customer scans this QR code to transfer exactly <strong>{money(netPayablePaise)}</strong> directly to your bank account.
                      </div>
                    </>
                  ) : (
                    <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--muted)' }}>
                      To show an automated dynamic QR code here, add your restaurant's UPI ID in <strong>Settings ➔ UPI Payments</strong>.
                    </p>
                  )}
                </div>
              )}

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, marginBottom: 14, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={printOnSettle}
                  onChange={(e) => setPrintOnSettle(e.target.checked)}
                />
                <span>Print paid bill receipt immediately on 80mm thermal roll</span>
              </label>

              {settleError && <div className="form-error" style={{ marginBottom: 12 }}>{settleError}</div>}

              <div className="toolbar" style={{ justifyContent: 'end' }}>
                <button className="btn secondary" onClick={() => { setSettlingOrder(null); setSettleError(''); }}>
                  Cancel
                </button>
                <button
                  className="btn"
                  disabled={settleMutation.isPending}
                  onClick={() => {
                    settleMutation.mutate({
                      orderId: settlingOrder.id,
                      paymentMethod,
                      discountPaise,
                      discountReason
                    });
                  }}
                >
                  {settleMutation.isPending ? 'Settling…' : `Confirm Payment · ${money(netPayablePaise)}`}
                </button>
              </div>
            </>
          );
        })()}
      </Modal>
    )}

    {/* Manual Waiter Punch-in Modal */}
    {punchOrderOpen && (
      <ManualOrderModal
        onClose={() => setPunchOrderOpen(false)}
        onOrderCreated={(order) => {
          setNotice(`Order ${order.orderNumber} successfully sent to kitchen!`);
          window.setTimeout(() => setNotice(''), 4000);
        }}
      />
    )}

    {/* Kitchen Stock & Item Availability Modal */}
    {stockModalOpen && (
      <ItemStockModal
        onClose={() => setStockModalOpen(false)}
      />
    )}
  </>;
}
