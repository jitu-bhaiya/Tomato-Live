import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  CreditCard,
  Leaf,
  MapPin,
  MessageSquare,
  Minus,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShoppingBag,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiRequest,
  formatCurrency,
  formatTimeAgo,
  getAccessToken,
  type Coupon,
  type MenuItem,
  type Order,
  type PublicUser,
  type Restaurant,
  type RestaurantSummary,
  type Review,
  type TrackingSnapshot,
} from '../lib/api';
import { calculateOrderTotals } from '../../shared/rules';
import { LiveCityMap, type MapMarker } from './LiveCityMap';
import { SafeImage } from './SafeImage';

export interface CartItem {
  key: string;
  restaurantId: string;
  restaurantName: string;
  menuItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  selectedOptions?: string[];
  imageUrl: string;
}

interface CustomerAppProps {
  user: PublicUser | null;
  restaurants: RestaurantSummary[];
  initialSearch?: string;
  initialRestaurantId?: string | null;
  onRequireAuth: () => void;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

type CustomerTab = 'discover' | 'orders' | 'track' | 'support';

const CUISINES = ['All', 'North Indian', 'Italian', 'Japanese', 'Burgers', 'Sushi'];

export function CustomerApp({
  user,
  restaurants,
  initialSearch = '',
  initialRestaurantId = null,
  onRequireAuth,
  onToast,
}: CustomerAppProps) {
  const [tab, setTab] = useState<CustomerTab>('discover');
  const [search, setSearch] = useState(initialSearch);
  const [cuisine, setCuisine] = useState('All');
  const [minRating, setMinRating] = useState(0);
  const [maxPrep, setMaxPrep] = useState(60);
  const [sortBy, setSortBy] = useState<'rating' | 'time' | 'price'>('rating');
  const [filteredRestaurants, setFilteredRestaurants] = useState<RestaurantSummary[]>(restaurants);

  // Selected Restaurant detail
  const [selectedRestId, setSelectedRestId] = useState<string | null>(initialRestaurantId);
  const [restDetail, setRestDetail] = useState<{
    restaurant: Restaurant;
    menu: MenuItem[];
    reviews: Review[];
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [vegOnly, setVegOnly] = useState(false);
  const [menuCategory, setMenuCategory] = useState('All');

  // Customization modal
  const [customizingItem, setCustomizingItem] = useState<MenuItem | null>(null);
  const [selectedOpts, setSelectedOpts] = useState<Record<string, number>>({});

  // Cart & Checkout
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [cartBounceTick, setCartBounceTick] = useState(0);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<Coupon | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState('21 Shastri Nagar, Near Central Park, Jodhpur');
  const [paymentMethod, setPaymentMethod] = useState<'UPI' | 'CARD' | 'WALLET' | 'COD'>('UPI');
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [placingOrder, setPlacingOrder] = useState(false);

  // Orders & Live Tracking
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersFilter, setOrdersFilter] = useState<'ALL' | 'ACTIVE' | 'COMPLETED' | 'CANCELLED'>('ALL');
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [trackedOrderId, setTrackedOrderId] = useState<string | null>(null);
  const [tracking, setTracking] = useState<TrackingSnapshot | null>(null);
  const [streamConnected, setStreamConnected] = useState(false);
  const sseRef = useRef<EventSource | null>(null);

  // AI Support
  const [supportMessages, setSupportMessages] = useState<
    Array<{
      id: string;
      role: 'user' | 'assistant' | 'error';
      text: string;
      tools?: Array<{ name: string; result: unknown }>;
    }>
  >([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Hi! Ask me about your order status, rider location, ETA, or any delivery delays. I check real backend data for your account.',
    },
  ]);
  const [supportInput, setSupportInput] = useState('');
  const [supportLoading, setSupportLoading] = useState(false);

  useEffect(() => {
    apiRequest<{ coupons: Coupon[] }>('/api/coupons')
      .then((res) => setCoupons(res.coupons))
      .catch(() => {});
  }, []);

