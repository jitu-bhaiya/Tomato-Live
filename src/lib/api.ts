import type {
  Coupon,
  DeliveryEvent,
  DispatchJob,
  MenuItem,
  Order,
  PaymentRecord,
  PublicUser,
  Restaurant,
  Review,
  RiderProfile,
  TrackingSnapshot,
  UserRole,
} from '../../shared/types';

// Keep auth token strictly in JS memory (never localStorage/sessionStorage).
let memoryAccessToken: string | null = null;
let memoryRefreshToken: string | null = null;

export function setAuthTokens(access: string | null, refresh?: string | null): void {
  memoryAccessToken = access;
  if (refresh !== undefined) memoryRefreshToken = refresh;
}

export function getAccessToken(): string | null {
  return memoryAccessToken;
}

export function getRefreshToken(): string | null {
  return memoryRefreshToken;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {},
): Promise<T> {
  const { token, headers, ...rest } = options;
  const authToken = token !== undefined ? token : memoryAccessToken;
  const finalHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(headers as Record<string, string> | undefined),
  };
  if (authToken) {
    finalHeaders.Authorization = `Bearer ${authToken}`;
  }

  const res = await fetch(path, { ...rest, headers: finalHeaders });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = { error: text || 'Unexpected server response' };
  }

  if (!res.ok) {
    throw new ApiError(String(data.error ?? `Request failed (${res.status})`), res.status);
  }
  return data as T;
}

export function formatCurrency(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function formatTimeAgo(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(iso).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

export interface RestaurantSummary extends Restaurant {
  menuCount: number;
  featuredDish: MenuItem | null;
}

export interface TrendingDish extends MenuItem {
  restaurantName: string;
  restaurantRating: number;
  avgPrepMinutes: number;
}

export interface RiderOfferView {
  offer_id: string;
  order_id: string;
  restaurantName: string;
  pickupDistanceKm: number;
  deliveryDistanceKm: number;
  estimatedEarnings: number;
  expiresAt: string;
  createdAt: string;
  attemptNumber: number;
}

export interface AdminOverviewData {
  kpis: {
    totalOrders: number;
    revenue: number;
    activeCustomers: number;
    activeRestaurants: number;
    activeRiders: number;
    pendingDeliveries: number;
    avgDeliveryMinutes: number;
    cancellationRate: number;
  };
  hourly: Array<{ label: string; orders: number; revenue: number }>;
  delayInsights: Array<{
    orderId: string;
    restaurantName: string;
    status: string;
    category: string;
    reason: string;
    severity: string;
  }>;
  simulationActive: boolean;
  unassignedReadyOrders: number;
  riderShortage: boolean;
  dispatchJobs: DispatchJob[];
  recentOffers: Array<{
    id: string;
    orderId: string;
    riderName: string;
    restaurantName: string;
    status: string;
    pickupDistanceKm: number;
    createdAt: string;
  }>;
  restaurants: Restaurant[];
  riders: RiderProfile[];
  users: PublicUser[];
  payments: PaymentRecord[];
  coupons: Coupon[];
  orders: Order[];
}

export type {
  Coupon,
  DeliveryEvent,
  MenuItem,
  Order,
  PublicUser,
  Restaurant,
  Review,
  RiderProfile,
  TrackingSnapshot,
  UserRole,
};
