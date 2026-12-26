import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  ChefHat,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiRequest,
  formatCurrency,
  formatTimeAgo,
  type MenuItem,
  type Order,
  type PublicUser,
  type Restaurant,
} from '../lib/api';

interface RestaurantDashboardProps {
  user: PublicUser;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

type RestTab = 'overview' | 'orders' | 'menu' | 'settings';

export function RestaurantDashboard({ user, onToast }: RestaurantDashboardProps) {
  const restaurantId = user.restaurantId ?? 'rest_spice_route';
  const [tab, setTab] = useState<RestTab>('orders');
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [analytics, setAnalytics] = useState({
    totalOrders: 0,
    todayRevenue: 0,
    pendingOrders: 0,
    preparingOrders: 0,
    readyOrders: 0,
    completedOrders: 0,
    avgPrepMinutes: 18,
  });
  const [orderFilter, setOrderFilter] = useState<'ALL' | 'PLACED' | 'ACCEPTED' | 'READY' | 'DELIVERED'>('ALL');
  const [prepTimes, setPrepTimes] = useState<Record<string, number>>({});

  // Menu add form
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('Signature Curries');
  const [newPrice, setNewPrice] = useState('320');
  const [newDesc, setNewDesc] = useState('');
  const [newIsVeg, setNewIsVeg] = useState(true);

  // Settings form
  const [settingsName, setSettingsName] = useState('');
  const [settingsHours, setSettingsHours] = useState('');
  const [settingsRadius, setSettingsRadius] = useState(7);
  const [settingsPrep, setSettingsPrep] = useState(18);
  const [settingsOpen, setSettingsOpen] = useState(true);

  const loadData = useCallback(async () => {
    try {
      const [detailRes, ordersRes, analyticsRes] = await Promise.all([
        apiRequest<{ restaurant: Restaurant; menu: MenuItem[] }>(`/api/restaurants/${restaurantId}`),
        apiRequest<{ orders: Order[] }>('/api/orders'),
        apiRequest<typeof analytics>(`/api/restaurants/${restaurantId}/analytics`),
      ]);
      setRestaurant(detailRes.restaurant);
      setMenu(detailRes.menu);
      setOrders(ordersRes.orders);
      setAnalytics(analyticsRes);

      setSettingsName(detailRes.restaurant.name);
      setSettingsHours(detailRes.restaurant.openingHours);
      setSettingsRadius(detailRes.restaurant.deliveryRadiusKm);
      setSettingsPrep(detailRes.restaurant.avgPrepMinutes);
      setSettingsOpen(detailRes.restaurant.isOpen);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to load restaurant data.');
    }
  }, [restaurantId, onToast]);

  useEffect(() => {
    loadData();
    const timer = setInterval(loadData, 6000);
    return () => clearInterval(timer);
  }, [loadData]);

  const handleOrderTransition = async (orderId: string, status: 'ACCEPTED' | 'READY' | 'CANCELLED') => {
    try {
      await apiRequest(`/api/orders/${orderId}/status`, {
        method: 'POST',
        body: JSON.stringify({
          status,
          prepTimeMinutes: prepTimes[orderId] ?? restaurant?.avgPrepMinutes ?? 18,
        }),
      });
      await loadData();
      onToast(
        'success',
        status === 'READY'
          ? `Order ${orderId} marked READY. Dispatching nearest available rider.`
          : `Order ${orderId} updated to ${status}.`,
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not update order status.');
    }
  };

  const handleAddMenuItem = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/api/restaurants/${restaurantId}/menu`, {
        method: 'POST',
        body: JSON.stringify({
          name: newName,
          category: newCategory,
          description: newDesc,
          price: Number(newPrice),
          isVeg: newIsVeg,
        }),
      });
      setNewName('');
      setNewDesc('');
      await loadData();
      onToast('success', `Added "${newName}" to menu.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add menu item.');
    }
  };

