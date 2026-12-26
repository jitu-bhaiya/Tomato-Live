import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Clock,
  MapPin,
  MessageSquare,
  Moon,
  Search,
  Smartphone,
  Star,
  Sun,
  UtensilsCrossed,
} from 'lucide-react';
import {
  formatCurrency,
  type RestaurantSummary,
  type TrendingDish,
} from '../lib/api';
import { LiveCityMap, type MapMarker } from './LiveCityMap';
import { SafeImage } from './SafeImage';

interface LandingPageProps {
  restaurants: RestaurantSummary[];
  trendingDishes: TrendingDish[];
  darkMode: boolean;
  onToggleTheme: () => void;
  onOpenAuth: (mode: 'login' | 'register', role?: 'CUSTOMER' | 'RESTAURANT' | 'RIDER') => void;
  onExplore: (initialQuery?: string) => void;
  onOpenRestaurant: (restaurantId: string) => void;
  onQuickDemoEnter: (role: 'CUSTOMER' | 'RESTAURANT' | 'RIDER' | 'ADMIN') => void;
}

const PREVIEW_MARKERS: MapMarker[] = [
  {
    id: 'preview_rest',
    type: 'restaurant',
    label: 'Spice Route Kitchen',
    sublabel: 'Order ready for pickup',
    location: { lat: 26.2442, lng: 73.0168 },
  },
  {
    id: 'preview_rider',
    type: 'rider_busy',
    label: 'Rohan Sharma',
    sublabel: 'EV Scooter · 1.4 km remaining',
    location: { lat: 26.2411, lng: 73.0218 },
    heading: 122,
  },
  {
    id: 'preview_cust',
    type: 'customer',
    label: 'Shastri Nagar',
    sublabel: 'Delivery destination',
    location: { lat: 26.2389, lng: 73.0285 },
  },
];

