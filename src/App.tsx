import { useCallback, useEffect, useState } from 'react';
import { LogOut, Moon, Sun } from 'lucide-react';
import {
  apiRequest,
  setAuthTokens,
  type PublicUser,
  type RestaurantSummary,
  type TrendingDish,
  type UserRole,
} from './lib/api';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthModal } from './components/AuthModal';
import { CustomerApp } from './components/CustomerApp';
import { LandingPage } from './components/LandingPage';
import { RestaurantDashboard } from './components/RestaurantDashboard';
import { RiderDashboard } from './components/RiderDashboard';
import { ToastViewport, type ToastItem } from './components/Toast';

type ViewMode = 'landing' | 'customer' | 'restaurant' | 'rider' | 'admin';

export default function App() {
  const [darkMode, setDarkMode] = useState(false);
  const [view, setView] = useState<ViewMode>('landing');
  const [user, setUser] = useState<PublicUser | null>(null);
  const [authModal, setAuthModal] = useState<{
    open: boolean;
    mode: 'login' | 'register';
    role: 'CUSTOMER' | 'RESTAURANT' | 'RIDER';
  }>({ open: false, mode: 'login', role: 'CUSTOMER' });

  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [trendingDishes, setTrendingDishes] = useState<TrendingDish[]>([]);
  const [initialSearch, setInitialSearch] = useState('');
  const [initialRestId, setInitialRestId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((type: ToastItem['type'], message: string) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  // Load & refresh public catalog from live backend API
  const refreshCatalog = useCallback(() => {
    Promise.all([
      apiRequest<{ restaurants: RestaurantSummary[] }>('/api/restaurants'),
      apiRequest<{ dishes: TrendingDish[] }>('/api/dishes/trending'),
    ])
      .then(([restRes, dishRes]) => {
        setRestaurants(restRes.restaurants);
        setTrendingDishes(dishRes.dishes);
      })
      .catch(() => {
        pushToast('error', 'Unable to connect to Tomato Live API.');
      });
  }, [pushToast]);

  useEffect(() => {
    if (view === 'landing' || view === 'customer') {
      refreshCatalog();
    }
  }, [view, refreshCatalog]);

  const roleToView = (role: UserRole): ViewMode => {
    if (role === 'RESTAURANT') return 'restaurant';
    if (role === 'RIDER') return 'rider';
    if (role === 'ADMIN') return 'admin';
    return 'customer';
  };

  const handleAuthenticated = (authenticatedUser: PublicUser) => {
    setUser(authenticatedUser);
    setView(roleToView(authenticatedUser.role));
  };

  const handleQuickDemoEnter = async (role: UserRole) => {
    try {
      const res = await apiRequest<{ user: PublicUser; accessToken: string; refreshToken: string }>(
        '/api/auth/demo-login',
        {
          method: 'POST',
          body: JSON.stringify({ role }),
        },
      );
      setAuthTokens(res.accessToken, res.refreshToken);
      setUser(res.user);
      setView(roleToView(role));
      pushToast('success', `Entered ${role.toLowerCase()} workspace as ${res.user.name}.`);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Unable to switch workspace.');
    }
  };

  const handleSignOut = () => {
    setAuthTokens(null, null);
    setUser(null);
    setView('landing');
    pushToast('info', 'Signed out cleanly.');
  };

  const renderWorkspaceHeader = () => (
    <header className="sticky top-0 z-40 bg-white/92 dark:bg-[#121417]/92 backdrop-blur-md border-b border-neutral-200 dark:border-neutral-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
        <button
          type="button"
          onClick={() => setView('landing')}
          className="font-display text-lg font-extrabold tracking-tight text-[#E94B3C] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Tomato Live
        </button>

        {/* Workspace Switcher Links */}
        <nav className="hidden md:flex items-center gap-6 text-xs font-semibold text-neutral-600 dark:text-neutral-300">
          <button
            type="button"
            onClick={() => setView('customer')}
            className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              view === 'customer' ? 'text-[#E94B3C]' : 'hover:text-[#202124] dark:hover:text-white'
            }`}
          >
            Customer
          </button>
          <button
            type="button"
            onClick={() =>
              user?.role === 'RESTAURANT' ? setView('restaurant') : handleQuickDemoEnter('RESTAURANT')
            }
            className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              view === 'restaurant' ? 'text-[#E94B3C]' : 'hover:text-[#202124] dark:hover:text-white'
            }`}
          >
            Restaurant
          </button>
          <button
            type="button"
            onClick={() =>
              user?.role === 'RIDER' ? setView('rider') : handleQuickDemoEnter('RIDER')
            }
            className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              view === 'rider' ? 'text-[#E94B3C]' : 'hover:text-[#202124] dark:hover:text-white'
            }`}
          >
            Rider
          </button>
          <button
            type="button"
            onClick={() =>
              user?.role === 'ADMIN' ? setView('admin') : handleQuickDemoEnter('ADMIN')
            }
            className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              view === 'admin' ? 'text-[#E94B3C]' : 'hover:text-[#202124] dark:hover:text-white'
            }`}
          >
            Admin
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <select
            aria-label="Switch workspace"
            value={view}
            onChange={(e) => {
              const target = e.target.value as ViewMode;
              if (target === 'customer') setView('customer');
              else if (target === 'restaurant') {
                if (user?.role === 'RESTAURANT') setView('restaurant');
                else handleQuickDemoEnter('RESTAURANT');
              } else if (target === 'rider') {
                if (user?.role === 'RIDER') setView('rider');
                else handleQuickDemoEnter('RIDER');
              } else if (target === 'admin') {
                if (user?.role === 'ADMIN') setView('admin');
                else handleQuickDemoEnter('ADMIN');
              } else setView('landing');
            }}
            className="md:hidden px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-transparent text-xs font-semibold"
          >
            <option value="customer">Customer</option>
            <option value="restaurant">Restaurant</option>
            <option value="rider">Rider</option>
            <option value="admin">Admin</option>
          </select>
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label="Toggle color theme"
            className="p-2 rounded-lg text-neutral-500 hover:text-[#202124] dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          {user ? (
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModal({ open: true, mode: 'login', role: 'CUSTOMER' })}
              className="px-3.5 py-2 rounded-xl bg-[#202124] dark:bg-[#F4F4F2] text-white dark:text-[#111214] text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
          )}
        </div>
      </div>
    </header>
  );

  return (
    <div className="min-h-screen bg-[#FAFAF8] dark:bg-[#0F1012] text-[#202124] dark:text-[#F4F4F2]">
      {view === 'landing' ? (
        <LandingPage
          restaurants={restaurants}
          trendingDishes={trendingDishes}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          onOpenAuth={(mode, role = 'CUSTOMER') => setAuthModal({ open: true, mode, role })}
          onExplore={(q = '') => {
            setInitialSearch(q);
            setInitialRestId(null);
            setView('customer');
          }}
          onOpenRestaurant={(restId) => {
            setInitialRestId(restId);
            setView('customer');
          }}
          onQuickDemoEnter={handleQuickDemoEnter}
        />
      ) : (
        <>
          {renderWorkspaceHeader()}
          <main>
            {view === 'customer' && (
              <CustomerApp
                user={user}
                restaurants={restaurants}
                initialSearch={initialSearch}
                initialRestaurantId={initialRestId}
                onRequireAuth={() => setAuthModal({ open: true, mode: 'login', role: 'CUSTOMER' })}
                onToast={pushToast}
              />
            )}
            {view === 'restaurant' && user && (
              <RestaurantDashboard
                user={user}
                onToast={pushToast}
                onCatalogChange={refreshCatalog}
              />
            )}
            {view === 'rider' && user && (
              <RiderDashboard user={user} onToast={pushToast} />
            )}
            {view === 'admin' && user && (
              <AdminDashboard onToast={pushToast} />
            )}
          </main>
        </>
      )}

      <AuthModal
        open={authModal.open}
        initialMode={authModal.mode}
        initialRole={authModal.role}
        onClose={() => setAuthModal((m) => ({ ...m, open: false }))}
        onAuthenticated={handleAuthenticated}
        onToast={pushToast}
      />

      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
