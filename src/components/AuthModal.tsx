import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X, ArrowRight, Bike, ChefHat, Mail, ShieldCheck, ShoppingBag, Smartphone } from 'lucide-react';
import { apiRequest, setAuthTokens, type PublicUser, type UserRole } from '../lib/api';
import { sanitizeIndianPhoneInput } from '../../shared/phone';

interface AuthModalProps {
  open: boolean;
  initialMode?: 'login' | 'register';
  initialRole?: 'CUSTOMER' | 'RESTAURANT' | 'RIDER';
  onClose: () => void;
  onAuthenticated: (user: PublicUser) => void;
  onToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export function AuthModal({
  open,
  initialMode = 'login',
  initialRole = 'CUSTOMER',
  onClose,
  onAuthenticated,
  onToast,
}: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [loginMethod, setLoginMethod] = useState<'otp' | 'email'>('otp');
  const [role, setRole] = useState<'CUSTOMER' | 'RESTAURANT' | 'RIDER'>(initialRole);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [demoOtp, setDemoOtp] = useState('');
  const [isExistingUser, setIsExistingUser] = useState(true);
  const [resendIn, setResendIn] = useState(0);
  const [expiresIn, setExpiresIn] = useState(0);
  const [formattedPhone, setFormattedPhone] = useState('');
  const [password, setPassword] = useState('');
  const [restaurantName, setRestaurantName] = useState('');
  const [vehicleType, setVehicleType] = useState<'BIKE' | 'SCOOTER' | 'EV'>('EV');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const otpInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setRole(initialRole);
    setError('');
    setLoading(false);
    setOtp('');
    setOtpSent(false);
    setDemoOtp('');
    setResendIn(0);
    setExpiresIn(0);
  }, [open, initialMode, initialRole]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (otpSent) {
      otpInputRef.current?.focus();
    }
  }, [otpSent]);

  useEffect(() => {
    if (resendIn <= 0 && expiresIn <= 0) return;
    const id = window.setInterval(() => {
      setResendIn((s) => (s <= 1 ? 0 : s - 1));
      setExpiresIn((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [resendIn, expiresIn]);

  if (!open) return null;

  const resetOtpState = () => {
    setOtp('');
    setOtpSent(false);
    setDemoOtp('');
    setResendIn(0);
    setExpiresIn(0);
    setError('');
  };

  const formatCountdown = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const handleSendOtp = async () => {
    setError('');
    const digits = sanitizeIndianPhoneInput(phone);
    if (digits.length !== 10) {
      setError('Enter a valid 10-digit mobile number.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{
        sent: boolean;
        phone: string;
        expiresInSeconds: number;
        isExistingUser: boolean;
        demoOtp: string;
      }>('/api/auth/otp/send', {
        method: 'POST',
        body: JSON.stringify({ phone: digits }),
      });
      setPhone(digits);
      setFormattedPhone(res.phone);
      setIsExistingUser(res.isExistingUser);
      setDemoOtp(res.demoOtp);
      setOtp('');
      setOtpSent(true);
      setResendIn(15);
      setExpiresIn(res.expiresInSeconds || 300);
      onToast('info', `Demo OTP sent: ${res.demoOtp}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (expiresIn <= 0) {
      setError('OTP expired. Tap Resend OTP to get a new code.');
      return;
    }
    if (!/^\d{6}$/.test(otp.trim())) {
      setError('Enter the 6-digit OTP.');
      return;
    }
    const trimmedName = name.trim();
    if (!isExistingUser && trimmedName.length > 0 && trimmedName.length < 2) {
      setError('Name must be at least 2 characters.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{
        user: PublicUser;
        isNewUser?: boolean;
        accessToken: string;
        refreshToken: string;
      }>('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          phone: sanitizeIndianPhoneInput(phone),
          otp: otp.trim(),
          name: !isExistingUser && trimmedName.length >= 2 ? trimmedName : undefined,
        }),
      });
      setAuthTokens(res.accessToken, res.refreshToken);
      onAuthenticated(res.user);
      onToast(
        'success',
        res.isNewUser
          ? `Account created! Welcome, ${res.user.name}.`
          : `Welcome back, ${res.user.name}.`,
      );
      resetOtpState();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'login' && loginMethod === 'otp') {
      if (!otpSent) {
        await handleSendOtp();
      } else {
        await handleVerifyOtp(e);
      }
      return;
    }
    setError('');
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await apiRequest<{ user: PublicUser; accessToken: string; refreshToken: string }>(
          '/api/auth/login',
          {
            method: 'POST',
            body: JSON.stringify({ email, password }),
          },
        );
        setAuthTokens(res.accessToken, res.refreshToken);
        onAuthenticated(res.user);
        onToast('success', `Welcome back, ${res.user.name}.`);
        onClose();
      } else {
        const res = await apiRequest<{ user: PublicUser; accessToken: string; refreshToken: string }>(
          '/api/auth/register',
          {
            method: 'POST',
            body: JSON.stringify({
              name,
              email,
              phone: phone || undefined,
              password,
              role,
              restaurantName: role === 'RESTAURANT' ? restaurantName : undefined,
              vehicleType: role === 'RIDER' ? vehicleType : undefined,
            }),
          },
        );
        setAuthTokens(res.accessToken, res.refreshToken);
        onAuthenticated(res.user);
        onToast('success', `Account created as ${res.user.role.toLowerCase()}.`);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async (demoRole: UserRole) => {
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest<{ user: PublicUser; accessToken: string; refreshToken: string }>(
        '/api/auth/demo-login',
        {
          method: 'POST',
          body: JSON.stringify({ role: demoRole }),
        },
      );
      setAuthTokens(res.accessToken, res.refreshToken);
      onAuthenticated(res.user);
      onToast('success', `Signed in to ${demoRole.toLowerCase()} workspace.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Account sign in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#181A1E] border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <h2 className="text-lg font-bold text-[#202124] dark:text-[#F4F4F2]">
              {mode === 'login' ? 'Sign in to Tomato Live' : 'Create your account'}
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Access ordering, restaurant kitchen, rider dispatch, or admin tools.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6">
          {/* Mode segmented tabs */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800/80 mb-4">
            <button
              type="button"
              aria-pressed={mode === 'login'}
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-white dark:bg-[#23262D] text-[#202124] dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-[#202124] dark:hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              aria-pressed={mode === 'register'}
              onClick={() => {
                setMode('register');
                resetOtpState();
              }}
              className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-white dark:bg-[#23262D] text-[#202124] dark:text-white shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-[#202124] dark:hover:text-white'
              }`}
            >
              Create Account
            </button>
          </div>

          {mode === 'login' && (
            <div className="grid grid-cols-2 gap-2 mb-4">
              <button
                type="button"
                aria-pressed={loginMethod === 'otp'}
                onClick={() => {
                  setLoginMethod('otp');
                  setError('');
                }}
                className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  loginMethod === 'otp'
                    ? 'border-[#E94B3C] bg-[#E94B3C]/8 text-[#E94B3C]'
                    : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                Mobile OTP
              </button>
              <button
                type="button"
                aria-pressed={loginMethod === 'email'}
                onClick={() => {
                  setLoginMethod('email');
                  setError('');
                }}
                className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  loginMethod === 'email'
                    ? 'border-[#E94B3C] bg-[#E94B3C]/8 text-[#E94B3C]'
                    : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800'
                }`}
              >
                <Mail className="w-3.5 h-3.5" />
                Email
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'login' && loginMethod === 'otp' ? (
              <>
                {!otpSent ? (
                  <div>
                    <label
                      htmlFor="auth-mobile-otp"
                      className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1"
                    >
                      Mobile Number
                    </label>
                    <div className="flex items-center rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121417] focus-within:ring-2 focus-within:ring-[#E94B3C]/40 focus-within:border-[#E94B3C] overflow-hidden">
                      <span className="px-3 py-2.5 text-sm font-medium text-neutral-500 dark:text-neutral-400 border-r border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800/50">
                        +91
                      </span>
                      <input
                        id="auth-mobile-otp"
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        required
                        value={phone}
                        onChange={(e) => setPhone(sanitizeIndianPhoneInput(e.target.value))}
                        placeholder="9829011223"
                        className="w-full px-3.5 py-2.5 text-sm bg-transparent text-[#202124] dark:text-[#F4F4F2] focus:outline-none tracking-wide"
                      />
                    </div>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1.5">
                      Demo mode: a dummy 6-digit OTP appears right after you tap Send OTP.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-neutral-600 dark:text-neutral-300">
                        OTP sent to <strong className="font-semibold text-[#202124] dark:text-white">{formattedPhone}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={resetOtpState}
                        className="font-medium text-[#E94B3C] hover:underline cursor-pointer"
                      >
                        Change
                      </button>
                    </div>

                    {demoOtp && (
                      <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60">
                        <div className="text-xs text-emerald-800 dark:text-emerald-200">
                          Demo OTP:{' '}
                          <span className="font-mono font-bold tracking-widest text-sm">{demoOtp}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setOtp(demoOtp);
                            setError('');
                          }}
                          className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
                        >
                          Auto-fill
                        </button>
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="auth-otp-code"
                        className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1"
                      >
                        Enter 6-digit OTP
                      </label>
                      <input
                        ref={otpInputRef}
                        id="auth-otp-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        required
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="••••••"
                        className="w-full px-3.5 py-2.5 text-center font-mono text-base font-semibold tracking-[0.4em] rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121417] text-[#202124] dark:text-[#F4F4F2] focus:outline-none focus:ring-2 focus:ring-[#E94B3C]/40 focus:border-[#E94B3C]"
                      />
                    </div>

                    {!isExistingUser && (
                      <div>
                        <label
                          htmlFor="auth-otp-name"
                          className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1"
                        >
                          Your Name (optional)
                        </label>
                        <input
                          id="auth-otp-name"
                          type="text"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          placeholder="Aarav Mehta"
                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121417] text-[#202124] dark:text-[#F4F4F2] focus:outline-none focus:ring-2 focus:ring-[#E94B3C]/40 focus:border-[#E94B3C]"
                        />
                      </div>
                    )}

                    <div className="flex items-center justify-between text-xs">
                      <span className={expiresIn > 0 ? 'text-neutral-500 dark:text-neutral-400' : 'text-[#E94B3C] font-medium'}>
                        {expiresIn > 0 ? `Expires in ${formatCountdown(expiresIn)}` : 'OTP expired'}
                      </span>
                      <button
                        type="button"
                        disabled={resendIn > 0 || loading}
                        onClick={handleSendOtp}
                        className="font-medium text-neutral-500 hover:text-[#E94B3C] disabled:opacity-60 disabled:hover:text-neutral-500 cursor-pointer disabled:cursor-not-allowed"
                      >
                        {resendIn > 0 ? `Resend OTP in ${resendIn}s` : 'Resend OTP'}
                      </button>
                    </div>
                  </>
                )}

                {error && (
                  <div role="alert" className="text-xs font-medium text-[#E94B3C] bg-[#E94B3C]/8 border border-[#E94B3C]/20 rounded-xl px-3.5 py-2.5">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading || (otpSent && expiresIn <= 0)}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  {loading
                    ? 'Please wait...'
                    : otpSent
                      ? 'Verify & Sign In'
                      : 'Send OTP'}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </>
            ) : (
              <>
                {mode === 'register' && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
                        Account Type
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {(['CUSTOMER', 'RESTAURANT', 'RIDER'] as const).map((r) => (
                          <button
                            key={r}
                            type="button"
                            aria-pressed={role === r}
                            onClick={() => setRole(r)}
                            className={`py-2 px-2 rounded-lg text-xs font-medium border transition-colors ${
                              role === r
                                ? 'border-[#E94B3C] bg-[#E94B3C]/8 text-[#E94B3C]'
                                : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800'
                            }`}
                          >
                            {r === 'CUSTOMER' ? 'Customer' : r === 'RESTAURANT' ? 'Restaurant' : 'Rider'}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label htmlFor="auth-name" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                        Full Name
                      </label>
                      <input
                        id="auth-name"
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Aarav Mehta"
                        className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121417] text-[#202124] dark:text-[#F4F4F2] focus:outline-none focus:ring-2 focus:ring-[#E94B3C]/40 focus:border-[#E94B3C]"
                      />
                    </div>

                    {role === 'RESTAURANT' && (
                      <div>
                        <label htmlFor="auth-rest" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                          Restaurant Name
                        </label>
                        <input
                          id="auth-rest"
                          type="text"
                          required
                          value={restaurantName}
                          onChange={(e) => setRestaurantName(e.target.value)}
                          placeholder="Saffron Courtyard"
                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121417] text-[#202124] dark:text-[#F4F4F2] focus:outline-none focus:ring-2 focus:ring-[#E94B3C]/40 focus:border-[#E94B3C]"
                        />
                      </div>
                    )}

                    {role === 'RIDER' && (
                      <div>
                        <label htmlFor="auth-vehicle" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                          Vehicle Type
                        </label>
                        <select
                          id="auth-vehicle"
                          value={vehicleType}
                          onChange={(e) => setVehicleType(e.target.value as 'BIKE' | 'SCOOTER' | 'EV')}
                          className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121417] text-[#202124] dark:text-[#F4F4F2] focus:outline-none focus:ring-2 focus:ring-[#E94B3C]/40 focus:border-[#E94B3C]"
                        >
                          <option value="EV">Electric Scooter (EV)</option>
                          <option value="SCOOTER">Scooter</option>
                          <option value="BIKE">Motorcycle</option>
                        </select>
                      </div>
                    )}

                    <div>
                      <label htmlFor="auth-phone" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                        Phone Number
                      </label>
                      <input
                        id="auth-phone"
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+91 98290 12345"
                        className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121417] text-[#202124] dark:text-[#F4F4F2] focus:outline-none focus:ring-2 focus:ring-[#E94B3C]/40 focus:border-[#E94B3C]"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label htmlFor="auth-email" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Email Address
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121417] text-[#202124] dark:text-[#F4F4F2] focus:outline-none focus:ring-2 focus:ring-[#E94B3C]/40 focus:border-[#E94B3C]"
                  />
                </div>

                <div>
                  <label htmlFor="auth-password" className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#121417] text-[#202124] dark:text-[#F4F4F2] focus:outline-none focus:ring-2 focus:ring-[#E94B3C]/40 focus:border-[#E94B3C]"
                  />
                </div>

                {error && (
                  <div role="alert" className="text-xs font-medium text-[#E94B3C] bg-[#E94B3C]/8 border border-[#E94B3C]/20 rounded-xl px-3.5 py-2.5">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#E94B3C] hover:bg-[#D13D2F] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  {loading ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
                  <ArrowRight className="w-4 h-4" />
                </button>
              </>
            )}
          </form>

          {/* Quick Workspace Demo Access */}
          <div className="mt-6 pt-5 border-t border-neutral-100 dark:border-neutral-800">
            <div className="text-xs font-medium text-neutral-500 dark:text-neutral-400 mb-2.5">
              Quick workspace access
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemoLogin('CUSTOMER')}
                className="flex items-center gap-2 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-[#202124] dark:text-neutral-200 hover:border-[#E94B3C] hover:text-[#E94B3C] transition-colors cursor-pointer"
              >
                <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                Customer
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemoLogin('RESTAURANT')}
                className="flex items-center gap-2 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-[#202124] dark:text-neutral-200 hover:border-[#E94B3C] hover:text-[#E94B3C] transition-colors cursor-pointer"
              >
                <ChefHat className="w-3.5 h-3.5 shrink-0" />
                Restaurant
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemoLogin('RIDER')}
                className="flex items-center gap-2 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-[#202124] dark:text-neutral-200 hover:border-[#E94B3C] hover:text-[#E94B3C] transition-colors cursor-pointer"
              >
                <Bike className="w-3.5 h-3.5 shrink-0" />
                Rider
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemoLogin('ADMIN')}
                className="flex items-center gap-2 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-medium text-[#202124] dark:text-neutral-200 hover:border-[#E94B3C] hover:text-[#E94B3C] transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                Admin
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
