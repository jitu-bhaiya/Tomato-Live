import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Play, Plus, RefreshCw, ShieldCheck, Square } from 'lucide-react';
import {
  apiRequest,
  formatCurrency,
  formatTimeAgo,
  getAccessToken,
  type AdminOverviewData,
} from '../lib/api';
import { LiveCityMap, type MapMarker } from './LiveCityMap';

interface AdminDashboardProps {
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

type AdminTab = 'overview' | 'dispatch' | 'orders' | 'entities' | 'coupons' | 'ai';

export function AdminDashboard({ onToast }: AdminDashboardProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);

  // Coupon form
  const [couponCode, setCouponCode] = useState('');
  const [couponDesc, setCouponDesc] = useState('');
  const [couponValue, setCouponValue] = useState('75');
  const [couponMin, setCouponMin] = useState('399');

  const loadOverview = useCallback(async () => {
    try {
      const res = await apiRequest<AdminOverviewData>('/api/admin/overview');
      setData(res);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load admin overview.');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadOverview();
    const poll = setInterval(loadOverview, 5000);
    return () => clearInterval(poll);
  }, [loadOverview]);

  // Live SSE fleet stream
  useEffect(() => {
    const token = getAccessToken();
    if (!token) return;
    const es = new EventSource(`/api/admin/stream?token=${encodeURIComponent(token)}`);
    es.addEventListener('rider.location.updated', () => loadOverview());
    es.addEventListener('order.status.updated', () => loadOverview());
    es.addEventListener('delivery.offer.created', () => loadOverview());
    es.addEventListener('delivery.offer.accepted', () => loadOverview());
    return () => es.close();
  }, [loadOverview]);

  const toggleSimulation = async () => {
    if (!data) return;
    try {
      const res = await apiRequest<{ simulationActive: boolean }>('/api/admin/simulation', {
        method: 'POST',
        body: JSON.stringify({ active: !data.simulationActive }),
      });
      await loadOverview();
      onToast(
        'info',
        res.simulationActive
          ? 'Live fleet GPS driver enabled.'
          : 'Live fleet GPS driver paused.',
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not toggle simulation.');
    }
  };

  const handleRefund = async (orderId: string) => {
    try {
      await apiRequest(`/api/admin/payments/${orderId}/refund`, { method: 'POST' });
      await loadOverview();
      onToast('success', `Refund issued for order ${orderId}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Refund failed.');
    }
  };

  const handleCreateCoupon = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/coupons', {
        method: 'POST',
        body: JSON.stringify({
          code: couponCode,
          description: couponDesc,
          discountType: 'FLAT',
          discountValue: Number(couponValue),
          minOrder: Number(couponMin),
          maxDiscount: Number(couponValue),
        }),
      });
      setCouponCode('');
      setCouponDesc('');
      await loadOverview();
      onToast('success', 'Coupon created.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not create coupon.');
    }
  };

  const handleToggleCoupon = async (code: string) => {
    try {
      await apiRequest(`/api/admin/coupons/${code}/toggle`, { method: 'POST' });
      await loadOverview();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not toggle coupon.');
    }
  };

  const fleetMarkers: MapMarker[] = useMemo(() => {
    if (!data) return [];
    const restMarkers: MapMarker[] = data.restaurants.slice(0, 12).map((r) => ({
      id: r.id,
      type: 'restaurant',
      label: r.name,
      sublabel: `${r.avgPrepMinutes} min avg prep`,
      location: r.location,
    }));
    const riderMarkers: MapMarker[] = data.riders.slice(0, 30).map((r) => ({
      id: r.id,
      type:
        r.availability === 'ONLINE'
          ? 'rider_online'
          : r.availability === 'BUSY'
            ? 'rider_busy'
            : 'rider_offline',
      label: r.name,
      sublabel: `${r.availability} · ${r.activeOrderIds.length}/${r.capacity} load`,
      location: r.location,
      heading: r.heading,
    }));
    return [...restMarkers, ...riderMarkers];
  }, [data]);

  if (loading || !data) {
    return (
      <div className="max-w-7xl mx-auto px-6 py-12 animate-pulse space-y-4">
        <div className="h-10 w-64 bg-neutral-200 dark:bg-neutral-800 rounded-xl" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-neutral-200 dark:bg-neutral-800 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  const maxOrders = Math.max(1, ...data.hourly.map((h) => h.orders));
  const maxRev = Math.max(1, ...data.hourly.map((h) => h.revenue));

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-20">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-neutral-200 dark:border-neutral-800">
        <div>
          <div className="text-xs font-medium text-[#E94B3C] inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" />
            Enterprise Admin Control
          </div>
          <h1 className="font-display text-2xl font-bold mt-0.5">Platform Operations & Dispatch</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-[#191B20] overflow-x-auto">
            {(
              [
                { id: 'overview', label: 'Overview' },
                { id: 'dispatch', label: 'Live Dispatch' },
                { id: 'orders', label: 'Orders & Pay' },
                { id: 'entities', label: 'Fleet & Users' },
                { id: 'coupons', label: 'Coupons' },
                { id: 'ai', label: 'AI Ops' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                  tab === t.id
                    ? 'bg-white dark:bg-[#262932] text-[#202124] dark:text-white shadow-xs'
                    : 'text-neutral-600 dark:text-neutral-400'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={toggleSimulation}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              data.simulationActive
                ? 'bg-[#E94B3C] text-white'
                : 'border border-neutral-200 dark:border-neutral-700'
            }`}
          >
            {data.simulationActive ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {data.simulationActive ? 'Stop GPS Sim' : 'Start GPS Sim'}
          </button>
          <button
            type="button"
            onClick={loadOverview}
            aria-label="Refresh admin data"
            className="p-2 rounded-xl border border-neutral-200 dark:border-neutral-800 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 my-6">
        {(
          [
            { label: 'Total orders', value: String(data.kpis.totalOrders), targetTab: 'orders' },
            { label: 'Verified revenue', value: formatCurrency(data.kpis.revenue), targetTab: 'orders' },
            { label: 'Active riders', value: `${data.kpis.activeRiders} / ${data.riders.length}`, targetTab: 'dispatch' },
            { label: 'Pending deliveries', value: String(data.kpis.pendingDeliveries), targetTab: 'orders' },
            { label: 'Active customers', value: String(data.kpis.activeCustomers), targetTab: 'entities' },
            { label: 'Open restaurants', value: String(data.kpis.activeRestaurants), targetTab: 'entities' },
            { label: 'Avg delivery time', value: `${data.kpis.avgDeliveryMinutes} min` },
            { label: 'Cancellation rate', value: `${data.kpis.cancellationRate}%` },
          ] as Array<{ label: string; value: string; targetTab?: typeof tab }>
        ).map((kpi) => {
          const baseClass =
            'rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-4 text-left';
          if (kpi.targetTab) {
            return (
              <button
                key={kpi.label}
                type="button"
                onClick={() => setTab(kpi.targetTab!)}
                className={`${baseClass} hover:border-[#E94B3C]/60 transition-colors cursor-pointer`}
              >
                <div className="text-xs text-neutral-500 flex items-center justify-between">
                  <span>{kpi.label}</span>
                  <span className="text-[10px] text-[#E94B3C] font-medium">View →</span>
                </div>
                <div className="font-mono tabular-nums text-2xl font-bold mt-1">{kpi.value}</div>
              </button>
            );
          }
          return (
            <div key={kpi.label} className={baseClass}>
              <div className="text-xs text-neutral-500">{kpi.label}</div>
              <div className="font-mono tabular-nums text-2xl font-bold mt-1">{kpi.value}</div>
            </div>
          );
        })}
      </div>

      {/* OVERVIEW CHARTS */}
      {tab === 'overview' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6">
            <h2 className="font-display text-base font-bold mb-1">Order volume by hour</h2>
            <p className="text-xs text-neutral-500 mb-6">Peak ordering trend across city zones</p>
            <div className="h-52 flex items-end justify-between gap-2.5">
              {data.hourly.map((bucket) => {
                const hPct = Math.max(8, (bucket.orders / maxOrders) * 100);
                return (
                  <div key={bucket.label} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                    <span className="text-[10px] font-mono tabular-nums text-neutral-500">{bucket.orders}</span>
                    <div
                      className="w-full rounded-t-lg bg-[#E94B3C]/85 hover:bg-[#E94B3C] transition-colors"
                      style={{ height: `${hPct}%` }}
                    />
                    <span className="text-[10px] font-mono text-neutral-400">{bucket.label}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6">
            <h2 className="font-display text-base font-bold mb-1">Hourly revenue (INR)</h2>
            <p className="text-xs text-neutral-500 mb-6">Gross order value trajectory</p>
            <div className="h-52 flex items-end justify-between gap-2.5">
              {data.hourly.map((bucket) => {
                const hPct = Math.max(8, (bucket.revenue / maxRev) * 100);
                return (
                  <div key={bucket.label} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                    <span className="text-[10px] font-mono tabular-nums text-neutral-500">
                      {(bucket.revenue / 1000).toFixed(1)}k
                    </span>
                    <div
                      className="w-full rounded-t-lg bg-[#202124] dark:bg-[#F4F4F2]/85 transition-colors"
                      style={{ height: `${hPct}%` }}
                    />
                    <span className="text-[10px] font-mono text-neutral-400">{bucket.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* LIVE DISPATCH MONITOR */}
      {tab === 'dispatch' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8">
            <LiveCityMap
              markers={fleetMarkers}
              heightClass="h-[460px]"
              selectedId={selectedMarkerId}
              onSelectMarker={setSelectedMarkerId}
              title="City-wide live dispatch map"
            />
          </div>
          <div className="lg:col-span-4 space-y-4">
            <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-5">
              <h2 className="font-display text-base font-bold mb-3">Dispatch queue jobs</h2>
              {data.dispatchJobs.length === 0 ? (
                <p className="text-xs text-neutral-500">No dispatch jobs recorded yet.</p>
              ) : (
                <div className="space-y-2.5 max-h-48 overflow-y-auto text-xs">
                  {data.dispatchJobs.map((job) => (
                    <div key={job.orderId} className="flex items-center justify-between py-2 border-b border-neutral-100 dark:border-neutral-800 last:border-0">
                      <div>
                        <div className="font-mono font-semibold">{job.orderId}</div>
                        <div className="text-neutral-500">Attempts: {job.attempts}</div>
                      </div>
                      <span className="font-mono font-semibold">{job.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-5">
              <h2 className="font-display text-base font-bold mb-3">Recent offer log</h2>
              {data.recentOffers.length === 0 ? (
                <p className="text-xs text-neutral-500">No delivery offers dispatched yet.</p>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto text-xs">
                  {data.recentOffers.map((off) => (
                    <div key={off.id} className="flex items-center justify-between py-1.5 border-b border-neutral-100 dark:border-neutral-800 last:border-0">
                      <div className="min-w-0 pr-2">
                        <div className="font-medium truncate">{off.riderName}</div>
                        <div className="text-[11px] text-neutral-500 font-mono">{off.orderId} · {off.pickupDistanceKm} km</div>
                      </div>
                      <span className="font-mono font-semibold shrink-0">{off.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ORDERS & PAYMENTS */}
      {tab === 'orders' && (
        <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-neutral-500 border-b border-neutral-100 dark:border-neutral-800">
              <tr>
                <th className="py-2 pr-4 font-medium">Order ID</th>
                <th className="py-2 pr-4 font-medium">Customer</th>
                <th className="py-2 pr-4 font-medium">Restaurant</th>
                <th className="py-2 pr-4 font-medium">Rider</th>
                <th className="py-2 pr-4 font-medium">Status</th>
                <th className="py-2 pr-4 font-medium">Payment</th>
                <th className="py-2 pr-4 text-right font-medium">Total</th>
                <th className="py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {data.orders.map((o) => (
                <tr key={o.id} className="border-b border-neutral-100 dark:border-neutral-800/60 last:border-0">
                  <td className="py-3 pr-4 font-mono">{o.id}</td>
                  <td className="py-3 pr-4">{o.customerName}</td>
                  <td className="py-3 pr-4">{o.restaurantName}</td>
                  <td className="py-3 pr-4 text-neutral-500">{o.assignedRiderName ?? 'Unassigned'}</td>
                  <td className="py-3 pr-4 font-mono">{o.status}</td>
                  <td className="py-3 pr-4 font-mono">{o.paymentStatus}</td>
                  <td className="py-3 pr-4 text-right font-mono tabular-nums font-semibold">
                    {formatCurrency(o.total)}
                  </td>
                  <td className="py-3 text-right">
                    {o.paymentStatus === 'PAID' && (
                      <button
                        type="button"
                        onClick={() => handleRefund(o.id)}
                        className="text-[#E94B3C] font-semibold hover:underline cursor-pointer"
                      >
                        Refund
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* FLEET & USERS */}
      {tab === 'entities' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6">
            <h2 className="font-display text-base font-bold mb-4">Riders ({data.riders.length})</h2>
            <div className="space-y-2.5 text-xs">
              {data.riders.slice(0, 15).map((r) => (
                <div key={r.id} className="flex items-center justify-between py-2 border-b border-neutral-100 dark:border-neutral-800 last:border-0">
                  <div>
                    <div className="font-semibold">{r.name}</div>
                    <div className="text-neutral-500 font-mono">{r.vehicleType} · Load {r.activeOrderIds.length}/{r.capacity}</div>
                  </div>
                  <div className="text-right font-mono">
                    <div>{r.availability}</div>
                    <div className="text-[11px] text-neutral-400">{formatTimeAgo(r.lastLocationAt)}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6">
            <h2 className="font-display text-base font-bold mb-4">Restaurants ({data.restaurants.length})</h2>
            <div className="space-y-2.5 text-xs">
              {data.restaurants.slice(0, 15).map((r) => (
                <div key={r.id} className="flex items-center justify-between py-2 border-b border-neutral-100 dark:border-neutral-800 last:border-0">
                  <div>
                    <div className="font-semibold">{r.name}</div>
                    <div className="text-neutral-500">{r.cuisine.join(', ')}</div>
                  </div>
                  <div className="text-right font-mono">
                    <div>{r.isOpen ? 'OPEN' : 'CLOSED'}</div>
                    <div className="text-[11px] text-neutral-400">★ {r.rating.toFixed(1)} · {r.avgPrepMinutes}m</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* COUPONS */}
      {tab === 'coupons' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateCoupon}
            className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6 space-y-3 h-fit"
          >
            <h2 className="font-display text-base font-bold">Create promo coupon</h2>
            <input
              type="text"
              required
              value={couponCode}
              onChange={(e) => setCouponCode(e.target.value)}
              placeholder="CODE (e.g. SAVE75)"
              aria-label="Coupon code"
              className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-xs font-mono uppercase"
            />
            <input
              type="text"
              required
              value={couponDesc}
              onChange={(e) => setCouponDesc(e.target.value)}
              placeholder="Short description"
              aria-label="Coupon description"
              className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                required
                min={1}
                value={couponValue}
                onChange={(e) => setCouponValue(e.target.value)}
                aria-label="Discount value"
                placeholder="Off ₹"
                className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-xs font-mono"
              />
              <input
                type="number"
                required
                min={0}
                value={couponMin}
                onChange={(e) => setCouponMin(e.target.value)}
                aria-label="Minimum order"
                placeholder="Min ₹"
                className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-xs font-mono"
              />
            </div>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#E94B3C] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Create Coupon
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {data.coupons.map((c) => (
              <div
                key={c.code}
                className="flex items-center justify-between p-4 rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 text-xs"
              >
                <div>
                  <div className="font-mono font-bold text-sm text-[#E94B3C]">{c.code}</div>
                  <div className="text-neutral-500 mt-0.5">{c.description} · Used {c.usageCount} times</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleToggleCoupon(c.code)}
                  className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
                    c.active
                      ? 'border-emerald-200 text-emerald-700 dark:text-emerald-400'
                      : 'border-neutral-300 text-neutral-500'
                  }`}
                >
                  {c.active ? 'Active' : 'Paused'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* AI OPERATIONS */}
      {tab === 'ai' && (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-5">
              <div className="text-xs text-neutral-500">Unassigned READY orders</div>
              <div className="font-mono tabular-nums text-2xl font-bold mt-1">
                {data.unassignedReadyOrders}
              </div>
            </div>
            <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-5">
              <div className="text-xs text-neutral-500">Rider availability alert</div>
              <div className="font-display text-lg font-bold mt-1">
                {data.riderShortage ? 'Shortage detected' : 'Fleet supply nominal'}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6">
            <h2 className="font-display text-base font-bold mb-4">Delay classification insights</h2>
            {data.delayInsights.length === 0 ? (
              <p className="text-xs text-neutral-500">No active orders to classify.</p>
            ) : (
              <div className="space-y-3 text-xs">
                {data.delayInsights.map((ins) => (
                  <div key={ins.orderId} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5 border-b border-neutral-100 dark:border-neutral-800 last:border-0">
                    <div>
                      <span className="font-mono font-semibold">{ins.orderId}</span>
                      <span className="text-neutral-500"> · {ins.restaurantName} · {ins.status}</span>
                      <div className="text-neutral-600 dark:text-neutral-400 mt-1">{ins.reason}</div>
                    </div>
                    <span className="font-mono font-semibold shrink-0">
                      {ins.category} ({ins.severity})
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
