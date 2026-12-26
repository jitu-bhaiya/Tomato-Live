import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Check,
  ChefHat,
  ImagePlus,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  ShoppingBag,
  Trash2,
  Upload,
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
import {
  DEFAULT_DISH_IMAGE_URL,
  PRESET_DISH_IMAGES,
  sanitizeMenuImageUrl,
} from '../../shared/media';

interface RestaurantDashboardProps {
  user: PublicUser;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
  onCatalogChange?: () => void;
}

type RestTab = 'overview' | 'orders' | 'menu' | 'settings';

interface DraftOrderItem {
  menuItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
}

interface ImagePickerProps {
  value: string;
  onChange: (nextUrl: string) => void;
  onUploadFile: (file: File) => Promise<void>;
  uploading: boolean;
  inputId: string;
}

function DishImagePicker({
  value,
  onChange,
  onUploadFile,
  uploading,
  inputId,
}: ImagePickerProps) {
  const previewSrc = sanitizeMenuImageUrl(value) ?? DEFAULT_DISH_IMAGE_URL;

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await onUploadFile(file);
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <label htmlFor={inputId} className="block text-xs text-neutral-500">
          Dish image
        </label>
        <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 hover:border-[#E94B3C] hover:text-[#E94B3C] cursor-pointer transition-colors">
          <Upload className="w-3 h-3" />
          {uploading ? 'Uploading...' : 'Upload photo'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            disabled={uploading}
            onChange={handleFileChange}
          />
        </label>
      </div>

      <div className="flex items-center gap-3">
        <div className="w-16 h-16 rounded-xl overflow-hidden shrink-0 border border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center">
          <img
            src={previewSrc}
            alt="Dish preview"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src = DEFAULT_DISH_IMAGE_URL;
            }}
            className="w-full h-full object-cover"
          />
        </div>
        <div className="flex-1 min-w-0">
          <input
            id={inputId}
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="Paste image URL (https://...) or pick below"
            className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-xs"
          />
          <p className="text-[11px] text-neutral-500 mt-1">
            Upload PNG/JPG/WebP (max 2 MB), paste URL, or choose a quick photo.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {PRESET_DISH_IMAGES.map((preset) => {
          const selected = value === preset.url;
          return (
            <button
              key={preset.url}
              type="button"
              title={preset.label}
              aria-label={`Use ${preset.label} photo`}
              aria-pressed={selected}
              onClick={() => onChange(preset.url)}
              className={`relative w-11 h-11 rounded-lg overflow-hidden border-2 transition-all cursor-pointer shrink-0 ${
                selected
                  ? 'border-[#E94B3C] ring-2 ring-[#E94B3C]/25'
                  : 'border-transparent hover:border-neutral-400 dark:hover:border-neutral-600'
              }`}
            >
              <img
                src={preset.url}
                alt={preset.label}
                className="w-full h-full object-cover"
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function RestaurantDashboard({
  user,
  onToast,
  onCatalogChange,
}: RestaurantDashboardProps) {
  const restaurantId = user.restaurantId ?? 'rest_spice_route';
  const [tab, setTab] = useState<RestTab>('orders');
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [menusByRestaurant, setMenusByRestaurant] = useState<Record<string, MenuItem[]>>({});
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

  // Order item editor state (Orders tab)
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [draftOrderItems, setDraftOrderItems] = useState<DraftOrderItem[]>([]);
  const [savingOrderItems, setSavingOrderItems] = useState(false);
  const [orderMenuSearch, setOrderMenuSearch] = useState('');

  // Menu add form
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('Signature Curries');
  const [newPrice, setNewPrice] = useState('320');
  const [newDesc, setNewDesc] = useState('');
  const [newIsVeg, setNewIsVeg] = useState(true);
  const [newImageUrl, setNewImageUrl] = useState(DEFAULT_DISH_IMAGE_URL);
  const [uploadingNewImage, setUploadingNewImage] = useState(false);

  // Menu inline edit state
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editIsVeg, setEditIsVeg] = useState(true);
  const [editImageUrl, setEditImageUrl] = useState('');
  const [uploadingEditImage, setUploadingEditImage] = useState(false);
  const [savingItemEdit, setSavingItemEdit] = useState(false);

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
      setMenusByRestaurant((prev) => ({ ...prev, [restaurantId]: detailRes.menu }));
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

  const ensureMenuLoadedForRestaurant = async (restId: string) => {
    if (menusByRestaurant[restId]) return;
    try {
      const res = await apiRequest<{ restaurant: Restaurant; menu: MenuItem[] }>(
        `/api/restaurants/${restId}`,
      );
      setMenusByRestaurant((prev) => ({ ...prev, [restId]: res.menu }));
    } catch {
      onToast('error', 'Could not load restaurant menu items.');
    }
  };

  const uploadDishImage = async (
    file: File,
    onDone: (url: string) => void,
    setBusy: (busy: boolean) => void,
  ) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      onToast('error', 'Please choose a PNG, JPEG, or WebP image file.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      onToast('error', 'Image must be 2 MB or smaller.');
      return;
    }
    setBusy(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Failed to read image file.'));
        reader.readAsDataURL(file);
      });
      const res = await apiRequest<{ url: string }>('/api/uploads/image', {
        method: 'POST',
        body: JSON.stringify({ dataUrl }),
      });
      onDone(res.url);
      onToast('success', 'Dish photo uploaded.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not upload image.');
    } finally {
      setBusy(false);
    }
  };

  const handleOrderTransition = async (orderId: string, status: 'ACCEPTED' | 'READY' | 'CANCELLED') => {
    try {
      await apiRequest(`/api/orders/${orderId}/status`, {
        method: 'POST',
        body: JSON.stringify({
          status,
          prepTimeMinutes: prepTimes[orderId] ?? restaurant?.avgPrepMinutes ?? 18,
        }),
      });
      if (editingOrderId === orderId) {
        setEditingOrderId(null);
      }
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

  const openOrderEditor = async (order: Order) => {
    if (editingOrderId === order.id) {
      setEditingOrderId(null);
      return;
    }
    setEditingOrderId(order.id);
    setOrderMenuSearch('');
    setDraftOrderItems(
      order.items.map((i) => ({
        menuItemId: i.menuItemId,
        name: i.name,
        unitPrice: i.unitPrice,
        quantity: i.quantity,
      })),
    );
    await ensureMenuLoadedForRestaurant(order.restaurantId);
  };

  const adjustDraftQty = (menuItemId: string, delta: number) => {
    setDraftOrderItems((prev) => {
      const target = prev.find((i) => i.menuItemId === menuItemId);
      if (!target) return prev;
      const nextQty = target.quantity + delta;
      if (nextQty <= 0) {
        if (prev.length <= 1) {
          onToast('info', 'Orders must keep at least 1 item. Use Reject to cancel the order.');
          return prev;
        }
        return prev.filter((i) => i.menuItemId !== menuItemId);
      }
      if (nextQty > 25) return prev;
      return prev.map((i) => (i.menuItemId === menuItemId ? { ...i, quantity: nextQty } : i));
    });
  };

  const removeDraftItem = (menuItemId: string) => {
    setDraftOrderItems((prev) => {
      if (prev.length <= 1) {
        onToast('info', 'Orders must keep at least 1 item. Use Reject to cancel the order.');
        return prev;
      }
      return prev.filter((i) => i.menuItemId !== menuItemId);
    });
  };

  const addMenuItemToDraft = (item: MenuItem) => {
    setDraftOrderItems((prev) => {
      const existing = prev.find((i) => i.menuItemId === item.id);
      if (existing) {
        if (existing.quantity >= 25) return prev;
        return prev.map((i) =>
          i.menuItemId === item.id ? { ...i, quantity: i.quantity + 1 } : i,
        );
      }
      return [
        ...prev,
        {
          menuItemId: item.id,
          name: item.name,
          unitPrice: item.price,
          quantity: 1,
        },
      ];
    });
  };

  const handleSaveOrderItems = async (orderId: string) => {
    if (draftOrderItems.length === 0) return;
    setSavingOrderItems(true);
    try {
      const res = await apiRequest<{ order: Order }>(`/api/orders/${orderId}/items`, {
        method: 'PATCH',
        body: JSON.stringify({
          items: draftOrderItems.map((i) => ({
            menuItemId: i.menuItemId,
            quantity: i.quantity,
          })),
        }),
      });
      setEditingOrderId(null);
      await loadData();
      onToast(
        'success',
        `Updated items on ${orderId}. New total: ${formatCurrency(res.order.total)}.`,
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not update order items.');
    } finally {
      setSavingOrderItems(false);
    }
  };

  const handleAddMenuItem = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const safeName = newName.trim();
      await apiRequest(`/api/restaurants/${restaurantId}/menu`, {
        method: 'POST',
        body: JSON.stringify({
          name: safeName,
          category: newCategory,
          description: newDesc,
          price: Number(newPrice),
          isVeg: newIsVeg,
          imageUrl: newImageUrl.trim() || DEFAULT_DISH_IMAGE_URL,
        }),
      });
      setNewName('');
      setNewDesc('');
      setNewImageUrl(DEFAULT_DISH_IMAGE_URL);
      await loadData();
      onCatalogChange?.();
      onToast('success', `Added "${safeName}" to menu.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to add menu item.');
    }
  };

  const startEditingMenuItem = (item: MenuItem) => {
    setEditingItemId(item.id);
    setEditName(item.name);
    setEditCategory(item.category);
    setEditPrice(String(item.price));
    setEditDesc(item.description);
    setEditIsVeg(item.isVeg);
    setEditImageUrl(item.imageUrl);
  };

  const handleSaveMenuItemEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingItemId) return;
    setSavingItemEdit(true);
    try {
      await apiRequest(`/api/menu/${editingItemId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          category: editCategory.trim(),
          description: editDesc.trim(),
          price: Number(editPrice),
          isVeg: editIsVeg,
          imageUrl: editImageUrl.trim() || DEFAULT_DISH_IMAGE_URL,
        }),
      });
      setEditingItemId(null);
      await loadData();
      onCatalogChange?.();
      onToast('success', `Updated "${editName.trim()}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not update menu item.');
    } finally {
      setSavingItemEdit(false);
    }
  };

  const handleToggleItemAvailability = async (item: MenuItem) => {
    try {
      await apiRequest(`/api/menu/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isAvailable: !item.isAvailable }),
      });
      await loadData();
      onCatalogChange?.();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not toggle availability.');
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    try {
      await apiRequest(`/api/menu/${itemId}`, { method: 'DELETE' });
      if (editingItemId === itemId) setEditingItemId(null);
      await loadData();
      onCatalogChange?.();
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
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={m.imageUrl || DEFAULT_DISH_IMAGE_URL}
                      alt={m.name}
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).src = DEFAULT_DISH_IMAGE_URL;
                      }}
                      className="w-8 h-8 rounded-lg object-cover shrink-0 bg-neutral-100 dark:bg-neutral-800"
                    />
                    <span className="font-medium truncate">{m.name}</span>
                  </div>
                  <span className={m.isAvailable ? 'text-emerald-600 font-semibold shrink-0' : 'text-neutral-400 shrink-0'}>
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
              {visibleOrders.map((order) => {
                const canEditItems = order.status === 'PLACED' || order.status === 'ACCEPTED';
                const isEditing = editingOrderId === order.id;
                const branchMenu = menusByRestaurant[order.restaurantId] ?? [];
                const filteredBranchMenu = branchMenu.filter((item) => {
                  const q = orderMenuSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    item.name.toLowerCase().includes(q) ||
                    item.category.toLowerCase().includes(q)
                  );
                });
                const draftSubtotal = draftOrderItems.reduce(
                  (sum, it) => sum + it.unitPrice * it.quantity,
                  0,
                );

                return (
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
                        <span className="font-mono tabular-nums text-base font-bold mr-1">
                          {formatCurrency(order.total)}
                        </span>

                        {canEditItems && (
                          <button
                            type="button"
                            onClick={() => openOrderEditor(order)}
                            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                              isEditing
                                ? 'border-[#E94B3C] bg-[#E94B3C]/10 text-[#E94B3C]'
                                : 'border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:border-[#E94B3C] hover:text-[#E94B3C]'
                            }`}
                          >
                            <ShoppingBag className="w-3.5 h-3.5" />
                            {isEditing ? 'Close editor' : 'Edit items'}
                          </button>
                        )}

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

                    {/* Inline Order Items Editor */}
                    {canEditItems && isEditing && (
                      <div className="mt-4 pt-4 border-t border-neutral-200 dark:border-neutral-800 grid lg:grid-cols-12 gap-5">
                        <div className="lg:col-span-6 space-y-2.5">
                          <div className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                            Items in this order
                          </div>
                          <div className="space-y-2">
                            {draftOrderItems.map((it) => (
                              <div
                                key={it.menuItemId}
                                className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-neutral-50 dark:bg-[#111317] border border-neutral-200 dark:border-neutral-800"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-semibold truncate">{it.name}</div>
                                  <div className="text-[11px] font-mono text-neutral-500">
                                    {formatCurrency(it.unitPrice)} each
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <div className="inline-flex items-center rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#181A20]">
                                    <button
                                      type="button"
                                      aria-label={`Decrease quantity of ${it.name}`}
                                      onClick={() => adjustDraftQty(it.menuItemId, -1)}
                                      className="p-1.5 hover:text-[#E94B3C] cursor-pointer"
                                    >
                                      <Minus className="w-3 h-3" />
                                    </button>
                                    <span className="px-2 font-mono text-xs font-semibold tabular-nums">
                                      {it.quantity}
                                    </span>
                                    <button
                                      type="button"
                                      aria-label={`Increase quantity of ${it.name}`}
                                      onClick={() => adjustDraftQty(it.menuItemId, 1)}
                                      className="p-1.5 hover:text-[#E94B3C] cursor-pointer"
                                    >
                                      <Plus className="w-3 h-3" />
                                    </button>
                                  </div>
                                  <span className="font-mono text-xs font-semibold tabular-nums w-14 text-right">
                                    {formatCurrency(it.unitPrice * it.quantity)}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Remove ${it.name} from order`}
                                    onClick={() => removeDraftItem(it.menuItemId)}
                                    disabled={draftOrderItems.length <= 1}
                                    className="p-1.5 rounded-lg text-neutral-500 hover:text-[#E94B3C] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>

                          <div className="flex items-center justify-between pt-2 text-xs">
                            <span className="text-neutral-500">
                              Draft subtotal (tax & delivery recalculated on save)
                            </span>
                            <span className="font-mono font-bold tabular-nums text-sm">
                              {formatCurrency(draftSubtotal)}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={savingOrderItems}
                              onClick={() => handleSaveOrderItems(order.id)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              {savingOrderItems ? 'Saving...' : 'Save Order Items'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingOrderId(null)}
                              className="px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-medium cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>

                        <div className="lg:col-span-6 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                              Add from {order.restaurantName} menu
                            </span>
                            <input
                              type="search"
                              value={orderMenuSearch}
                              onChange={(e) => setOrderMenuSearch(e.target.value)}
                              placeholder="Search dish..."
                              className="w-40 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-transparent text-xs"
                            />
                          </div>

                          <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
                            {filteredBranchMenu.length === 0 ? (
                              <div className="text-xs text-neutral-500 py-4 text-center">
                                {branchMenu.length === 0 ? 'Loading menu...' : 'No matching menu items.'}
                              </div>
                            ) : (
                              filteredBranchMenu.map((dish) => {
                                const inDraft = draftOrderItems.find((d) => d.menuItemId === dish.id);
                                return (
                                  <div
                                    key={dish.id}
                                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#111317]"
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <img
                                        src={dish.imageUrl || DEFAULT_DISH_IMAGE_URL}
                                        alt={dish.name}
                                        onError={(e) => {
                                          (e.currentTarget as HTMLImageElement).src = DEFAULT_DISH_IMAGE_URL;
                                        }}
                                        className="w-10 h-10 rounded-lg object-cover shrink-0 bg-neutral-200 dark:bg-neutral-800"
                                      />
                                      <div className="min-w-0">
                                        <div className="text-xs font-semibold truncate">{dish.name}</div>
                                        <div className="text-[11px] font-mono text-neutral-500">
                                          {formatCurrency(dish.price)} · {dish.isVeg ? 'Veg' : 'Non-veg'}
                                        </div>
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => addMenuItemToDraft(dish)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#202124] dark:bg-[#F4F4F2] text-white dark:text-[#111214] text-xs font-semibold shrink-0 cursor-pointer hover:opacity-90"
                                    >
                                      <Plus className="w-3 h-3" />
                                      {inDraft ? `Add (${inDraft.quantity})` : 'Add'}
                                    </button>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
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
            <div className="flex items-center gap-2">
              <ImagePlus className="w-4 h-4 text-[#E94B3C]" />
              <h2 className="font-display text-lg font-bold">Add menu item</h2>
            </div>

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

            <DishImagePicker
              inputId="m-image-url"
              value={newImageUrl}
              onChange={setNewImageUrl}
              uploading={uploadingNewImage}
              onUploadFile={(file) =>
                uploadDishImage(file, setNewImageUrl, setUploadingNewImage)
              }
            />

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
              disabled={uploadingNewImage}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add Dish
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {menu.map((item) => {
              const isEditing = editingItemId === item.id;
              return (
                <div
                  key={item.id}
                  className="p-4 rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800"
                >
                  {isEditing ? (
                    <form onSubmit={handleSaveMenuItemEdit} className="space-y-3.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#E94B3C]">Editing {item.name}</span>
                        <button
                          type="button"
                          onClick={() => setEditingItemId(null)}
                          aria-label="Cancel editing dish"
                          className="p-1 text-neutral-400 hover:text-neutral-200 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="grid sm:grid-cols-3 gap-3">
                        <div className="sm:col-span-2">
                          <label htmlFor={`e-name-${item.id}`} className="block text-xs text-neutral-500 mb-1">
                            Dish name
                          </label>
                          <input
                            id={`e-name-${item.id}`}
                            type="text"
                            required
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm"
                          />
                        </div>
                        <div>
                          <label htmlFor={`e-price-${item.id}`} className="block text-xs text-neutral-500 mb-1">
                            Price (₹)
                          </label>
                          <input
                            id={`e-price-${item.id}`}
                            type="number"
                            required
                            min={1}
                            value={editPrice}
                            onChange={(e) => setEditPrice(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm font-mono"
                          />
                        </div>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-3">
                        <div>
                          <label htmlFor={`e-cat-${item.id}`} className="block text-xs text-neutral-500 mb-1">
                            Category
                          </label>
                          <input
                            id={`e-cat-${item.id}`}
                            type="text"
                            required
                            value={editCategory}
                            onChange={(e) => setEditCategory(e.target.value)}
                            className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm"
                          />
                        </div>
                        <div className="flex items-end pb-2">
                          <label className="flex items-center gap-2 text-xs">
                            <input
                              type="checkbox"
                              checked={editIsVeg}
                              onChange={(e) => setEditIsVeg(e.target.checked)}
                            />
                            Vegetarian dish
                          </label>
                        </div>
                      </div>

                      <DishImagePicker
                        inputId={`e-image-${item.id}`}
                        value={editImageUrl}
                        onChange={setEditImageUrl}
                        uploading={uploadingEditImage}
                        onUploadFile={(file) =>
                          uploadDishImage(file, setEditImageUrl, setUploadingEditImage)
                        }
                      />

                      <div>
                        <label htmlFor={`e-desc-${item.id}`} className="block text-xs text-neutral-500 mb-1">
                          Description
                        </label>
                        <textarea
                          id={`e-desc-${item.id}`}
                          rows={2}
                          value={editDesc}
                          onChange={(e) => setEditDesc(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent text-sm"
                        />
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={savingItemEdit || uploadingEditImage}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          {savingItemEdit ? 'Saving...' : 'Save Changes'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingItemId(null)}
                          className="px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-medium cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-16 h-16 rounded-xl overflow-hidden shrink-0 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700">
                          <img
                            src={item.imageUrl || DEFAULT_DISH_IMAGE_URL}
                            alt={item.name}
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).src = DEFAULT_DISH_IMAGE_URL;
                            }}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[11px] text-neutral-500">
                            {item.category} · {item.isVeg ? 'Veg' : 'Non-veg'}
                          </div>
                          <div className="text-sm font-bold mt-0.5 truncate">{item.name}</div>
                          <div className="text-xs font-mono tabular-nums text-[#E94B3C] mt-0.5">
                            {formatCurrency(item.price)}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => startEditingMenuItem(item)}
                          aria-label={`Edit ${item.name}`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:border-[#E94B3C] hover:text-[#E94B3C] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Edit
                        </button>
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
                  )}
                </div>
              );
            })}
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