  // Live filtered restaurants query (also refreshes on focus and periodically)
  const fetchRestaurants = useCallback(() => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('q', search.trim());
    if (cuisine !== 'All') params.set('cuisine', cuisine);
    if (minRating > 0) params.set('minRating', String(minRating));
    if (maxPrep < 60) params.set('maxPrep', String(maxPrep));
    params.set('sort', sortBy);

    apiRequest<{ restaurants: RestaurantSummary[] }>(`/api/restaurants?${params.toString()}`)
      .then((res) => setFilteredRestaurants(res.restaurants))
      .catch(() => {});
  }, [search, cuisine, minRating, maxPrep, sortBy]);

  useEffect(() => {
    const timer = setTimeout(fetchRestaurants, 180);
    return () => clearTimeout(timer);
  }, [fetchRestaurants]);

  // Fetch restaurant details when selected (and refresh silently in background)
  const fetchRestDetail = useCallback(
    (restId: string, showSpinner = false) => {
      if (showSpinner) setLoadingDetail(true);
      apiRequest<{ restaurant: Restaurant; menu: MenuItem[]; reviews: Review[] }>(
        `/api/restaurants/${restId}`,
      )
        .then((res) => setRestDetail(res))
        .catch((err) => {
          if (showSpinner) {
            onToast('error', err instanceof Error ? err.message : 'Failed to load restaurant.');
          }
        })
        .finally(() => {
          if (showSpinner) setLoadingDetail(false);
        });
    },
    [onToast],
  );

  useEffect(() => {
    setMenuCategory('All');
    if (!selectedRestId) {
      setRestDetail(null);
      return;
    }
    fetchRestDetail(selectedRestId, true);
  }, [selectedRestId, fetchRestDetail]);

  useEffect(() => {
    if (tab !== 'discover') return;
    const refreshLive = () => {
      if (document.visibilityState !== 'visible') return;
      if (selectedRestId) {
        fetchRestDetail(selectedRestId, false);
      } else {
        fetchRestaurants();
      }
    };
    const interval = window.setInterval(refreshLive, 5000);
    window.addEventListener('focus', refreshLive);
    document.addEventListener('visibilitychange', refreshLive);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshLive);
      document.removeEventListener('visibilitychange', refreshLive);
    };
  }, [tab, selectedRestId, fetchRestDetail, fetchRestaurants]);

  const loadOrders = useCallback(async () => {
    if (!user || !getAccessToken()) return;
    try {
      const res = await apiRequest<{ orders: Order[] }>('/api/orders');
      setOrders(res.orders);
      if (!trackedOrderId && res.orders.length > 0) {
        const active = res.orders.find((o) =>
          ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP'].includes(o.status),
        );
        setTrackedOrderId(active?.id ?? res.orders[0].id);
      }
    } catch {
      // Ignore if signed out
    }
  }, [user, trackedOrderId]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders, tab]);

  // Real-time SSE subscription for tracked order
  useEffect(() => {
    if (sseRef.current) {
      sseRef.current.close();
      sseRef.current = null;
    }
    setStreamConnected(false);
    if (!trackedOrderId || tab !== 'track') return;

    const refreshTrack = () => {
      apiRequest<TrackingSnapshot>(`/api/orders/${trackedOrderId}/track`)
        .then((snap) => setTracking(snap))
        .catch(() => {});
    };
    refreshTrack();

    const es = new EventSource(`/api/orders/${trackedOrderId}/stream`);
    sseRef.current = es;
    es.onopen = () => setStreamConnected(true);
    es.onerror = () => setStreamConnected(false);

    es.addEventListener('snapshot', (e) => {
      try {
        setTracking(JSON.parse((e as MessageEvent).data) as TrackingSnapshot);
      } catch {}
    });
    es.addEventListener('rider.location.updated', () => refreshTrack());
    es.addEventListener('order.status.updated', () => {
      refreshTrack();
      loadOrders();
    });
    es.addEventListener('delivery.offer.created', () => refreshTrack());
    es.addEventListener('delivery.offer.accepted', () => refreshTrack());
    es.addEventListener('delivery.offer.expired', () => refreshTrack());
    es.addEventListener('delivery.completed', () => {
      refreshTrack();
      loadOrders();
    });

    return () => {
      es.close();
      sseRef.current = null;
    };
  }, [trackedOrderId, tab, loadOrders]);

  const addItemToCart = (item: MenuItem, rest: Restaurant, optionLabels: string[] = [], extraPrice = 0) => {
    if (cart.length > 0 && cart[0].restaurantId !== rest.id) {
      onToast('info', `Replaced cart with items from ${rest.name}.`);
    }
    const key = `${item.id}|${optionLabels.sort().join(',')}`;
    setCart((prev) => {
      const base = prev.length > 0 && prev[0].restaurantId !== rest.id ? [] : prev;
      const existing = base.find((c) => c.key === key);
      if (existing) {
        return base.map((c) => (c.key === key ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [
        ...base,
        {
          key,
          restaurantId: rest.id,
          restaurantName: rest.name,
          menuItemId: item.id,
          name: item.name,
          unitPrice: item.price + extraPrice,
          quantity: 1,
          selectedOptions: optionLabels.length > 0 ? optionLabels : undefined,
          imageUrl: item.imageUrl,
        },
      ];
    });
    setCartBounceTick((t) => t + 1);
    onToast('success', `Added ${item.name} to cart.`);
  };

  const handleOpenAdd = (item: MenuItem, rest: Restaurant) => {
    if (item.customizations && item.customizations.length > 0) {
      const defaults: Record<string, number> = {};
      item.customizations.forEach((group) => {
        defaults[group.name] = 0;
      });
      setSelectedOpts(defaults);
      setCustomizingItem(item);
    } else {
      addItemToCart(item, rest);
    }
  };

  const confirmCustomization = () => {
    if (!customizingItem || !restDetail) return;
    const labels: string[] = [];
    let extra = 0;
    for (const group of customizingItem.customizations ?? []) {
      const idx = selectedOpts[group.name] ?? 0;
      const opt = group.options[idx];
      if (opt) {
        labels.push(opt.label);
        extra += opt.extraPrice;
      }
    }
    addItemToCart(customizingItem, restDetail.restaurant, labels, extra);
    setCustomizingItem(null);
  };

  const updateCartQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.key === key ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0),
    );
  };

  const totals = useMemo(
    () => calculateOrderTotals(cart, { coupon: appliedCoupon }),
    [cart, appliedCoupon],
  );

  const applyCoupon = () => {
    const code = couponInput.trim().toUpperCase();
    const match = coupons.find((c) => c.code === code && c.active);
    if (!match) {
      onToast('error', `Promo code "${code}" is invalid or inactive.`);
      return;
    }
    if (totals.subtotal < match.minOrder) {
      onToast('error', `Add ${formatCurrency(match.minOrder - totals.subtotal)} more to use ${code}.`);
      return;
    }
    setAppliedCoupon(match);
    onToast('success', `Applied promo code ${match.code}.`);
  };

  const handleCheckoutSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !getAccessToken()) {
      setCheckoutOpen(false);
      onRequireAuth();
      return;
    }
    if (cart.length === 0) return;

    setPlacingOrder(true);
    try {
      const idempotencyKey = `ui_${user.id}_${Date.now()}`;
      const order = await apiRequest<Order>('/api/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          restaurantId: cart[0].restaurantId,
          items: cart.map((c) => ({
            menuItemId: c.menuItemId,
            name: c.name,
            quantity: c.quantity,
            unitPrice: c.unitPrice,
            selectedOptions: c.selectedOptions,
          })),
          couponCode: appliedCoupon?.code,
          paymentMethod,
          deliveryAddress,
          deliveryLocation: { lat: 26.2389, lng: 73.0285 },
          specialInstructions: specialInstructions.trim() || undefined,
        }),
      });

      // Execute real server-side HMAC-SHA256 webhook verification for online payments
      if (paymentMethod !== 'COD') {
        await apiRequest('/api/payments/mock-checkout', {
          method: 'POST',
          body: JSON.stringify({ orderId: order.id, outcome: 'PAID' }),
        });
      }

      setCart([]);
      setAppliedCoupon(null);
      setCouponInput('');
      setSpecialInstructions('');
      setCheckoutOpen(false);
      setCartOpen(false);
      setTrackedOrderId(order.id);
      setTab('track');
      await loadOrders();
      onToast('success', `Order ${order.id} placed${paymentMethod !== 'COD' ? ' & payment verified' : ''}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Checkout failed.');
    } finally {
      setPlacingOrder(false);
    }
  };

  const handleReorder = (order: Order) => {
    const rest = restaurants.find((r) => r.id === order.restaurantId);
    const items: CartItem[] = order.items.map((item) => ({
      key: `${item.menuItemId}|reorder`,
      restaurantId: order.restaurantId,
      restaurantName: order.restaurantName,
      menuItemId: item.menuItemId,
      name: item.name,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      selectedOptions: item.selectedOptions,
      imageUrl: rest?.imageUrl ?? '/src/assets/images/dish_indian_thali_1798138214784.jpg',
    }));
    setCart(items);
    if (items.length > 0) setCartBounceTick((t) => t + 1);
    setCartOpen(true);
    onToast('info', `Loaded ${items.length} item(s) from ${order.restaurantName}.`);
  };

  const handleAskSupport = async (e: FormEvent, preset?: string) => {
    e.preventDefault();
    const question = (preset ?? supportInput).trim();
    if (!question) return;
    if (!user || !getAccessToken()) {
      onRequireAuth();
      return;
    }
    setSupportInput('');
    const userMsgId = `u_${Date.now()}`;
    setSupportMessages((prev) => [...prev, { id: userMsgId, role: 'user', text: question }]);
    setSupportLoading(true);
    try {
      const res = await apiRequest<{
        reply: string;
        toolsUsed: Array<{ name: string; result: unknown }>;
      }>('/api/support/ask', {
        method: 'POST',
        body: JSON.stringify({
          question,
          order_id: trackedOrderId ?? orders[0]?.id,
        }),
      });
      setSupportMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          tools: res.toolsUsed,
        },
      ]);
    } catch (err) {
      setSupportMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'error',
          text: err instanceof Error ? err.message : 'Unable to reach AI support right now.',
        },
      ]);
    } finally {
      setSupportLoading(false);
    }
  };

  const visibleOrders = useMemo(() => {
    return orders.filter((o) => {
      if (ordersFilter === 'ACTIVE') return ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP'].includes(o.status);
      if (ordersFilter === 'COMPLETED') return o.status === 'DELIVERED';
      if (ordersFilter === 'CANCELLED') return o.status === 'CANCELLED';
      return true;
    });
  }, [orders, ordersFilter]);

  const mapMarkers: MapMarker[] = useMemo(() => {
    if (!tracking) return [];
    const list: MapMarker[] = [
      {
        id: 'rest',
        type: 'restaurant',
        label: tracking.restaurant.name,
        sublabel: tracking.restaurant.address,
        location: tracking.restaurant.location,
      },
      {
        id: 'cust',
        type: 'customer',
        label: 'Delivery Address',
        sublabel: tracking.customer.address,
        location: tracking.customer.location,
      },
    ];
    if (tracking.rider) {
      list.push({
        id: 'rider',
        type: 'rider_busy',
        label: tracking.rider.name,
        sublabel: `${tracking.rider.vehicleType} · ${tracking.rider.vehicleNumber}`,
        location: tracking.rider.location,
        heading: tracking.rider.heading,
      });
    }
    return list;
  }, [tracking]);

  const statusSteps = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED'] as const;
  const currentStepIdx = tracking ? statusSteps.indexOf(tracking.status as typeof statusSteps[number]) : -1;
  const cartCount = cart.reduce((s, c) => s + c.quantity, 0);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 pb-24">
      {/* Workspace sub-navigation & Cart trigger */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-neutral-200 dark:border-neutral-800">
        <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-[#191B20] overflow-x-auto">
          {(
            [
              { id: 'discover', label: 'Restaurants' },
              { id: 'orders', label: `Orders (${orders.length})` },
              { id: 'track', label: 'Live Tracking' },
              { id: 'support', label: 'AI Support' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                if (item.id !== 'discover') setSelectedRestId(null);
              }}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                tab === item.id
                  ? 'bg-white dark:bg-[#262932] text-[#202124] dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-[#202124] dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setCartOpen(true)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <ShoppingBag className="w-4 h-4" />
          <span>Cart</span>
          <span
            key={cartBounceTick}
            aria-live="polite"
            className={`inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-white text-[#C9382B] font-mono text-[11px] font-bold tabular-nums leading-none ${
              cartBounceTick > 0 ? 'animate-cart-bounce' : ''
            }`}
          >
            {cartCount}
          </span>
        </button>
      </div>

      {/* DISCOVER / RESTAURANT DETAIL */}
      {tab === 'discover' && !selectedRestId && (
        <div className="mt-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
                {user ? `Hi ${user.name.split(' ')[0]}, what sounds good today?` : 'Explore restaurants'}
              </h1>
              <div className="mt-1 flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                <MapPin className="w-3.5 h-3.5 text-[#E94B3C]" />
                <span>Delivering to Shastri Nagar, Jodhpur</span>
              </div>
            </div>

            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search restaurants or dishes..."
                aria-label="Search restaurants or dishes"
                className="w-full pl-10 pr-4 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#17191D] focus:outline-none focus:ring-2 focus:ring-[#E94B3C]/35"
              />
            </div>
          </div>

          {/* Filter Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {CUISINES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCuisine(c)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    cuisine === c
                      ? 'bg-[#202124] dark:bg-[#F4F4F2] text-white dark:text-[#111214] border-[#202124] dark:border-[#F4F4F2]'
                      : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-800/70'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                aria-label="Minimum rating"
                value={minRating}
                onChange={(e) => setMinRating(Number(e.target.value))}
                className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#17191D]"
              >
                <option value={0}>Any rating</option>
                <option value={4.5}>4.5+ stars</option>
                <option value={4.8}>4.8+ stars</option>
              </select>
              <select
                aria-label="Maximum prep time"
                value={maxPrep}
                onChange={(e) => setMaxPrep(Number(e.target.value))}
                className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#17191D]"
              >
                <option value={60}>Any prep time</option>
                <option value={20}>Under 20 min</option>
                <option value={15}>Under 15 min</option>
              </select>
              <select
                aria-label="Sort restaurants"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'rating' | 'time' | 'price')}
                className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#17191D]"
              >
                <option value="rating">Sort: Top rated</option>
                <option value="time">Sort: Fastest</option>
                <option value="price">Sort: Price</option>
              </select>
            </div>
          </div>

          {/* Offers Strip */}
          {coupons.length > 0 && (
            <div className="grid sm:grid-cols-3 gap-3 mb-8">
              {coupons.slice(0, 3).map((c) => (
                <div
                  key={c.code}
                  className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-[#E94B3C]">
                      <Tag className="w-3.5 h-3.5" />
                      {c.code}
                    </div>
                    <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                      {c.description}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCouponInput(c.code);
                      setCartOpen(true);
                    }}
                    className="text-xs font-semibold text-[#202124] dark:text-[#F4F4F2] hover:text-[#E94B3C] shrink-0 cursor-pointer"
                  >
                    Use
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Restaurants Grid */}
          {filteredRestaurants.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700 p-12 text-center">
              <p className="text-sm font-medium text-neutral-600 dark:text-neutral-400">
                No restaurants matched your current filters.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setCuisine('All');
                  setMinRating(0);
                  setMaxPrep(60);
                }}
                className="mt-3 text-xs font-semibold text-[#E94B3C] hover:underline cursor-pointer"
              >
                Reset all filters
              </button>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredRestaurants.map((rest) => (
                <button
                  key={rest.id}
                  type="button"
                  onClick={() => setSelectedRestId(rest.id)}
                  className="group text-left rounded-2xl overflow-hidden bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 hover:border-[#E94B3C]/50 transition-all cursor-pointer"
                >
                  <div className="h-44 overflow-hidden">
                    <SafeImage
                      src={rest.imageUrl}
                      alt={rest.name}
                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                    />
                  </div>
                  <div className="p-5">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="font-display text-base font-bold truncate">{rest.name}</h2>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums text-xs font-semibold shrink-0">
                        <Star className="w-3.5 h-3.5 fill-[#FF9F43] text-[#FF9F43]" />
                        {rest.rating.toFixed(1)}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 flex items-center gap-1.5 flex-wrap">
                      <span>{rest.cuisine.join(', ')}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{rest.avgPrepMinutes} min</span>
                      <span aria-hidden="true">·</span>
                      <span>{rest.menuCount} dishes</span>
                    </div>
                    <div className="mt-2.5 text-xs text-neutral-600 dark:text-neutral-400 flex items-center justify-between">
                      <span>{rest.isOpen ? 'Open now' : 'Closed'}</span>
                      <span className="font-semibold text-[#E94B3C]">Browse menu</span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* RESTAURANT DETAIL */}
      {tab === 'discover' && selectedRestId && (
        <div className="mt-6">
          <button
            type="button"
            onClick={() => setSelectedRestId(null)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-600 dark:text-neutral-400 hover:text-[#202124] dark:hover:text-white mb-4 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to restaurants
          </button>

          {loadingDetail || !restDetail ? (
            <div className="animate-pulse space-y-4">
              <div className="h-56 rounded-2xl bg-neutral-200 dark:bg-neutral-800" />
              <div className="h-24 rounded-2xl bg-neutral-200 dark:bg-neutral-800" />
            </div>
          ) : (
            <>
              <div className="rounded-2xl overflow-hidden bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 mb-8">
                <div className="h-56 sm:h-64 relative overflow-hidden">
                  <SafeImage
                    src={restDetail.restaurant.imageUrl}
                    alt={restDetail.restaurant.name}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
                  <div className="absolute bottom-5 left-6 right-6 text-white">
                    <h1 className="font-display text-2xl sm:text-3xl font-bold">
                      {restDetail.restaurant.name}
                    </h1>
                    <div className="mt-1.5 text-xs text-white/85 flex flex-wrap items-center gap-2">
                      <span>{restDetail.restaurant.cuisine.join(', ')}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <Star className="w-3.5 h-3.5 fill-[#FF9F43] text-[#FF9F43]" />
                        {restDetail.restaurant.rating.toFixed(1)} ({restDetail.restaurant.reviewCount})
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{restDetail.restaurant.avgPrepMinutes} min prep</span>
                      <span aria-hidden="true">·</span>
                      <span>{restDetail.restaurant.openingHours}</span>
                    </div>
                  </div>
                </div>
                <div className="px-6 py-4 text-sm text-neutral-600 dark:text-neutral-400">
                  {restDetail.restaurant.description}
                </div>
              </div>

              <div className="grid lg:grid-cols-12 gap-8">
                <div className="lg:col-span-8 space-y-4">
                  {(() => {
                    const categories = ['All', ...Array.from(new Set(restDetail.menu.map((i) => i.category)))];
                    const vegCount = restDetail.menu.filter((i) => i.isVeg).length;
                    const visibleMenu = restDetail.menu.filter((item) => {
                      if (vegOnly && !item.isVeg) return false;
                      if (menuCategory !== 'All' && item.category !== menuCategory) return false;
                      return true;
                    });

                    return (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-baseline gap-2.5">
                            <h2 className="font-display text-xl font-bold">Menu</h2>
                            <span className="text-xs text-neutral-500 dark:text-neutral-400 font-mono tabular-nums">
                              {visibleMenu.length} {vegOnly ? 'veg ' : ''}
                              {visibleMenu.length === 1 ? 'dish' : 'dishes'}
                            </span>
                          </div>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={vegOnly}
                            aria-label="Filter vegetarian dishes only"
                            onClick={() => setVegOnly((prev) => !prev)}
                            className={`inline-flex items-center gap-2.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                              vegOnly
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-700 dark:text-emerald-300'
                                : 'bg-white dark:bg-[#16181C] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:border-neutral-300 dark:hover:border-neutral-700'
                            }`}
                          >
                            <Leaf
                              className={`w-3.5 h-3.5 ${
                                vegOnly
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-neutral-400'
                              }`}
                            />
                            <span>Veg only</span>
                            <span className="font-mono text-[11px] opacity-70 tabular-nums">
                              ({vegCount})
                            </span>
                            <span
                              aria-hidden="true"
                              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                                vegOnly ? 'bg-emerald-600' : 'bg-neutral-300 dark:bg-neutral-700'
                              }`}
                            >
                              <span
                                className={`inline-block h-3 w-3 rounded-full bg-white shadow-xs transition-transform ${
                                  vegOnly ? 'translate-x-3.5' : 'translate-x-0.5'
                                }`}
                              />
                            </span>
                          </button>
                        </div>

                        {categories.length > 2 && (
                          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                            {categories.map((cat) => (
                              <button
                                key={cat}
                                type="button"
                                onClick={() => setMenuCategory(cat)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                                  menuCategory === cat
                                    ? 'bg-[#202124] dark:bg-[#F4F4F2] text-white dark:text-[#111214]'
                                    : 'bg-neutral-100 dark:bg-[#191B20] text-neutral-600 dark:text-neutral-400 hover:text-[#202124] dark:hover:text-white'
                                }`}
                              >
                                {cat}
                              </button>
                            ))}
                          </div>
                        )}

                        {visibleMenu.length === 0 ? (
                          <div className="p-8 rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 text-center">
                            <Leaf className="w-7 h-7 mx-auto mb-2 text-emerald-600/60 dark:text-emerald-400/60" />
                            <p className="text-sm font-semibold">No matching dishes found</p>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                              Try turning off the filter or switching menu category.
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setVegOnly(false);
                                setMenuCategory('All');
                              }}
                              className="mt-4 px-4 py-2 rounded-lg bg-[#E94B3C] hover:bg-[#D13D2F] text-white text-xs font-semibold transition-colors cursor-pointer"
                            >
                              Show all dishes
                            </button>
                          </div>
                        ) : (
                          visibleMenu.map((item) => {
                            const hasCustom = Boolean(item.customizations?.length);
                            const exactKey = `${item.id}|`;
                            const simpleCartItem = !hasCustom
                              ? cart.find((c) => c.key === exactKey)
                              : undefined;
                            const totalQtyInCart = cart
                              .filter((c) => c.menuItemId === item.id)
                              .reduce((s, c) => s + c.quantity, 0);

                            return (
                              <div
                                key={item.id}
                                className="group flex gap-4 p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200/90 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-black/[0.04] dark:hover:shadow-black/30 transition-all duration-200 ease-out"
                              >
                                <div className="flex-1 min-w-0 flex flex-col justify-between">
                                  <div>
                                    <div className="flex items-center gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                                      <span
                                        aria-label={item.isVeg ? 'Vegetarian' : 'Non-vegetarian'}
                                        className={`inline-flex items-center justify-center w-3.5 h-3.5 rounded-[3px] border shrink-0 ${
                                          item.isVeg ? 'border-emerald-600' : 'border-rose-600'
                                        }`}
                                      >
                                        <span
                                          className={`w-1.5 h-1.5 rounded-full ${
                                            item.isVeg ? 'bg-emerald-600' : 'bg-rose-600'
                                          }`}
                                        />
                                      </span>
                                      <span>{item.category}</span>
                                      {!item.isAvailable && <span>· Unavailable</span>}
                                    </div>
                                    <h3 className="font-display text-base font-bold mt-1 group-hover:text-[#E94B3C] transition-colors">
                                      {item.name}
                                    </h3>
                                    <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-1 leading-relaxed">
                                      {item.description}
                                    </p>
                                  </div>
                                  <div className="mt-4 flex flex-wrap items-center gap-3">
                                    <span className="font-mono tabular-nums text-sm font-bold text-[#202124] dark:text-[#F4F4F2]">
                                      {formatCurrency(item.price)}
                                    </span>

                                    {simpleCartItem ? (
                                      <div className="inline-flex items-center gap-2 rounded-lg bg-[#E94B3C] text-white px-1.5 py-1 shadow-xs">
                                        <button
                                          type="button"
                                          aria-label={`Remove one ${item.name}`}
                                          onClick={() => updateCartQty(simpleCartItem.key, -1)}
                                          className="w-6 h-6 rounded-md hover:bg-black/15 flex items-center justify-center cursor-pointer transition-colors"
                                        >
                                          <Minus className="w-3.5 h-3.5" />
                                        </button>
                                        <span className="font-mono text-xs font-bold tabular-nums min-w-[16px] text-center">
                                          {simpleCartItem.quantity}
                                        </span>
                                        <button
                                          type="button"
                                          aria-label={`Add one more ${item.name}`}
                                          onClick={() => handleOpenAdd(item, restDetail.restaurant)}
                                          className="w-6 h-6 rounded-md hover:bg-black/15 flex items-center justify-center cursor-pointer transition-colors"
                                        >
                                          <Plus className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={!item.isAvailable}
                                        onClick={() => handleOpenAdd(item, restDetail.restaurant)}
                                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#E94B3C] hover:bg-[#D13D2F] active:scale-[0.97] disabled:opacity-40 text-white text-xs font-semibold shadow-xs transition-all cursor-pointer"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                        {hasCustom ? 'Customize' : 'Add'}
                                        {totalQtyInCart > 0 ? ` (${totalQtyInCart})` : ''}
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-xl overflow-hidden shrink-0 bg-neutral-100 dark:bg-neutral-800">
                                  <SafeImage
                                    src={item.imageUrl}
                                    alt={item.name}
                                    className="w-full h-full object-cover group-hover:scale-[1.06] transition-transform duration-300 ease-out"
                                  />
                                </div>
                              </div>
                            );
                          })
                        )}
                      </>
                    );
                  })()}
                </div>

                <div className="lg:col-span-4 space-y-4">
                  <h2 className="font-display text-xl font-bold">Customer reviews</h2>
                  {restDetail.reviews.length === 0 ? (
                    <p className="text-xs text-neutral-500">No reviews yet.</p>
                  ) : (
                    restDetail.reviews.map((rev) => (
                      <div
                        key={rev.id}
                        className="p-4 rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold">{rev.customerName}</span>
                          <span className="font-mono tabular-nums inline-flex items-center gap-1">
                            <Star className="w-3 h-3 fill-[#FF9F43] text-[#FF9F43]" />
                            {rev.rating.toFixed(1)}
                          </span>
                        </div>
                        <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-2 leading-relaxed">
                          {rev.comment}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ORDER HISTORY */}
      {tab === 'orders' && (
        <div className="mt-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <h1 className="font-display text-2xl font-bold">Your orders</h1>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-[#191B20]">
              {(['ALL', 'ACTIVE', 'COMPLETED', 'CANCELLED'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setOrdersFilter(f)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    ordersFilter === f
                      ? 'bg-white dark:bg-[#262932] text-[#202124] dark:text-white shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400'
                  }`}
                >
                  {f === 'ALL' ? 'All' : f.charAt(0) + f.slice(1).toLowerCase()}
                </button>
              ))}
            </div>
          </div>

          {!user ? (
            <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#16181C] p-12 text-center">
              <p className="text-sm text-neutral-600 dark:text-neutral-400">
                Sign in to view your orders, receipts, and live delivery status.
              </p>
              <button
                type="button"
                onClick={onRequireAuth}
                className="mt-4 px-5 py-2.5 rounded-xl bg-[#E94B3C] text-white text-xs font-semibold cursor-pointer"
              >
                Sign In
              </button>
            </div>
          ) : visibleOrders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700 p-12 text-center">
              <p className="text-sm text-neutral-600 dark:text-neutral-400">No orders in this filter yet.</p>
              <button
                type="button"
                onClick={() => setTab('discover')}
                className="mt-3 text-xs font-semibold text-[#E94B3C] hover:underline cursor-pointer"
              >
                Browse restaurants
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {visibleOrders.map((order) => (
                <div
                  key={order.id}
                  className="p-5 rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div>
                    <div className="text-xs text-neutral-500 dark:text-neutral-400 flex flex-wrap items-center gap-1.5">
                      <span className="font-mono">{order.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>{order.status.replace('_', ' ')}</span>
                      <span aria-hidden="true">·</span>
                      <span>{order.paymentStatus}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatTimeAgo(order.placedAt)}</span>
                    </div>
                    <h3 className="font-display text-base font-bold mt-1">{order.restaurantName}</h3>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-1">
                      {order.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <span className="font-mono tabular-nums text-base font-bold mr-2">
                      {formatCurrency(order.total)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setTrackedOrderId(order.id);
                        setTab('track');
                      }}
                      className="px-3.5 py-2 rounded-xl bg-[#202124] dark:bg-[#F4F4F2] text-white dark:text-[#111214] text-xs font-semibold cursor-pointer"
                    >
                      Track Order
                    </button>
                    <button
                      type="button"
                      onClick={() => setReceiptOrder(order)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-medium cursor-pointer"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      Receipt
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReorder(order)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-medium hover:border-[#E94B3C] hover:text-[#E94B3C] cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reorder
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* LIVE TRACKING */}
      {tab === 'track' && (
        <div className="mt-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div>
              <h1 className="font-display text-2xl font-bold">Live order tracking</h1>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${streamConnected ? 'bg-emerald-500' : 'bg-amber-500'}`}
                  aria-hidden="true"
                />
                <span>{streamConnected ? 'Connected to live SSE stream' : 'Fetching live tracking snapshot'}</span>
              </p>
            </div>
            {orders.length > 0 && (
              <div className="flex items-center gap-2">
                <label htmlFor="track-select" className="text-xs text-neutral-500">Order:</label>
                <select
                  id="track-select"
                  value={trackedOrderId ?? ''}
                  onChange={(e) => setTrackedOrderId(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#17191D] text-xs font-mono"
                >
                  {orders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.id} — {o.restaurantName} ({o.status})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    if (!trackedOrderId) return;
                    apiRequest<TrackingSnapshot>(`/api/orders/${trackedOrderId}/track`)
                      .then(setTracking)
                      .catch(() => {});
                  }}
                  aria-label="Refresh tracking"
                  className="p-2 rounded-xl border border-neutral-200 dark:border-neutral-800 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {!tracking ? (
            <div className="rounded-2xl border border-dashed border-neutral-300 dark:border-neutral-700 p-12 text-center">
              <p className="text-sm text-neutral-600 dark:text-neutral-400">
                {user
                  ? 'Select an order or place a new order to follow it live.'
                  : 'Sign in to stream live coordinates and ETA updates for your orders.'}
              </p>
              <button
                type="button"
                onClick={() => (user ? setTab('discover') : onRequireAuth())}
                className="mt-4 px-5 py-2.5 rounded-xl bg-[#E94B3C] text-white text-xs font-semibold cursor-pointer"
              >
                {user ? 'Explore Restaurants' : 'Sign In'}
              </button>
            </div>
          ) : (
            <div className="grid lg:grid-cols-12 gap-6">
              <div className="lg:col-span-8 space-y-5">
                <LiveCityMap
                  markers={mapMarkers}
                  secondaryRoute={
                    tracking.rider && tracking.status === 'READY'
                      ? [tracking.rider.location, tracking.restaurant.location]
                      : undefined
                  }
                  route={
                    tracking.rider && tracking.status === 'PICKED_UP'
                      ? [tracking.rider.location, tracking.customer.location]
                      : [tracking.restaurant.location, tracking.customer.location]
                  }
                  heightClass="h-[380px]"
                  title="Order live tracking map"
                />

                {/* Status progress bar */}
                <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6">
                  <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
                    <div>
                      <div className="text-xs text-neutral-500">Current status</div>
                      <div className="font-display text-xl font-bold mt-0.5">
                        {tracking.status.replace('_', ' ')}
                      </div>
                    </div>
                    <div className="flex items-center gap-6">
                      <div className="text-right">
                        <div className="text-xs text-neutral-500">Distance</div>
                        <div className="font-mono tabular-nums text-lg font-bold">
                          {tracking.distanceRemainingKm !== null
                            ? `${tracking.distanceRemainingKm.toFixed(2)} km`
                            : '—'}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-neutral-500">Est. arrival</div>
                        <div className="font-mono tabular-nums text-lg font-bold text-[#E94B3C]">
                          {tracking.etaMinutes !== null ? `${tracking.etaMinutes} min` : '—'}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-5 gap-2">
                    {statusSteps.map((step, idx) => {
                      const done = currentStepIdx >= idx && tracking.status !== 'CANCELLED';
                      return (
                        <div key={step}>
                          <div
                            className={`h-1.5 rounded-full transition-colors ${
                              done ? 'bg-[#E94B3C]' : 'bg-neutral-200 dark:bg-neutral-800'
                            }`}
                          />
                          <div
                            className={`text-[11px] font-medium mt-2 truncate ${
                              done
                                ? 'text-[#202124] dark:text-[#F4F4F2]'
                                : 'text-neutral-400 dark:text-neutral-500'
                            }`}
                          >
                            {step.replace('_', ' ')}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {tracking.delayReason !== 'NONE' && (
                    <div className="mt-4 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-xs text-amber-900 dark:text-amber-200">
                      <span className="font-semibold">Delay notice ({tracking.delayReason.replace('_', ' ')}):</span>{' '}
                      {tracking.delayNote}
                    </div>
                  )}
                </div>
              </div>

              <div className="lg:col-span-4 space-y-5">
                {/* Rider Info Card */}
                <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-5">
                  <div className="text-xs font-medium text-neutral-500 mb-3">Assigned rider</div>
                  {tracking.rider ? (
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-display text-base font-bold">{tracking.rider.name}</div>
                          <div className="text-xs text-neutral-500 mt-0.5">
                            {tracking.rider.vehicleType} · {tracking.rider.vehicleNumber}
                          </div>
                        </div>
                        <span className="font-mono text-xs font-semibold inline-flex items-center gap-1">
                          <Star className="w-3.5 h-3.5 fill-[#FF9F43] text-[#FF9F43]" />
                          {tracking.rider.rating.toFixed(1)}
                        </span>
                      </div>
                      <div className="mt-4 pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-xs">
                        <span className="font-mono tabular-nums text-neutral-500">
                          {tracking.rider.location.lat.toFixed(4)}, {tracking.rider.location.lng.toFixed(4)}
                        </span>
                        <a
                          href={`tel:${tracking.rider.phone}`}
                          className="inline-flex items-center gap-1 font-semibold text-[#E94B3C] hover:underline"
                        >
                          <Phone className="w-3.5 h-3.5" />
                          Call
                        </a>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                      {tracking.activeOffer
                        ? `Waiting for ${tracking.activeOffer.riderName} to respond to dispatch offer.`
                        : 'A nearby rider will be dispatched automatically once the restaurant marks your order ready.'}
                    </div>
                  )}
                </div>

                {/* Delivery Timeline */}
                <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-5">
                  <div className="text-xs font-medium text-neutral-500 mb-3">Live event timeline</div>
                  <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                    {[...tracking.events].reverse().map((evt) => (
                      <div key={evt.id} className="text-xs border-b border-neutral-100 dark:border-neutral-800/80 pb-2.5 last:border-0">
                        <div className="text-[#202124] dark:text-neutral-200 leading-snug">{evt.message}</div>
                        <div className="text-[11px] font-mono text-neutral-400 mt-1">
                          {evt.actorRole} · {formatTimeAgo(evt.createdAt)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setTab('support')}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold hover:border-[#E94B3C] hover:text-[#E94B3C] transition-colors cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4" />
                  Ask AI Support about this order
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* AI SUPPORT */}
      {tab === 'support' && (
        <div className="mt-6 max-w-3xl mx-auto">
          <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 overflow-hidden flex flex-col h-[600px]">
            <div className="px-6 py-4 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-4">
              <div>
                <h1 className="font-display text-lg font-bold">Tomato Live AI Support</h1>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Grounded in live order status, rider GPS coordinates, ETA, and delay tools.
                </p>
              </div>
              {trackedOrderId && (
                <span className="text-xs font-mono text-neutral-500 shrink-0">
                  Context: {trackedOrderId}
                </span>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {supportMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-[#E94B3C] text-white'
                        : msg.role === 'error'
                          ? 'bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-[#E94B3C]'
                          : 'bg-[#FAFAF8] dark:bg-[#101215] border border-neutral-200 dark:border-neutral-800 text-[#202124] dark:text-[#F4F4F2]'
                    }`}
                  >
                    {msg.text}
                  </div>
                  {msg.tools && msg.tools.length > 0 && (
                    <div className="mt-1.5 text-[11px] font-mono text-neutral-400">
                      Verified via: {msg.tools.map((t) => t.name).join(' · ')}
                    </div>
                  )}
                </div>
              ))}
              {supportLoading && (
                <div className="text-xs text-neutral-500 font-medium">
                  Querying live order tools...
                </div>
              )}
            </div>

            <div className="px-6 pt-3 pb-5 border-t border-neutral-100 dark:border-neutral-800">
              <div className="flex flex-wrap gap-2 mb-3">
                {[
                  'Where is my order?',
                  'When will my food arrive?',
                  'Why is my order late?',
                  'What is my order status?',
                ].map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={supportLoading}
                    onClick={(e) => handleAskSupport(e, q)}
                    className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs text-neutral-600 dark:text-neutral-300 hover:border-[#E94B3C] hover:text-[#E94B3C] transition-colors cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
              <form onSubmit={(e) => handleAskSupport(e)} className="flex gap-2">
                <input
                  type="text"
                  value={supportInput}
                  onChange={(e) => setSupportInput(e.target.value)}
                  placeholder="Ask about your active order..."
                  aria-label="Ask AI support"
                  className="flex-1 px-4 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-[#FAFAF8] dark:bg-[#111317] focus:outline-none focus:ring-2 focus:ring-[#E94B3C]/35"
                />
                <button
                  type="submit"
                  disabled={supportLoading || !supportInput.trim()}
                  aria-label="Send message"
                  className="px-4 py-2.5 rounded-xl bg-[#202124] dark:bg-[#F4F4F2] text-white dark:text-[#111214] disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Customization Modal */}
      {customizingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#181A1E] border border-neutral-200 dark:border-neutral-800 p-6">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h3 className="font-display text-lg font-bold">{customizingItem.name}</h3>
                <p className="text-xs text-neutral-500 mt-0.5">{formatCurrency(customizingItem.price)} base price</p>
              </div>
              <button
                type="button"
                onClick={() => setCustomizingItem(null)}
                aria-label="Close customization modal"
                className="p-1 text-neutral-400 hover:text-neutral-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-4">
              {customizingItem.customizations?.map((group) => (
                <div key={group.name}>
                  <div className="text-xs font-semibold text-[#202124] dark:text-[#F4F4F2] mb-2">
                    {group.name}
                  </div>
                  <div className="space-y-1.5">
                    {group.options.map((opt, idx) => (
                      <label
                        key={opt.label}
                        className="flex items-center justify-between px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs cursor-pointer"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="radio"
                            name={group.name}
                            checked={(selectedOpts[group.name] ?? 0) === idx}
                            onChange={() => setSelectedOpts((p) => ({ ...p, [group.name]: idx }))}
                          />
                          {opt.label}
                        </span>
                        <span className="font-mono tabular-nums text-neutral-500">
                          {opt.extraPrice > 0 ? `+${formatCurrency(opt.extraPrice)}` : 'Included'}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={confirmCustomization}
              className="mt-6 w-full py-2.5 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] text-white text-sm font-semibold cursor-pointer"
            >
              Add to Cart
            </button>
          </div>
        </div>
      )}

      {/* Cart Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/45" role="dialog" aria-modal="true" aria-label="Shopping cart">
          <div className="w-full max-w-md bg-white dark:bg-[#16181C] h-full flex flex-col border-l border-neutral-200 dark:border-neutral-800 shadow-2xl">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Your Cart ({cartCount})</h2>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                aria-label="Close cart"
                className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {cart.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-sm text-neutral-500">
                <ShoppingBag className="w-10 h-10 mb-3 opacity-40" />
                Your cart is empty. Add dishes from any restaurant to begin checkout.
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto p-6 space-y-4">
                  <div className="text-xs font-medium text-neutral-500">
                    Ordering from <span className="font-semibold text-[#202124] dark:text-white">{cart[0].restaurantName}</span>
                  </div>
                  {cart.map((item) => (
                    <div key={item.key} className="flex items-start gap-3 pb-4 border-b border-neutral-100 dark:border-neutral-800">
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold truncate">{item.name}</div>
                        {item.selectedOptions && (
                          <div className="text-[11px] text-neutral-500 mt-0.5">
                            {item.selectedOptions.join(', ')}
                          </div>
                        )}
                        <div className="text-xs font-mono tabular-nums mt-1">
                          {formatCurrency(item.unitPrice * item.quantity)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.key, -1)}
                          aria-label={`Remove one ${item.name}`}
                          className="w-7 h-7 rounded-lg border border-neutral-200 dark:border-neutral-700 flex items-center justify-center cursor-pointer"
                        >
                          {item.quantity === 1 ? <Trash2 className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}
                        </button>
                        <span className="w-6 text-center font-mono tabular-nums text-xs font-semibold">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.key, 1)}
                          aria-label={`Add one more ${item.name}`}
                          className="w-7 h-7 rounded-lg border border-neutral-200 dark:border-neutral-700 flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}

                  {/* Promo Code */}
                  <div className="pt-2">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value)}
                        placeholder="Promo code (e.g. TOMATO50)"
                        aria-label="Promo code"
                        className="flex-1 px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent font-mono uppercase"
                      />
                      <button
                        type="button"
                        onClick={applyCoupon}
                        className="px-3.5 py-2 rounded-xl bg-[#202124] dark:bg-[#F4F4F2] text-white dark:text-[#111214] text-xs font-semibold cursor-pointer"
                      >
                        Apply
                      </button>
                    </div>
                    {appliedCoupon && (
                      <div className="mt-2 flex items-center justify-between text-xs text-emerald-700 dark:text-emerald-400">
                        <span>{appliedCoupon.code} applied (-{formatCurrency(totals.discount)})</span>
                        <button type="button" onClick={() => setAppliedCoupon(null)} className="underline cursor-pointer">
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="p-6 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Item subtotal</span>
                    <span className="font-mono tabular-nums">{formatCurrency(totals.subtotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Delivery fee</span>
                    <span className="font-mono tabular-nums">
                      {totals.deliveryFee === 0 ? 'Free' : formatCurrency(totals.deliveryFee)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-neutral-500">Taxes (5%)</span>
                    <span className="font-mono tabular-nums">{formatCurrency(totals.tax)}</span>
                  </div>
                  {totals.discount > 0 && (
                    <div className="flex justify-between text-emerald-600">
                      <span>Discount</span>
                      <span className="font-mono tabular-nums">-{formatCurrency(totals.discount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between pt-2 border-t border-neutral-200 dark:border-neutral-800 text-sm font-bold">
                    <span>Total</span>
                    <span className="font-mono tabular-nums">{formatCurrency(totals.total)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCheckoutOpen(true)}
                    className="mt-3 w-full py-3 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] text-white text-sm font-semibold cursor-pointer"
                  >
                    Proceed to Checkout
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Checkout Modal */}
      {checkoutOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4" role="dialog" aria-modal="true" aria-label="Checkout">
          <form
            onSubmit={handleCheckoutSubmit}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#181A1E] border border-neutral-200 dark:border-neutral-800 p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Confirm order</h2>
              <button type="button" onClick={() => setCheckoutOpen(false)} aria-label="Close checkout">
                <X className="w-4 h-4 text-neutral-400" />
              </button>
            </div>
            <div>
              <label htmlFor="checkout-addr" className="block text-xs font-medium text-neutral-500 mb-1">
                Delivery Address
              </label>
              <input
                id="checkout-addr"
                type="text"
                required
                value={deliveryAddress}
                onChange={(e) => setDeliveryAddress(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent"
              />
            </div>
            <div>
              <div className="text-xs font-medium text-neutral-500 mb-1.5">Payment Method</div>
              <div className="grid grid-cols-2 gap-2">
                {(['UPI', 'CARD', 'WALLET', 'COD'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMethod(m)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                      paymentMethod === m
                        ? 'border-[#E94B3C] bg-[#E94B3C]/8 text-[#E94B3C]'
                        : 'border-neutral-200 dark:border-neutral-700'
                    }`}
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    {m === 'COD' ? 'Cash on delivery' : m}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-neutral-500 mt-1.5">
                Online methods execute a real HMAC-SHA256 verified webhook before kitchen acceptance.
              </p>
            </div>
            <div>
              <label htmlFor="checkout-note" className="block text-xs font-medium text-neutral-500 mb-1">
                Special Instructions (Optional)
              </label>
              <input
                id="checkout-note"
                type="text"
                value={specialInstructions}
                onChange={(e) => setSpecialInstructions(e.target.value)}
                placeholder="No cutlery, ring gate bell..."
                className="w-full px-3.5 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-transparent"
              />
            </div>
            <div className="flex justify-between items-center pt-3 border-t border-neutral-200 dark:border-neutral-800 text-sm font-bold">
              <span>Payable Total</span>
              <span className="font-mono tabular-nums">{formatCurrency(totals.total)}</span>
            </div>
            <button
              type="submit"
              disabled={placingOrder}
              className="w-full py-3 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
            >
              {placingOrder ? 'Placing order...' : `Place Order · ${formatCurrency(totals.total)}`}
            </button>
          </form>
        </div>
      )}

      {/* Receipt Modal */}
      {receiptOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Order receipt">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#181A1E] border border-neutral-200 dark:border-neutral-800 p-6">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div className="flex items-center gap-2 text-emerald-600 text-sm font-semibold">
                <CheckCircle2 className="w-4 h-4" />
                Order Receipt
              </div>
              <button type="button" onClick={() => setReceiptOrder(null)} aria-label="Close receipt">
                <X className="w-4 h-4 text-neutral-400" />
              </button>
            </div>
            <div className="mt-4 text-xs space-y-1 text-neutral-500">
              <div className="font-mono text-[#202124] dark:text-white font-semibold">{receiptOrder.id}</div>
              <div>{receiptOrder.restaurantName}</div>
              <div className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3" />
                {new Date(receiptOrder.placedAt).toLocaleString('en-IN')}
              </div>
            </div>
            <div className="my-4 py-3 border-y border-neutral-100 dark:border-neutral-800 space-y-2 text-xs">
              {receiptOrder.items.map((item, idx) => (
                <div key={idx} className="flex justify-between">
                  <span>{item.quantity}× {item.name}</span>
                  <span className="font-mono tabular-nums">{formatCurrency(item.lineTotal)}</span>
                </div>
              ))}
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between"><span className="text-neutral-500">Subtotal</span><span className="font-mono">{formatCurrency(receiptOrder.subtotal)}</span></div>
              <div className="flex justify-between"><span className="text-neutral-500">Tax</span><span className="font-mono">{formatCurrency(receiptOrder.tax)}</span></div>
              <div className="flex justify-between"><span className="text-neutral-500">Delivery</span><span className="font-mono">{formatCurrency(receiptOrder.deliveryFee)}</span></div>
              {receiptOrder.discount > 0 && (
                <div className="flex justify-between text-emerald-600"><span>Discount</span><span className="font-mono">-{formatCurrency(receiptOrder.discount)}</span></div>
              )}
              <div className="flex justify-between pt-2 border-t border-neutral-100 dark:border-neutral-800 text-sm font-bold">
                <span>Total ({receiptOrder.paymentStatus})</span>
                <span className="font-mono tabular-nums">{formatCurrency(receiptOrder.total)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Floating Bottom Cart Summary Bar */}
      {cartCount > 0 && !cartOpen && !checkoutOpen && tab === 'discover' && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 w-[calc(100%-2rem)] max-w-lg">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="w-full flex items-center justify-between gap-4 px-5 py-3 rounded-2xl bg-[#202124] dark:bg-[#F4F4F2] text-white dark:text-[#111214] shadow-xl shadow-black/25 hover:scale-[1.01] active:scale-[0.99] transition-transform cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span
                key={cartBounceTick}
                className={`inline-flex items-center justify-center min-w-[26px] h-6 px-1.5 rounded-lg bg-[#E94B3C] text-white font-mono text-xs font-bold tabular-nums shrink-0 ${
                  cartBounceTick > 0 ? 'animate-cart-bounce' : ''
                }`}
              >
                {cartCount}
              </span>
              <div className="text-left min-w-0">
                <div className="text-xs font-semibold truncate">{cart[0]?.restaurantName}</div>
                <div className="text-[11px] opacity-75 font-mono tabular-nums">
                  {formatCurrency(totals.total)} incl. taxes & delivery
                </div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#FF9F43] dark:text-[#E94B3C] whitespace-nowrap shrink-0">
              <ShoppingBag className="w-3.5 h-3.5" />
              View Cart
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
