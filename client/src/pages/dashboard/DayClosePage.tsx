import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../lib/api';
import { formatTableLabel, money } from '../../lib/format';
import { EmptyState, ErrorPanel, Loading } from '../../components/ui';
import { printOrderReceipt, printZReport } from '../../lib/printer';
import { useStaff } from '../../hooks/useStaff';
import type { DayCloseReport, OrderRecord } from '../../types';

export default function DayClosePage() {
  const staff = useStaff();
  const queryClient = useQueryClient();
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [exportingTally, setExportingTally] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [drawerType, setDrawerType] = useState<'OPENING_FLOAT' | 'PAY_IN' | 'PAY_OUT' | 'SAFE_DROP'>('PAY_OUT');
  const [drawerRupees, setDrawerRupees] = useState('');
  const [drawerReason, setDrawerReason] = useState('');

  const cashMovementMutation = useMutation({
    mutationFn: (payload: { date: string; type: 'OPENING_FLOAT' | 'PAY_IN' | 'PAY_OUT' | 'SAFE_DROP'; amountPaise: number; reason: string }) =>
      api.post('/restaurant/day-close/cash-movements', payload),
    onSuccess: () => {
      setDrawerRupees('');
      setDrawerReason('');
      void queryClient.invalidateQueries({ queryKey: ['day-close-report', selectedDate] });
    }
  });

  const query = useQuery({
    queryKey: ['day-close-report', selectedDate],
    queryFn: () => api.get<{ report: DayCloseReport }>(`/restaurant/day-close?date=${selectedDate}`),
    refetchInterval: 30_000
  });

  const setOffsetDate = (days: number) => {
    const cur = new Date(selectedDate);
    cur.setDate(cur.getDate() + days);
    setSelectedDate(cur.toISOString().slice(0, 10));
  };

  if (query.isLoading) return <Loading label="Calculating daily register metrics…" />;
  if (query.error || !query.data) {
    return (
      <ErrorPanel
        message={query.error instanceof ApiError ? query.error.message : 'Daily register report could not be loaded.'}
        retry={() => void query.refetch()}
      />
    );
  }

  const { report } = query.data;
  const isToday = selectedDate === new Date().toISOString().slice(0, 10);
  const restaurantName = staff.data?.restaurant?.name || report.restaurantName || 'Restaurant';

  const downloadTallyXml = async () => {
    setExportError(null);
    setExportingTally(true);
    try {
      const response = await fetch(`/api/restaurant/day-close/tally-xml?date=${encodeURIComponent(selectedDate)}`, {
        credentials: 'include'
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: { message?: string } };
        throw new Error(body.error?.message ?? 'Could not export Tally XML.');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `mesa-tally-${selectedDate}.xml`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Could not export Tally XML.');
    } finally {
      setExportingTally(false);
    }
  };

  return (
    <>
      <div className="heading-row" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div>
          <span className="eyebrow">Daily Register Audit & Reconciliation</span>
          <h1>Day Close / Z-Report</h1>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
            Reconcile physical cash drawer, digital UPI, and card payments against settled orders for the day.
          </p>
        </div>
        <div className="toolbar" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn secondary small"
              onClick={() => setOffsetDate(-1)}
              title="Previous Day"
            >
              ← Prev
            </button>
            <input
              type="date"
              className="input"
              style={{ width: 130, padding: '6px 8px', fontSize: 13 }}
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
            />
            <button
              type="button"
              className={`btn small ${isToday ? 'ghost' : 'secondary'}`}
              onClick={() => setSelectedDate(new Date().toISOString().slice(0, 10))}
              disabled={isToday}
            >
              Today
            </button>
            <button
              type="button"
              className="btn secondary small"
              onClick={() => setOffsetDate(1)}
              title="Next Day"
            >
              Next →
            </button>
          </div>
          <button
            type="button"
            className="btn secondary small"
            onClick={() => void downloadTallyXml()}
            disabled={exportingTally || report.netSalesPaise <= 0}
            title={
              report.netSalesPaise <= 0
                ? 'No paid sales to export for this date'
                : 'Download TallyPrime XML Sales Voucher for Gateway of Tally → Import Data → Vouchers'
            }
          >
            {exportingTally ? 'Exporting…' : '📥 Export Tally XML'}
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => printZReport(report)}
            title="Print 80mm Cashier Day-Close Z-Report slip"
          >
            🖨️ Print 80mm Z-Report
          </button>
        </div>
      </div>

      {exportError && (
        <div className="notice" style={{ marginTop: 12, borderColor: '#dc2626', color: '#991b1b', background: '#fef2f2' }}>
          {exportError}
        </div>
      )}

      {/* Primary Financial Reconciliation Cards */}
      <section className="stat-grid" style={{ marginTop: 20 }}>
        <article className="stat-card surface">
          <div className="eyebrow">Net Revenue Collected</div>
          <div className="stat-value" style={{ color: 'var(--green)' }}>{money(report.netSalesPaise)}</div>
          <div className="stat-caption">
            Gross: {money(report.grossSalesPaise)} · Discounts: -{money(report.totalDiscountsPaise)}
          </div>
        </article>

        <article className="stat-card surface" style={{ borderLeft: '4px solid #16a34a' }}>
          <div className="eyebrow">💵 Cash in Drawer</div>
          <div className="stat-value">{money(report.tenders.cashPaise)}</div>
          <div className="stat-caption">Physical notes and coins to balance in register</div>
        </article>

        <article className="stat-card surface" style={{ borderLeft: '4px solid #2563eb' }}>
          <div className="eyebrow">📱 UPI / QR Digital</div>
          <div className="stat-value">{money(report.tenders.upiPaise)}</div>
          <div className="stat-caption">PhonePe, GPay, Paytm soundbox bank credits</div>
        </article>

        <article className="stat-card surface" style={{ borderLeft: '4px solid #9333ea' }}>
          <div className="eyebrow">💳 Card Swipes</div>
          <div className="stat-value">{money(report.tenders.cardPaise)}</div>
          <div className="stat-caption">Debit/Credit POS card terminal settlement slips</div>
        </article>

        {(report.tenders.roomChargePaise ?? 0) > 0 && (
          <article className="stat-card surface" style={{ borderLeft: '4px solid #0284c7' }}>
            <div className="eyebrow">🏨 Charged to Room</div>
            <div className="stat-value">{money(report.tenders.roomChargePaise ?? 0)}</div>
            <div className="stat-caption">Room-service &amp; dine-in bills posted to hotel room folios</div>
          </article>
        )}
      </section>

      {/* Shift Cash Drawer Control */}
      <section className="surface" style={{ padding: 18, marginTop: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
          <div>
            <h3 style={{ fontSize: 16, margin: 0 }}>💵 Shift Cash Drawer Control</h3>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>
              Track opening float, petty cash pay-outs (ice/milk/supplies), pay-ins, and safe drops.
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div className="eyebrow">Expected Cash in Drawer</div>
            <strong style={{ fontSize: 20, color: 'var(--green)' }}>
              {money(report.cashDrawer?.expectedDrawerCashPaise ?? report.tenders.cashPaise)}
            </strong>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10, marginBottom: 14, fontSize: 13 }}>
          <div style={{ padding: 10, borderRadius: 8, background: 'var(--paper-elevated)', border: '1px solid var(--line)' }}>
            <div className="muted" style={{ fontSize: 11 }}>Opening Float</div>
            <strong>{money(report.cashDrawer?.openingFloatPaise ?? 0)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: 'var(--paper-elevated)', border: '1px solid var(--line)' }}>
            <div className="muted" style={{ fontSize: 11 }}>+ Cash Sales</div>
            <strong>{money(report.tenders.cashPaise)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: 'var(--paper-elevated)', border: '1px solid var(--line)' }}>
            <div className="muted" style={{ fontSize: 11 }}>+ Pay-Ins</div>
            <strong>{money(report.cashDrawer?.payInPaise ?? 0)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: 'var(--paper-elevated)', border: '1px solid var(--line)' }}>
            <div className="muted" style={{ fontSize: 11 }}>- Pay-Outs</div>
            <strong style={{ color: '#b91c1c' }}>{money(report.cashDrawer?.payOutPaise ?? 0)}</strong>
          </div>
          <div style={{ padding: 10, borderRadius: 8, background: 'var(--paper-elevated)', border: '1px solid var(--line)' }}>
            <div className="muted" style={{ fontSize: 11 }}>- Safe Drops</div>
            <strong>{money(report.cashDrawer?.safeDropPaise ?? 0)}</strong>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const rupees = Number(drawerRupees);
            if (!Number.isFinite(rupees) || rupees <= 0 || drawerReason.trim().length < 2) return;
            cashMovementMutation.mutate({
              date: selectedDate,
              type: drawerType,
              amountPaise: Math.round(rupees * 100),
              reason: drawerReason.trim()
            });
          }}
          style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}
        >
          <select
            className="input"
            style={{ width: 150, padding: '6px 8px', fontSize: 13 }}
            value={drawerType}
            onChange={(e) => setDrawerType(e.target.value as 'OPENING_FLOAT' | 'PAY_IN' | 'PAY_OUT' | 'SAFE_DROP')}
          >
            <option value="OPENING_FLOAT">Opening Float</option>
            <option value="PAY_OUT">Pay-Out (Expense)</option>
            <option value="PAY_IN">Pay-In (Cash Added)</option>
            <option value="SAFE_DROP">Safe Drop</option>
          </select>
          <input
            type="number"
            min="1"
            step="0.01"
            className="input"
            style={{ width: 110, padding: '6px 8px', fontSize: 13 }}
            placeholder="Amount ₹"
            value={drawerRupees}
            onChange={(e) => setDrawerRupees(e.target.value)}
            required
          />
          <input
            type="text"
            className="input"
            style={{ flex: 1, minWidth: 180, padding: '6px 8px', fontSize: 13 }}
            placeholder="Reason (e.g. Opening till float, Ice & milk purchase)"
            value={drawerReason}
            onChange={(e) => setDrawerReason(e.target.value)}
            minLength={2}
            maxLength={200}
            required
          />
          <button type="submit" className="btn secondary small" disabled={cashMovementMutation.isPending}>
            {cashMovementMutation.isPending ? 'Saving…' : '+ Record Cash Entry'}
          </button>
        </form>

        {(report.cashMovements?.length ?? 0) > 0 && (
          <div style={{ marginTop: 12, display: 'grid', gap: 6, fontSize: 12 }}>
            {report.cashMovements!.map((m) => (
              <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 8px', borderRadius: 6, border: '1px solid var(--line)' }}>
                <span>
                  <strong>{m.type.replace('_', ' ')}</strong> · {m.reason} <span className="muted">({m.recordedByName})</span>
                </span>
                <strong>{money(m.amountPaise)}</strong>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Tax Audit & Operational Stats Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(290px, 100%), 1fr))', gap: 16, marginTop: 20 }}>
        {/* Tax Audit Breakdown */}
        <section className="surface" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ fontSize: 16, margin: 0 }}>🧾 GST Tax Breakdown</h3>
            <span className="pill gray" style={{ fontSize: 11 }}>Rate: {report.gstPercentage}%</span>
          </div>
          {report.gstin ? (
            <div style={{ fontSize: 12, color: 'var(--muted)', marginBottom: 12 }}>
              Restaurant GSTIN: <strong style={{ color: 'var(--ink)' }}>{report.gstin}</strong>
            </div>
          ) : null}

          <div style={{ display: 'grid', gap: 8, fontSize: 13 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 6, borderBottom: '1px solid var(--line)' }}>
              <span className="muted">Net Taxable Subtotal</span>
              <strong>{money(report.taxableAmountPaise)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="muted">CGST ({(report.gstPercentage / 2).toFixed(1)}%)</span>
              <span>{money(report.cgstPaise)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="muted">SGST ({(report.gstPercentage / 2).toFixed(1)}%)</span>
              <span>{money(report.sgstPaise)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 8, borderTop: '1px solid var(--line)', fontWeight: 700, fontSize: 14 }}>
              <span>Total Tax Collected</span>
              <span style={{ color: 'var(--ink)' }}>{money(report.cgstPaise + report.sgstPaise)}</span>
            </div>
          </div>
        </section>

        {/* Operational Statistics */}
        <section className="surface" style={{ padding: 18 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ fontSize: 16, margin: 0 }}>📊 Operations & Volume</h3>
            <span className="pill gray" style={{ fontSize: 11 }}>Date: {report.date}</span>
          </div>

          <div style={{ display: 'grid', gap: 8, fontSize: 13 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 6, borderBottom: '1px solid var(--line)' }}>
              <span className="muted">Total Settled / Paid Orders</span>
              <strong style={{ color: '#15803d' }}>{report.orderCounts.paidOrders} orders</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="muted">Average Ticket Value (AOV)</span>
              <strong>{money(report.orderCounts.averageOrderValuePaise)}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="muted">Total Dishes / Portions Sold</span>
              <span>{report.orderCounts.totalItemsSold} items</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span className="muted">Void / Rejected Orders</span>
              <span style={{ color: report.orderCounts.rejectedOrders > 0 ? '#b91c1c' : 'inherit' }}>
                {report.orderCounts.rejectedOrders}
              </span>
            </div>
            {report.orderCounts.unpaidOrders > 0 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 8, borderTop: '1px solid var(--line)', color: '#b45309', fontWeight: 600 }}>
                <span>⚠ Open / Unpaid Tables</span>
                <span>{report.orderCounts.unpaidOrders} ({money(report.tenders.unpaidPaise)})</span>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Void / Rejected Orders Audit */}
      {(report.voidedOrders?.length ?? 0) > 0 && (
        <section style={{ marginTop: 28 }}>
          <div className="heading-row" style={{ marginBottom: 10 }}>
            <div>
              <span className="eyebrow">Loss Prevention</span>
              <h2>🚫 Void / Rejected Orders Audit ({report.voidedOrders!.length})</h2>
            </div>
          </div>
          <div className="surface table-wrap" style={{ padding: '4px 0' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Order #</th>
                  <th>Table</th>
                  <th>Voided By</th>
                  <th>Reason</th>
                  <th>Time</th>
                  <th style={{ textAlign: 'right' }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {report.voidedOrders!.map((v) => (
                  <tr key={v.id}>
                    <td><strong>{v.orderNumber}</strong></td>
                    <td>{formatTableLabel(v.tableLabel)}</td>
                    <td>{v.rejectedByName}</td>
                    <td className="muted">{v.rejectionReason}</td>
                    <td className="muted" style={{ fontSize: 12 }}>
                      {new Date(v.rejectedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td style={{ textAlign: 'right', color: '#b91c1c', fontWeight: 600 }}>{money(v.totalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Transaction Register Table */}
      <div className="heading-row" style={{ marginTop: 32, marginBottom: 12 }}>
        <div>
          <span className="eyebrow">Order Ledger</span>
          <h2>All Transactions ({report.settledOrders.length})</h2>
        </div>
      </div>

      <section className="surface table-wrap" style={{ padding: '4px 0' }}>
        {report.settledOrders.length === 0 ? (
          <EmptyState
            title="No transactions for this date"
            description="Orders settled on this date will appear in the register ledger."
          />
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Order #</th>
                <th>Time</th>
                <th>Table</th>
                <th>Status / Mode</th>
                <th style={{ textAlign: 'right' }}>Gross</th>
                <th style={{ textAlign: 'right' }}>Discount</th>
                <th style={{ textAlign: 'right' }}>Net Paid</th>
                <th style={{ textAlign: 'right' }}>Receipt</th>
              </tr>
            </thead>
            <tbody>
              {report.settledOrders.map((order) => {
                const timeStr = order.settledAt
                  ? new Date(order.settledAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  : new Date(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

                return (
                  <tr key={order.id}>
                    <td><strong>{order.orderNumber}</strong></td>
                    <td className="muted" style={{ fontSize: 12 }}>{timeStr}</td>
                    <td>{formatTableLabel(order.tableLabel)}</td>
                    <td>
                      {order.paymentStatus === 'PAID' ? (
                        <span className="pill green" style={{ fontSize: 11 }}>
                          ✓ {order.paymentMethod || 'PAID'}
                        </span>
                      ) : (
                        <span className="pill yellow" style={{ fontSize: 11 }}>
                          UNPAID
                        </span>
                      )}
                    </td>
                    <td style={{ textAlign: 'right' }}>{money(order.totalPaise)}</td>
                    <td style={{ textAlign: 'right', color: order.discountPaise > 0 ? '#b91c1c' : 'inherit' }}>
                      {order.discountPaise > 0 ? `-${money(order.discountPaise)}` : '—'}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>
                      {money(order.finalPaidPaise)}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() => {
                          const orderRecord: OrderRecord = {
                            id: order.id,
                            orderNumber: order.orderNumber,
                            table: { label: order.tableLabel },
                            items: [],
                            status: 'DELIVERED',
                            statusHistory: [],
                            subtotalPaise: order.totalPaise,
                            totalPaise: order.totalPaise,
                            paymentStatus: order.paymentStatus as 'PAID' | 'UNPAID',
                            paymentMethod: order.paymentMethod,
                            discountPaise: order.discountPaise,
                            finalPaidPaise: order.finalPaidPaise,
                            settledAt: order.settledAt,
                            notes: '',
                            rejectionReason: '',
                            createdAt: order.createdAt,
                            updatedAt: order.settledAt || order.createdAt
                          };
                          printOrderReceipt(orderRecord, restaurantName, 'BILL', report.gstin, report.gstPercentage);
                        }}
                        title="Reprint Bill Receipt"
                      >
                        🧾 Bill
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
