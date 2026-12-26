export type UserRole = 'CUSTOMER' | 'RESTAURANT' | 'RIDER' | 'ADMIN';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'READY'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'CANCELLED';

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';

export type RiderAvailability = 'ONLINE' | 'OFFLINE' | 'BUSY';

export type OfferStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';

export type DelayCategory =
  | 'NONE'
  | 'RESTAURANT_PREP'
  | 'RIDER_AVAILABILITY'
  | 'TRAFFIC'
  | 'WEATHER'
  | 'OPERATIONAL';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  passwordHash: string;
  emailVerified: boolean;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  emailVerified: boolean;
  restaurantId?: string;
  riderId?: string;
  createdAt: string;
}

export interface Restaurant {
  id: string;
  ownerUserId: string;
  name: string;
  slug: string;
  cuisine: string[];
  description: string;
  rating: number;
  reviewCount: number;
  avgPrepMinutes: number;
  deliveryRadiusKm: number;
  priceLevel: 1 | 2 | 3;
  isOpen: boolean;
  address: string;
  location: LatLng;
  imageUrl: string;
  openingHours: string;
  createdAt: string;
}

export interface MenuCustomization {
  name: string;
  options: Array<{ label: string; extraPrice: number }>;
}

export interface MenuItem {
  id: string;
  restaurantId: string;
  category: string;
  name: string;
  description: string;
  price: number;
  imageUrl: string;
  isVeg: boolean;
  isAvailable: boolean;
  isTrending: boolean;
  customizations?: MenuCustomization[];
}

export interface RiderProfile {
  id: string;
  userId: string;
  name: string;
  phone: string;
  vehicleType: 'BIKE' | 'SCOOTER' | 'EV';
  vehicleNumber: string;
  availability: RiderAvailability;
  capacity: number;
  activeOrderIds: string[];
  location: LatLng;
  heading: number;
  rating: number;
  completedDeliveries: number;
  acceptedOffers: number;
  totalOffers: number;
  earningsToday: number;
  earningsWeek: number;
  lastLocationAt: string;
}

export interface OrderItem {
  menuItemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  selectedOptions?: string[];
  lineTotal: number;
}

export interface Order {
  id: string;
  customerId: string;
  customerName: string;
  restaurantId: string;
  restaurantName: string;
  items: OrderItem[];
  subtotal: number;
  tax: number;
  deliveryFee: number;
  discount: number;
  couponCode?: string;
  total: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: 'CARD' | 'UPI' | 'WALLET' | 'COD';
  deliveryAddress: string;
  deliveryLocation: LatLng;
  specialInstructions?: string;
  assignedRiderId?: string;
  assignedRiderName?: string;
  batchedWithOrderId?: string;
  prepTimeMinutes: number;
  delayReason?: DelayCategory;
  delayNote?: string;
  idempotencyKey?: string;
  placedAt: string;
  acceptedAt?: string;
  readyAt?: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  cancelledAt?: string;
  updatedAt: string;
}

export interface DeliveryOffer {
  id: string;
  orderId: string;
  restaurantId: string;
  restaurantName: string;
  riderId: string;
  riderName: string;
  status: OfferStatus;
  pickupDistanceKm: number;
  deliveryDistanceKm: number;
  estimatedEarnings: number;
  surgeMultiplier?: number;
  batched?: boolean;
  batchedWithOrderId?: string;
  batchReason?: string;
  attemptNumber: number;
  createdAt: string;
  expiresAt: string;
  respondedAt?: string;
}

export interface DeliveryEvent {
  id: string;
  orderId: string;
  type: string;
  message: string;
  actorRole: UserRole | 'SYSTEM';
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  amount: number;
  currency: string;
  method: 'CARD' | 'UPI' | 'WALLET' | 'COD';
  status: PaymentStatus;
  providerRef: string;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookEventRecord {
  eventId: string;
  orderId: string;
  status: PaymentStatus;
  receivedAt: string;
}

export interface Coupon {
  code: string;
  description: string;
  discountType: 'FLAT' | 'PERCENT';
  discountValue: number;
  minOrder: number;
  maxDiscount: number;
  active: boolean;
  usageCount: number;
}

export interface Review {
  id: string;
  restaurantId: string;
  orderId?: string;
  customerName: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface TrackingSnapshot {
  orderId: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  restaurant: {
    id: string;
    name: string;
    address: string;
    location: LatLng;
  };
  customer: {
    address: string;
    location: LatLng;
  };
  rider: {
    id: string;
    name: string;
    phone: string;
    vehicleType: string;
    vehicleNumber: string;
    rating: number;
    location: LatLng;
    heading: number;
    lastLocationAt: string;
  } | null;
  etaMinutes: number | null;
  distanceRemainingKm: number | null;
  delayReason: DelayCategory;
  delayNote: string;
  events: DeliveryEvent[];
  activeOffer?: {
    offerId: string;
    riderName: string;
    expiresAt: string;
    status: OfferStatus;
  } | null;
  updatedAt: string;
}

export interface DispatchJob {
  orderId: string;
  status: 'QUEUED' | 'OFFERING' | 'ASSIGNED' | 'RETRYING' | 'FAILED';
  attempts: number;
  excludedRiderIds: string[];
  currentOfferId?: string;
  nextRetryAt?: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}