  const handleToggleItemAvailability = async (item: MenuItem) => {
    try {
      await apiRequest(`/api/menu/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isAvailable: !item.isAvailable }),
      });
      await loadData();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not toggle availability.');
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    try {
      await apiRequest(`/api/menu/${itemId}`, { method: 'DELETE' });
      await loadData();
      onToast('info', 'Menu item removed.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not delete item.');
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/api/restaurants/${restaurantId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: settingsName,
          openingHours: settingsHours,
          deliveryRadiusKm: Number(settingsRadius),
          avgPrepMinutes: Number(settingsPrep),
          isOpen: settingsOpen,
        }),
      });
      await loadData();
      onToast('success', 'Restaurant settings saved.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save settings.');
    }
  };

  const visibleOrders = orders.filter((o) => orderFilter === 'ALL' || o.status === orderFilter);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-20">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-neutral-200 dark:border-neutral-800">
        <div>
          <div className="text-xs font-medium text-[#E94B3C] inline-flex items-center gap-1.5">
            <ChefHat className="w-3.5 h-3.5" />
            Restaurant Partner Console
          </div>
          <h1 className="font-display text-2xl font-bold mt-0.5">
            {restaurant?.name ?? 'Loading kitchen...'}
          </h1>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-[#191B20]">
            {(
              [
                { id: 'overview', label: 'Overview' },
                { id: 'orders', label: 'Orders' },
                { id: 'menu', label: 'Menu' },
                { id: 'settings', label: 'Settings' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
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
            onClick={loadData}
            aria-label="Refresh kitchen data"
            className="p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer shrink-0"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4 my-6">
        {[
          { label: 'Total orders', value: String(analytics.totalOrders) },
          { label: "Today's revenue", value: formatCurrency(analytics.todayRevenue) },
          { label: 'New / Pending', value: String(analytics.pendingOrders) },
          { label: 'Preparing', value: String(analytics.preparingOrders) },
          { label: 'Ready for pickup', value: String(analytics.readyOrders) },
          { label: 'Avg prep time', value: `${analytics.avgPrepMinutes} min` },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-4"
          >
            <div className="text-xs text-neutral-500 dark:text-neutral-400">{kpi.label}</div>
            <div className="font-mono tabular-nums text-xl font-bold mt-1">{kpi.value}</div>
          </div>
        ))}
      </div>

      {/* OVERVIEW */}
      {tab === 'overview' && (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6">
            <h2 className="font-display text-lg font-bold mb-4">Active kitchen queue</h2>
            <div className="space-y-3">
              {orders.filter((o) => ['PLACED', 'ACCEPTED', 'READY'].includes(o.status)).length === 0 ? (
                <p className="text-xs text-neutral-500">All orders are currently completed.</p>
              ) : (
                orders
                  .filter((o) => ['PLACED', 'ACCEPTED', 'READY'].includes(o.status))
                  .map((o) => (
                    <div key={o.id} className="flex items-center justify-between py-2.5 border-b border-neutral-100 dark:border-neutral-800 last:border-0 text-xs">
                      <div>
                        <span className="font-mono font-semibold">{o.id}</span>
                        <span className="text-neutral-500"> · {o.status} · {o.items.length} item(s)</span>
                      </div>
                      <span className="font-mono tabular-nums font-semibold">{formatCurrency(o.total)}</span>
                    </div>
                  ))
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6">
            <h2 className="font-display text-lg font-bold mb-4">Menu availability</h2>
            <div className="space-y-2.5 text-xs">
              {menu.slice(0, 6).map((m) => (
                <div key={m.id} className="flex items-center justify-between py-2 border-b border-neutral-100 dark:border-neutral-800 last:border-0">
                  <span className="font-medium">{m.name}</span>
                  <span className={m.isAvailable ? 'text-emerald-600 font-semibold' : 'text-neutral-400'}>
                    {m.isAvailable ? 'Available' : 'Paused'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ORDERS */}
      {tab === 'orders' && (
        <div>
          <div className="flex items-center gap-1.5 mb-5 overflow-x-auto">
            {(['ALL', 'PLACED', 'ACCEPTED', 'READY', 'DELIVERED'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setOrderFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap cursor-pointer ${
                  orderFilter === st
                    ? 'bg-[#202124] dark:bg-[#F4F4F2] text-white dark:text-[#111214] border-[#202124] dark:border-[#F4F4F2]'
                    : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400'
                }`}
              >
                {st === 'ALL' ? 'All orders' : st === 'PLACED' ? 'New' : st === 'ACCEPTED' ? 'Preparing' : st.charAt(0) + st.slice(1).toLowerCase()}
              </button>
            ))}
          </div>

          {visibleOrders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700 p-12 text-center text-sm text-neutral-500">
              No orders in this status.
            </div>
          ) : (
            <div className="space-y-4">
              {visibleOrders.map((order) => (
                <div
                  key={order.id}
                  className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-5"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="text-xs text-neutral-500 flex flex-wrap items-center gap-1.5">
                        <span className="font-mono font-semibold text-[#202124] dark:text-white">{order.id}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-neutral-700 dark:text-neutral-300">{order.restaurantName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{order.status.replace('_', ' ')}</span>
                        <span aria-hidden="true">·</span>
                        <span>Payment: {order.paymentStatus}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatTimeAgo(order.placedAt)}</span>
                      </div>
                      <div className="text-sm font-semibold">
                        {order.customerName} — {order.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                      </div>
                      {order.specialInstructions && (
                        <div className="text-xs text-amber-700 dark:text-amber-300">
                          Note: {order.specialInstructions}
                        </div>
                      )}
                      {order.assignedRiderName && (
                        <div className="text-xs text-emerald-700 dark:text-emerald-400">
                          Assigned rider: {order.assignedRiderName}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <span className="font-mono tabular-nums text-base font-bold mr-2">
                        {formatCurrency(order.total)}
                      </span>

                      {order.status === 'PLACED' && (
                        <>
                          <select
                            aria-label={`Prep time for ${order.id}`}
                            value={prepTimes[order.id] ?? restaurant?.avgPrepMinutes ?? 18}
                            onChange={(e) => setPrepTimes((p) => ({ ...p, [order.id]: Number(e.target.value) }))}
                            className="px-2.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-xs font-mono"
                          >
                            <option value={12}>12 min</option>
                            <option value={18}>18 min</option>
                            <option value={25}>25 min</option>
                            <option value={35}>35 min</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => handleOrderTransition(order.id, 'ACCEPTED')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Accept
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOrderTransition(order.id, 'CANCELLED')}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-[#E94B3C] hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        </>
                      )}

                      {order.status === 'ACCEPTED' && (
                        <button
                          type="button"
                          onClick={() => handleOrderTransition(order.id, 'READY')}
                          className="px-4 py-2 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] text-white text-xs font-semibold cursor-pointer"
                        >
                          Mark as READY & Dispatch
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MENU MANAGEMENT */}
      {tab === 'menu' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAddMenuItem}
            className="lg:col-span-4 rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6 space-y-3.5 h-fit"
          >
            <h2 className="font-display text-lg font-bold">Add menu item</h2>
            <div>
              <label htmlFor="m-name" className="block text-xs text-neutral-500 mb-1">Dish name</label>
              <input
                id="m-name"
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Tandoori Malai Tikka"
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="m-cat" className="block text-xs text-neutral-500 mb-1">Category</label>
                <input
                  id="m-cat"
                  type="text"
                  required
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm"
                />
              </div>
              <div>
                <label htmlFor="m-price" className="block text-xs text-neutral-500 mb-1">Price (₹)</label>
                <input
                  id="m-price"
                  type="number"
                  required
                  min={1}
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm font-mono"
                />
              </div>
            </div>
            <div>
              <label htmlFor="m-desc" className="block text-xs text-neutral-500 mb-1">Description</label>
              <textarea
                id="m-desc"
                rows={2}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm"
              />
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={newIsVeg} onChange={(e) => setNewIsVeg(e.target.checked)} />
              Vegetarian dish
            </label>
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add Dish
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {menu.map((item) => (
              <div
                key={item.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800"
              >
                <div>
                  <div className="text-[11px] text-neutral-500">
                    {item.category} · {item.isVeg ? 'Veg' : 'Non-veg'}
                  </div>
                  <div className="text-sm font-bold mt-0.5">{item.name}</div>
                  <div className="text-xs font-mono tabular-nums text-[#E94B3C] mt-0.5">
                    {formatCurrency(item.price)}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleItemAvailability(item)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                      item.isAvailable
                        ? 'border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-400'
                        : 'border-neutral-300 dark:border-neutral-700 text-neutral-500'
                    }`}
                  >
                    {item.isAvailable ? 'Available' : 'Paused'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteItem(item.id)}
                    aria-label={`Delete ${item.name}`}
                    className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-500 hover:text-[#E94B3C] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SETTINGS */}
      {tab === 'settings' && (
        <form
          onSubmit={handleSaveSettings}
          className="max-w-xl rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6 space-y-4"
        >
          <h2 className="font-display text-lg font-bold">Business settings</h2>
          <div>
            <label htmlFor="s-name" className="block text-xs text-neutral-500 mb-1">Restaurant name</label>
            <input
              id="s-name"
              type="text"
              required
              value={settingsName}
              onChange={(e) => setSettingsName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm"
            />
          </div>
          <div>
            <label htmlFor="s-hours" className="block text-xs text-neutral-500 mb-1">Opening hours</label>
            <input
              id="s-hours"
              type="text"
              value={settingsHours}
              onChange={(e) => setSettingsHours(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="s-radius" className="block text-xs text-neutral-500 mb-1">Delivery radius (km)</label>
              <input
                id="s-radius"
                type="number"
                min={1}
                max={25}
                value={settingsRadius}
                onChange={(e) => setSettingsRadius(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="s-prep" className="block text-xs text-neutral-500 mb-1">Avg prep time (min)</label>
              <input
                id="s-prep"
                type="number"
                min={5}
                max={90}
                value={settingsPrep}
                onChange={(e) => setSettingsPrep(Number(e.target.value))}
                className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm font-mono"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={settingsOpen} onChange={(e) => setSettingsOpen(e.target.checked)} />
            Accepting live customer orders
          </label>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] text-white text-xs font-semibold cursor-pointer"
          >
            Save Settings
          </button>
        </form>
      )}
    </div>
  );
}