export function LandingPage({
  restaurants,
  trendingDishes,
  darkMode,
  onToggleTheme,
  onOpenAuth,
  onExplore,
  onOpenRestaurant,
  onQuickDemoEnter,
}: LandingPageProps) {
  const [searchQuery, setSearchQuery] = useState('');

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    onExplore(searchQuery.trim());
  };

  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1012] text-[#202124] dark:text-[#F4F4F2]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-[#FAFAF8]/92 dark:bg-[#0F1012]/92 backdrop-blur-md border-b border-neutral-200/80 dark:border-neutral-800/80">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-extrabold tracking-tight text-[#E94B3C] whitespace-nowrap shrink-0"
          >
            Tomato Live
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-neutral-600 dark:text-neutral-300">
            <a href="#restaurants" className="hover:text-[#202124] dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Restaurants
            </a>
            <a href="#how-it-works" className="hover:text-[#202124] dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              How It Works
            </a>
            <a href="#tracking" className="hover:text-[#202124] dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Live Tracking
            </a>
            <a href="#partners" className="hover:text-[#202124] dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              Partners
            </a>
          </nav>

          <button
            type="button"
            onClick={() => onOpenAuth('login')}
            className="px-4 py-2 rounded-xl bg-[#202124] dark:bg-[#F4F4F2] text-white dark:text-[#111214] text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sign In
          </button>
        </div>
      </header>

      <main id="top">
        {/* Hero Section */}
        <section className="max-w-7xl mx-auto px-6 pt-12 pb-16 lg:pt-16 lg:pb-20">
          <div className="grid lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-xs font-semibold tracking-wide text-[#E94B3C] mb-4">
                Jodhpur · Real-time food delivery & intelligent dispatch
              </p>
              <h1
                className="font-display font-extrabold tracking-tight text-[#202124] dark:text-[#F4F4F2] leading-[1.08] max-w-xl"
                style={{ fontSize: 'clamp(2.35rem, 4.2vw, 3.75rem)', textWrap: 'balance' }}
              >
                Your Favorite Food. Delivered Smarter.
              </h1>
              <p className="mt-5 text-base sm:text-lg text-neutral-600 dark:text-neutral-400 leading-relaxed max-w-lg">
                Discover amazing restaurants, enjoy delicious food, and track every delivery live with Tomato Live.
              </p>

              {/* Search Bar */}
              <form onSubmit={handleSearch} className="mt-8 flex flex-col sm:flex-row gap-2.5 max-w-lg">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search restaurants, butter chicken, pizza..."
                    aria-label="Search restaurants and cuisines"
                    className="w-full pl-10 pr-4 py-3 text-sm rounded-xl bg-white dark:bg-[#181A1E] border border-neutral-200 dark:border-neutral-800 text-[#202124] dark:text-[#F4F4F2] placeholder:text-neutral-400 shadow-xs focus:outline-none focus:ring-2 focus:ring-[#E94B3C]/35 focus:border-[#E94B3C] transition-shadow"
                  />
                </div>
                <button
                  type="submit"
                  className="px-6 py-3 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] active:scale-[0.98] text-white text-sm font-semibold shadow-sm shadow-[#E94B3C]/20 transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Find Food
                </button>
              </form>

              {/* Quick cuisine jump links */}
              <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-neutral-500 dark:text-neutral-400 max-w-lg">
                <span className="font-medium text-neutral-400 dark:text-neutral-500">Popular:</span>
                {['North Indian', 'Pizza', 'Ramen', 'Burgers', 'Sushi'].map((cuisine, idx) => (
                  <span key={cuisine} className="inline-flex items-center gap-3">
                    {idx > 0 && <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">·</span>}
                    <button
                      type="button"
                      onClick={() => onExplore(cuisine)}
                      className="hover:text-[#E94B3C] font-medium transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {cuisine}
                    </button>
                  </span>
                ))}
              </div>

              {/* CTAs */}
              <div className="mt-7 flex flex-wrap items-center gap-5">
                <button
                  type="button"
                  onClick={() => onExplore()}
                  className="group inline-flex items-center gap-2 text-sm font-semibold text-[#202124] dark:text-[#F4F4F2] hover:text-[#E94B3C] transition-colors cursor-pointer"
                >
                  Explore Restaurants
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                </button>
                <span className="text-neutral-300 dark:text-neutral-700" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => onOpenAuth('register', 'RESTAURANT')}
                  className="text-sm font-medium text-neutral-600 dark:text-neutral-400 hover:text-[#202124] dark:hover:text-white transition-colors cursor-pointer"
                >
                  Become a Partner
                </button>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="group relative h-[320px] sm:h-[400px] lg:h-full lg:min-h-[450px] rounded-2xl overflow-hidden border border-neutral-200/80 dark:border-neutral-800 shadow-lg shadow-black/[0.06] dark:shadow-black/40">
                <SafeImage
                  src="/src/assets/images/hero_food_table_1798138216061.jpg"
                  alt="Artisan wood-fired pizza and butter chicken feast on stone table"
                  className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
                <div className="absolute bottom-6 left-6 right-6 flex items-end justify-between text-white gap-4">
                  <div>
                    <div className="text-xs text-white/80 font-medium">Featured Tonight</div>
                    <div className="font-display text-xl font-bold leading-snug mt-0.5">
                      Spice Route Kitchen & Forno Bellini
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono tabular-nums text-xl font-semibold">18 min</div>
                    <div className="text-[11px] text-white/75">avg. prep window</div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Full-width Operational Metrics Strip */}
          <div className="mt-12 grid grid-cols-2 md:grid-cols-4 gap-6 pt-8 border-t border-neutral-200 dark:border-neutral-800">
            <div>
              <div className="font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-[#202124] dark:text-[#F4F4F2]">
                50,000+
              </div>
              <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                Daily orders capacity per city
              </div>
            </div>
            <div>
              <div className="font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-[#202124] dark:text-[#F4F4F2]">
                30 sec
              </div>
              <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                Rider offer acceptance window
              </div>
            </div>
            <div>
              <div className="font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-[#202124] dark:text-[#F4F4F2]">
                5 sec
              </div>
              <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                Real-time GPS tracking cadence
              </div>
            </div>
            <div>
              <div className="font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-[#202124] dark:text-[#F4F4F2]">
                0%
              </div>
              <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                Double-assignment tolerance
              </div>
            </div>
          </div>
        </section>

        {/* Popular Restaurants */}
        <section id="restaurants" className="max-w-7xl mx-auto px-6 py-16 border-t border-neutral-200/80 dark:border-neutral-800/80">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
                Popular restaurants
              </h2>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
                Handpicked kitchens around Sardarpura, Ratanada, and Shastri Nagar.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onExplore()}
              className="text-sm font-semibold text-[#E94B3C] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              View full catalog
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {restaurants.slice(0, 6).map((rest) => (
              <button
                key={rest.id}
                type="button"
                onClick={() => onOpenRestaurant(rest.id)}
                className="group text-left rounded-2xl overflow-hidden bg-white dark:bg-[#16181C] border border-neutral-200/90 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700 hover:-translate-y-1 hover:shadow-xl hover:shadow-black/[0.06] dark:hover:shadow-black/40 transition-all duration-200 ease-out cursor-pointer"
              >
                <div className="h-52 overflow-hidden bg-neutral-100 dark:bg-neutral-800 relative">
                  <SafeImage
                    src={rest.imageUrl}
                    alt={rest.name}
                    className="w-full h-full object-cover group-hover:scale-[1.05] transition-transform duration-300 ease-out"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/20 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200" />
                </div>
                <div className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-display text-base font-bold text-[#202124] dark:text-[#F4F4F2] group-hover:text-[#E94B3C] transition-colors truncate">
                      {rest.name}
                    </h3>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums text-xs font-semibold text-[#202124] dark:text-[#F4F4F2] shrink-0">
                      <Star className="w-3.5 h-3.5 fill-[#FF9F43] text-[#FF9F43]" />
                      {rest.rating.toFixed(1)}
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 flex items-center gap-1.5 flex-wrap">
                    <span>{rest.cuisine.slice(0, 2).join(', ')}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{rest.avgPrepMinutes} min</span>
                    <span aria-hidden="true">·</span>
                    <span>{'₹'.repeat(rest.priceLevel)}</span>
                  </div>
                  <p className="mt-2.5 text-xs text-neutral-600 dark:text-neutral-400 line-clamp-2 leading-relaxed">
                    {rest.description}
                  </p>
                </div>
              </button>
            ))}

            {restaurants.length > 0 && restaurants.length < 6 && (
              <button
                type="button"
                onClick={() => onOpenAuth('register', 'RESTAURANT')}
                className="group text-left rounded-2xl p-6 sm:p-7 bg-[#202124] dark:bg-[#191C22] text-white border border-transparent dark:border-neutral-800 hover:-translate-y-1 hover:shadow-xl hover:shadow-black/15 transition-all duration-200 ease-out flex flex-col justify-between cursor-pointer"
              >
                <div>
                  <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center mb-5">
                    <UtensilsCrossed className="w-5 h-5 text-[#FF9F43]" />
                  </div>
                  <div className="text-xs font-semibold text-[#FF9F43] tracking-wide">
                    For local kitchens
                  </div>
                  <h3 className="font-display text-xl font-bold leading-snug mt-2" style={{ textWrap: 'balance' }}>
                    Own a restaurant in Jodhpur?
                  </h3>
                  <p className="text-sm text-white/75 mt-2.5 leading-relaxed">
                    Accept verified orders, update menus in seconds, and let Tomato Live dispatch the nearest rider the moment food is ready.
                  </p>
                </div>
                <div className="mt-6 inline-flex items-center gap-2 text-sm font-semibold text-white group-hover:text-[#FF9F43] transition-colors">
                  Register your kitchen
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                </div>
              </button>
            )}
          </div>
        </section>

        {/* Trending Dishes (deduplicated by image so every card stands out) */}
        <section className="max-w-7xl mx-auto px-6 py-16 border-t border-neutral-200/80 dark:border-neutral-800/80">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight" style={{ textWrap: 'balance' }}>
                Trending dishes today
              </h2>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
                Most ordered plates prepared fresh and dispatched the moment they leave the pass.
              </p>
            </div>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {(() => {
              const seenImgs = new Set<string>();
              const uniqueDishes: TrendingDish[] = [];
              for (const dish of trendingDishes) {
                if (seenImgs.has(dish.imageUrl)) continue;
                seenImgs.add(dish.imageUrl);
                uniqueDishes.push(dish);
                if (uniqueDishes.length >= 4) break;
              }
              const displayDishes =
                uniqueDishes.length >= 4 ? uniqueDishes : trendingDishes.slice(0, 4);

              return displayDishes.map((dish) => (
                <button
                  key={dish.id}
                  type="button"
                  onClick={() => onOpenRestaurant(dish.restaurantId)}
                  className="text-left group rounded-2xl overflow-hidden bg-white dark:bg-[#16181C] border border-neutral-200/90 dark:border-neutral-800 hover:border-[#E94B3C]/45 hover:-translate-y-1 hover:shadow-lg hover:shadow-black/[0.05] dark:hover:shadow-black/35 transition-all duration-200 ease-out cursor-pointer"
                >
                  <div className="h-44 overflow-hidden bg-neutral-100 dark:bg-neutral-800">
                    <SafeImage
                      src={dish.imageUrl}
                      alt={dish.name}
                      className="w-full h-full object-cover group-hover:scale-[1.05] transition-transform duration-300 ease-out"
                    />
                  </div>
                  <div className="p-4">
                    <div className="flex items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400 min-w-0">
                      <span
                        aria-label={dish.isVeg ? 'Vegetarian' : 'Non-vegetarian'}
                        className={`inline-flex items-center justify-center w-3 h-3 rounded-[2px] border shrink-0 ${
                          dish.isVeg ? 'border-emerald-600' : 'border-rose-600'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            dish.isVeg ? 'bg-emerald-600' : 'bg-rose-600'
                          }`}
                        />
                      </span>
                      <span className="truncate">{dish.restaurantName}</span>
                    </div>
                    <div className="font-display text-sm font-bold text-[#202124] dark:text-[#F4F4F2] mt-1.5 truncate group-hover:text-[#E94B3C] transition-colors">
                      {dish.name}
                    </div>
                    <div className="mt-3 pt-2.5 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between">
                      <span className="font-mono tabular-nums text-sm font-semibold text-[#202124] dark:text-[#F4F4F2]">
                        {formatCurrency(dish.price)}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#E94B3C]">
                        Order
                        <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </div>
                </button>
              ));
            })()}
          </div>
        </section>

        {/* How Tomato Live Works */}
        <section id="how-it-works" className="max-w-7xl mx-auto px-6 py-16 border-t border-neutral-200/80 dark:border-neutral-800/80">
          <div className="max-w-2xl mb-10">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
              Built for reliability from kitchen to doorstep
            </h2>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-2">
              Every step runs through verified state transitions, spatial rider matching, and idempotent payment webhooks.
            </p>
          </div>
          <div className="grid md:grid-cols-3 gap-8">
            <div className="pt-5 border-t border-neutral-300 dark:border-neutral-700">
              <div className="font-mono text-xs text-[#E94B3C] font-semibold mb-2">01</div>
              <h3 className="font-display text-lg font-bold">Verified Checkout</h3>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-2 leading-relaxed">
                Orders enforce idempotency keys and HMAC-SHA256 signed payment webhooks before a kitchen accepts preparation.
              </p>
            </div>
            <div className="pt-5 border-t border-neutral-300 dark:border-neutral-700">
              <div className="font-mono text-xs text-[#E94B3C] font-semibold mb-2">02</div>
              <h3 className="font-display text-lg font-bold">Spatial Rider Dispatch</h3>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-2 leading-relaxed">
                When marked ready, Tomato Live queries nearby available riders, checks capacity, and atomically offers delivery with a 30-second countdown.
              </p>
            </div>
            <div className="pt-5 border-t border-neutral-300 dark:border-neutral-700">
              <div className="font-mono text-xs text-[#E94B3C] font-semibold mb-2">03</div>
              <h3 className="font-display text-lg font-bold">Live Tracking & AI Care</h3>
              <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-2 leading-relaxed">
                Server-Sent Events stream real rider GPS coordinates and recalculated ETAs. AI support queries live order tools—never guesses.
              </p>
            </div>
          </div>
        </section>

        {/* Live Tracking + AI Support Asymmetric Showcase */}
        <section id="tracking" className="max-w-7xl mx-auto px-6 py-16 border-t border-neutral-200/80 dark:border-neutral-800/80">
          <div className="grid lg:grid-cols-12 gap-8 items-stretch">
            <div className="lg:col-span-7 flex flex-col">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
                Real-time delivery map
              </h2>
              <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1.5 mb-5">
                Follow every turn from restaurant pickup to your building entrance with live GPS bearings and route progress.
              </p>
              <LiveCityMap
                markers={PREVIEW_MARKERS}
                secondaryRoute={[PREVIEW_MARKERS[0].location, PREVIEW_MARKERS[1].location]}
                route={[PREVIEW_MARKERS[1].location, PREVIEW_MARKERS[2].location]}
                heightClass="h-[340px] flex-1"
                title="Live delivery tracking showcase"
              />
            </div>

            <div className="lg:col-span-5 flex flex-col justify-between rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8">
              <div>
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#E94B3C] mb-3">
                  <MessageSquare className="w-4 h-4" />
                  Grounded AI Support
                </div>
                <h3 className="font-display text-xl font-bold leading-snug">
                  Answers backed by real order and GPS tools
                </h3>
                <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-2 leading-relaxed">
                  Ask where your food is or why arrival shifted. Support inspects order status, rider coordinates, live ETA, and delay classification directly from your account.
                </p>

                <div className="mt-6 space-y-3 text-sm">
                  <div className="rounded-xl bg-[#FAFAF8] dark:bg-[#101215] border border-neutral-200/80 dark:border-neutral-800 px-4 py-3 text-neutral-700 dark:text-neutral-300">
                    Where is my butter chicken order right now?
                  </div>
                  <div className="rounded-xl bg-[#202124] dark:bg-[#23262E] text-white px-4 py-3 leading-relaxed">
                    Rohan Sharma picked up your order from Spice Route Kitchen and is 1.4 km away. Your current ETA is 6 minutes with no active delays.
                    <div className="mt-2 text-[11px] font-mono text-white/60">
                      Tools: get_order_status · get_rider_location · calculate_eta
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onQuickDemoEnter('CUSTOMER')}
                className="mt-6 inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl border border-neutral-200 dark:border-neutral-700 text-sm font-semibold hover:border-[#E94B3C] hover:text-[#E94B3C] transition-colors cursor-pointer"
              >
                Try Live Tracking Workspace
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </section>

        {/* Partner & Rider Registration + Workspaces */}
        <section id="partners" className="max-w-7xl mx-auto px-6 py-16 border-t border-neutral-200/80 dark:border-neutral-800/80">
          <div className="grid md:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-8 flex flex-col justify-between">
              <div>
                <div className="text-xs font-semibold text-[#E94B3C] mb-2">Restaurant Partners</div>
                <h3 className="font-display text-2xl font-bold">Manage kitchens without dispatch chaos</h3>
                <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-2 leading-relaxed">
                  Accept verified orders, adjust prep times, update live menus, and press READY to dispatch the nearest available rider automatically.
                </p>
              </div>
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onOpenAuth('register', 'RESTAURANT')}
                  className="px-4 py-2.5 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  Register Restaurant
                </button>
                <button
                  type="button"
                  onClick={() => onQuickDemoEnter('RESTAURANT')}
                  className="px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                >
                  Open Restaurant Dashboard
                </button>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-8 flex flex-col justify-between">
              <div>
                <div className="text-xs font-semibold text-[#FF9F43] mb-2">Delivery Riders</div>
                <h3 className="font-display text-2xl font-bold">Smart offers with clear earnings</h3>
                <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-2 leading-relaxed">
                  Go online with one tap, review pickup and drop distances during the 30-second offer window, and track daily payouts transparently.
                </p>
              </div>
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onOpenAuth('register', 'RIDER')}
                  className="px-4 py-2.5 rounded-xl bg-[#202124] dark:bg-[#F4F4F2] text-white dark:text-[#111214] text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
                >
                  Join as Rider
                </button>
                <button
                  type="button"
                  onClick={() => onQuickDemoEnter('RIDER')}
                  className="px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                >
                  Open Rider Dashboard
                </button>
              </div>
            </div>
          </div>

          {/* Testimonials */}
          <div className="mt-12 grid md:grid-cols-3 gap-6">
            {[
              {
                quote: 'Dispatch dropped our rider wait times from 11 minutes to under 3 during Friday dinner rush.',
                author: 'Vikram Singh',
                role: 'Owner, Spice Route Kitchen',
              },
              {
                quote: 'Seeing the rider actually turn down Sardarpura Road with live ETA beats every generic progress bar.',
                author: 'Priya Rathore',
                role: 'Customer, Ratanada',
              },
              {
                quote: 'Clear pickup distance and payout before accepting an offer makes evening shifts predictable.',
                author: 'Rohan Sharma',
                role: 'EV Delivery Partner',
              },
            ].map((t) => (
              <blockquote
                key={t.author}
                className="rounded-2xl bg-white dark:bg-[#16181C] border border-neutral-200 dark:border-neutral-800 p-6"
              >
                <p className="text-sm text-[#202124] dark:text-neutral-200 leading-relaxed">
                  “{t.quote}”
                </p>
                <footer className="mt-4 text-xs text-neutral-500 dark:text-neutral-400">
                  <span className="font-semibold text-[#202124] dark:text-white">{t.author}</span>
                  <span aria-hidden="true"> · </span>
                  <span>{t.role}</span>
                </footer>
              </blockquote>
            ))}
          </div>
        </section>

        {/* Download App / Admin CTA Band */}
        <section className="max-w-7xl mx-auto px-6 pb-20">
          <div className="rounded-2xl bg-[#202124] dark:bg-[#17191E] text-white p-8 sm:p-12 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
            <div className="max-w-xl">
              <div className="inline-flex items-center gap-2 text-xs font-medium text-[#FF9F43] mb-3">
                <Smartphone className="w-4 h-4" />
                Order, Prepare, Deliver & Monitor
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
                Run every role from one real-time platform
              </h2>
              <p className="text-sm text-white/70 mt-2 leading-relaxed">
                Explore the live Customer app, Restaurant kitchen dashboard, Rider console, or Enterprise Admin dispatch center.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onQuickDemoEnter('CUSTOMER')}
                className="px-5 py-2.5 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                Order Food
              </button>
              <button
                type="button"
                onClick={() => onQuickDemoEnter('ADMIN')}
                className="px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                Admin Console
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121417]">
        <div className="max-w-7xl mx-auto px-6 py-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 text-xs text-neutral-500 dark:text-neutral-400">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="font-display font-bold text-sm text-[#202124] dark:text-[#F4F4F2]">
              Tomato Live
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5" />
              Jodhpur, India
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              24/7 Dispatch Engine
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <a href="/docs" className="hover:text-[#202124] dark:hover:text-white transition-colors">
              API Docs (/docs)
            </a>
            <button
              type="button"
              onClick={onToggleTheme}
              className="hover:text-[#202124] dark:hover:text-white transition-colors cursor-pointer"
            >
              {darkMode ? 'Light mode' : 'Dark mode'}
            </button>
            <span>© {new Date().getFullYear()} Tomato Live</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
