import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bike, Navigation, RefreshCw } from 'lucide-react';
import {
  apiRequest,
  formatCurrency,
  formatTimeAgo,
  type Order,
  type PublicUser,
  type RiderOfferView,
  type RiderProfile,
} from '../lib/api';
import { LiveCityMap, type MapMarker } from './LiveCityMap';

interface RiderDashboardProps {
  user: PublicUser;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function RiderDashboard({ user, onToast }: RiderDashboardProps) {
  const riderId = user.riderId ?? 'rider_rohan';
  const [rider, setRider] = useState<RiderProfile | null>(null);
  const [activeOrders, setActiveOrders] = useState<Order[]>([]);
  const [completedHistory, setCompletedHistory] = useState<Order[]>([]);
  const [offers, setOffers] = useState<RiderOfferView[]>([]);
  const [gpsEnabled, setGpsEnabled] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());
  const gpsTimerRef = useRef<number | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [profileRes, offersRes] = await Promise.all([
        apiRequest<{ rider: RiderProfile; activeOrders: Order[]; completedHistory: Order[] }>(
          `/api/riders/${riderId}/profile`,
        ),
        apiRequest<{ offers: RiderOfferView[] }>(`/api/riders/${riderId}/offers`),
      ]);
      setRider(profileRes.rider);
      setActiveOrders(profileRes.activeOrders);
      setCompletedHistory(profileRes.completedHistory);
      setOffers(offersRes.offers);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load rider profile.');
    }
  }, [riderId, onToast]);

  useEffect(() => {
    loadAll();
    const poll = setInterval(loadAll, 4000);
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [loadAll]);

  // Real-time SSE for instant delivery offer push
  useEffect(() => {
    const es = new EventSource(`/api/riders/${riderId}/stream`);
    es.addEventListener('delivery.offer.created', () => loadAll());
    es.addEventListener('delivery.offer.accepted', () => loadAll());
    es.addEventListener('delivery.offer.expired', () => loadAll());
    return () => es.close();
  }, [riderId, loadAll]);

  // Device Geolocation push every 5s when enabled and online
  useEffect(() => {
    if (gpsTimerRef.current) {
      window.clearInterval(gpsTimerRef.current);
      gpsTimerRef.current = null;
    }
    if (!gpsEnabled || rider?.availability === 'OFFLINE') return;

    const pushPosition = () => {
      if (!navigator.geolocation) return;
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          apiRequest(`/api/riders/${riderId}/location`, {
            method: 'POST',
            body: JSON.stringify({
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
            }),
          }).catch(() => {});
        },
        () => {},
        { enableHighAccuracy: true, timeout: 4000 },
      );
    };
    pushPosition();
    gpsTimerRef.current = window.setInterval(pushPosition, 5000);
    return () => {
      if (gpsTimerRef.current) window.clearInterval(gpsTimerRef.current);
    };
  }, [gpsEnabled, rider?.availability, riderId]);

  const toggleAvailability = async () => {
    if (!rider) return;
    const next = rider.availability === 'OFFLINE' ? 'ONLINE' : 'OFFLINE';
    try {
      await apiRequest(`/api/riders/${riderId}/availability`, {
        method: 'POST',
        body: JSON.stringify({ availability: next }),
      });
      if (next === 'OFFLINE') setGpsEnabled(false);
      await loadAll();
      onToast('success', `You are now ${next.toLowerCase()}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not change status.');
    }
  };

  const handleOfferResponse = async (offerId: string, action: 'accept' | 'decline') => {
    try {
      await apiRequest(`/api/riders/${riderId}/offers/${offerId}/${action}`, {
        method: 'POST',
      });
      await loadAll();
      onToast('success', action === 'accept' ? 'Delivery accepted!' : 'Offer declined.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : `Could not ${action} offer.`);
      await loadAll();
    }
  };

  const handleOrderStep = async (orderId: string, status: 'PICKED_UP' | 'DELIVERED') => {
    try {
      await apiRequest(`/api/orders/${orderId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      await loadAll();
      onToast('success', status === 'PICKED_UP' ? 'Pickup confirmed.' : 'Delivery completed!');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update delivery status.');
    }
  };

  const sendLocationStep = async () => {
    if (!rider) return;
    const targetOrder = activeOrders[0];
    const targetLoc = targetOrder?.deliveryLocation ?? { lat: 26.2389, lng: 73.0285 };
    const nextLat = rider.location.lat + (targetLoc.lat - rider.location.lat) * 0.35;
    const nextLng = rider.location.lng + (targetLoc.lng - rider.location.lng) * 0.35;
    try {
      await apiRequest(`/api/riders/${riderId}/location`, {
        method: 'POST',
        body: JSON.stringify({
          lat: Number(nextLat.toFixed(6)),
          lng: Number(nextLng.toFixed(6)),
        }),
      });
      await loadAll();
      onToast('info', 'GPS location ping broadcasted.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to send location.');
    }
  };

  const acceptanceRate =
    rider && rider.totalOffers > 0
      ? Math.round((rider.acceptedOffers / rider.totalOffers) * 100)
      : 100;

  const mapMarkers: MapMarker[] = useMemo(() => {
    if (!rider) return [];
    const list: MapMarker[] = [
      {
        id: rider.id,
        type: rider.availability === 'ONLINE' ? 'rider_online' : rider.availability === 'BUSY' ? 'rider_busy' : 'rider_offline',
        label: rider.name,
        sublabel: `${rider.vehicleType} · ${rider.availability}`,
        location: rider.location,
        heading: rider.heading,
      },
    ];
    activeOrders.forEach((order) => {
      list.push({
        id: `drop_${order.id}`,
        type: 'customer',
        label: order.customerName,
        sublabel: order.deliveryAddress,
        location: order.deliveryLocation,
      });
    });
    return list;
  }, [rider, activeOrders]);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 pb-20">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-neutral-200 dark:border-neutral-800">
        <div>
          <div className="text-xs font-medium text-[#E94B3C] inline-flex items-center gap-1.5">
            <Bike className="w-3.5 h-3.5" />
            Rider Delivery Console
          </div>
          <h1 className="font-display text-2xl font-bold mt-0.5">{rider?.name ?? 'Rider'}</h1>
          {rider && (
            <div className="text-xs text-neutral-500 mt-0.5">
              {rider.vehicleType} · {rider.vehicleNumber} · Status: {rider.availability}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleAvailability}
            className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
              rider?.availability === 'OFFLINE'
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-[#202124] dark:bg-[#F4F4F2] text-white dark:text-[#111214]'
            }`}
          >
            {rider?.availability === 'OFFLINE' ? 'Go Online' : 'Go Offline'}
          </button>
          <button
            type="button"
            disabled={rider?.availability === 'OFFLINE'}
            onClick={() => setGpsEnabled((g) => !g)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-semibold disabled:opacity-40 cursor-pointer ${
              gpsEnabled
                ? 'border-emerald-300 text-emerald-700 dark:text-emerald-400'
                : 'border-neutral-200 dark:border-neutral-700'
            }`}
          >
            <Navigation className="w-3.5 h-3.5" />
            {gpsEnabled ? 'GPS Active (5s)' : 'Enable Device GPS'}
          </button>
          <button
            type="button"
            onClick={loadAll}
            aria-label="Refresh rider dashboard"
            className="p-2 rounded-xl border border-neutral-200 dark:border-neutral-800 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 my-6">
        <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-4">
          <div className="text-xs text-neutral-500">Capacity</div>
          <div className="font-mono tabular-nums text-xl font-bold mt-1">
            {rider ? `${rider.activeOrderIds.length}/${rider.capacity}` : '—'}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-4">
          <div className="text-xs text-neutral-500">Today earnings</div>
          <div className="font-mono tabular-nums text-xl font-bold mt-1 text-emerald-600">
            {rider ? formatCurrency(rider.earningsToday) : '—'}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-4">
          <div className="text-xs text-neutral-500">Weekly earnings</div>
          <div className="font-mono tabular-nums text-xl font-bold mt-1">
            {rider ? formatCurrency(rider.earningsWeek) : '—'}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-4">
          <div className="text-xs text-neutral-500">Completed</div>
          <div className="font-mono tabular-nums text-xl font-bold mt-1">
            {rider?.completedDeliveries ?? 0}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-4">
          <div className="text-xs text-neutral-500">Acceptance</div>
          <div className="font-mono tabular-nums text-xl font-bold mt-1">{acceptanceRate}%</div>
        </div>
      </div>

      {/* Delivery Offers with 30s countdown */}
      <section className="mb-8">
        <h2 className="font-display text-lg font-bold mb-3">
          Incoming delivery offers ({offers.length})
        </h2>
        {offers.length === 0 ? (
          rider?.availability === 'OFFLINE' ? (
            <div className="rounded-2xl border border-amber-300 dark:border-amber-700/70 bg-amber-50/70 dark:bg-amber-950/30 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="text-xs text-amber-900 dark:text-amber-200">
                <div className="font-semibold text-sm mb-0.5">You are currently OFFLINE</div>
                Offline riders do not receive delivery offers. Tap <strong>Go Online</strong> to start receiving nearby orders marked READY.
              </div>
              <button
                type="button"
                onClick={toggleAvailability}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shrink-0 cursor-pointer"
              >
                Go Online
              </button>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700 p-6 text-center text-xs text-neutral-500">
              No active offers right now. Orders are dispatched here only after a restaurant marks them <strong>READY</strong> — offers go to the nearest online rider first and roll over every 30s.
            </div>
          )
        ) : (
          <div className="space-y-3">
            {offers.map((offer) => {
              const secondsLeft = Math.max(
                0,
                Math.ceil((new Date(offer.expiresAt).getTime() - nowMs) / 1000),
              );
              return (
                <div
                  key={offer.offer_id}
                  className="rounded-2xl bg-white dark:bg-[#16181C] border border-[#E94B3C]/40 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div>
                    <div className="text-xs text-neutral-500">
                      <span className="font-mono">{offer.order_id}</span>
                      <span aria-hidden="true"> · </span>
                      <span>Pickup {offer.pickupDistanceKm} km</span>
                      <span aria-hidden="true"> · </span>
                      <span>Drop {offer.deliveryDistanceKm} km</span>
                      {(offer as { batched?: boolean }).batched && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                            Batched route
                          </span>
                        </>
                      )}
                    </div>
                    <div className="font-display text-base font-bold mt-1">{offer.restaurantName}</div>
                    <div className="mt-1 text-xs font-mono tabular-nums">
                      Est. payout: <span className="text-emerald-600 font-bold">{formatCurrency(offer.estimatedEarnings)}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="text-[#E94B3C] font-bold">{secondsLeft}s remaining</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleOfferResponse(offer.offer_id, 'accept')}
                      className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => handleOfferResponse(offer.offer_id, 'decline')}
                      className="px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold cursor-pointer"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Delivery & Map */}
      <section className="grid lg:grid-cols-12 gap-6 mb-8">
        <div className="lg:col-span-7">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-lg font-bold">Live navigation</h2>
            {rider && rider.availability !== 'OFFLINE' && (
              <button
                type="button"
                onClick={sendLocationStep}
                className="text-xs font-semibold text-[#E94B3C] hover:underline cursor-pointer"
              >
                Ping GPS update
              </button>
            )}
          </div>
          <LiveCityMap
            markers={mapMarkers}
            route={
              rider && activeOrders[0]
                ? [rider.location, activeOrders[0].deliveryLocation]
                : undefined
            }
            heightClass="h-[320px]"
            title="Rider active delivery map"
          />
        </div>

        <div className="lg:col-span-5 space-y-3">
          <h2 className="font-display text-lg font-bold mb-3">Active deliveries ({activeOrders.length})</h2>
          {activeOrders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700 p-8 text-center text-xs text-neutral-500">
              No active deliveries assigned.
            </div>
          ) : (
            activeOrders.map((order) => (
              <div
                key={order.id}
                className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-5 space-y-3"
              >
                <div className="text-xs text-neutral-500">
                  <span className="font-mono">{order.id}</span> · {order.status.replace('_', ' ')}
                </div>
                <div className="text-sm font-bold">{order.restaurantName}</div>
                <div className="text-xs text-neutral-600 dark:text-neutral-400">
                  Drop: {order.deliveryAddress}
                </div>
                <div className="flex gap-2 pt-1">
                  {order.status === 'READY' && (
                    <button
                      type="button"
                      onClick={() => handleOrderStep(order.id, 'PICKED_UP')}
                      className="flex-1 py-2.5 rounded-xl bg-[#FF9F43] text-[#202124] text-xs font-bold cursor-pointer"
                    >
                      Confirm Pickup
                    </button>
                  )}
                  {order.status === 'PICKED_UP' && (
                    <button
                      type="button"
                      onClick={() => handleOrderStep(order.id, 'DELIVERED')}
                      className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      Confirm Delivered
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Recent History */}
      <section className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6">
        <h2 className="font-display text-lg font-bold mb-4">Delivery history</h2>
        {completedHistory.length === 0 ? (
          <p className="text-xs text-neutral-500">No completed deliveries yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="text-neutral-500 border-b border-neutral-100 dark:border-neutral-800">
                <tr>
                  <th className="py-2 pr-4 font-medium">Order</th>
                  <th className="py-2 pr-4 font-medium">Restaurant</th>
                  <th className="py-2 pr-4 font-medium">Delivered</th>
                  <th className="py-2 text-right font-medium">Est. Payout</th>
                </tr>
              </thead>
              <tbody>
                {completedHistory.map((o) => (
                  <tr key={o.id} className="border-b border-neutral-100 dark:border-neutral-800/60 last:border-0">
                    <td className="py-2.5 pr-4 font-mono">{o.id}</td>
                    <td className="py-2.5 pr-4">{o.restaurantName}</td>
                    <td className="py-2.5 pr-4 text-neutral-500">{formatTimeAgo(o.deliveredAt ?? o.updatedAt)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-emerald-600">
                      {formatCurrency(45 + o.total * 0.06)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
