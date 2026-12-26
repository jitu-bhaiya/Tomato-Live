import crypto from 'node:crypto';
import type {
  Coupon,
  DelayCategory,
  LatLng,
  Order,
  OrderStatus,
  RiderProfile,
  UserRole,
} from './types';

export const ALLOWED_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['READY', 'CANCELLED'],
  READY: ['PICKED_UP', 'CANCELLED'],
  PICKED_UP: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

export function isValidStatusTransition(from: OrderStatus, to: OrderStatus): boolean {
  if (from === to) return false;
  return ALLOWED_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

export function canActorTransitionStatus(
  role: UserRole | 'SYSTEM',
  from: OrderStatus,
  to: OrderStatus,
): boolean {
  if (!isValidStatusTransition(from, to)) return false;
  if (role === 'ADMIN' || role === 'SYSTEM') return true;
  if (role === 'RESTAURANT') {
    return (
      (from === 'PLACED' && (to === 'ACCEPTED' || to === 'CANCELLED')) ||
      (from === 'ACCEPTED' && (to === 'READY' || to === 'CANCELLED'))
    );
  }
  if (role === 'RIDER') {
    return (
      (from === 'READY' && to === 'PICKED_UP') ||
      (from === 'PICKED_UP' && to === 'DELIVERED')
    );
  }
  if (role === 'CUSTOMER') {
    return from === 'PLACED' && to === 'CANCELLED';
  }
  return false;
}

const EARTH_RADIUS_KM = 6371;

export function haversineDistanceKm(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return Math.round(EARTH_RADIUS_KM * c * 1000) / 1000;
}

export function calculateBearingDeg(from: LatLng, to: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const y = Math.sin(toRad(to.lng - from.lng)) * Math.cos(toRad(to.lat));
  const x =
    Math.cos(toRad(from.lat)) * Math.sin(toRad(to.lat)) -
    Math.sin(toRad(from.lat)) *
      Math.cos(toRad(to.lat)) *
      Math.cos(toRad(to.lng - from.lng));
  return Math.round((toDeg(Math.atan2(y, x)) + 360) % 360);
}

export function estimateEtaMinutes(
  distanceKm: number,
  options?: { prepMinutes?: number; trafficMultiplier?: number; speedKmh?: number },
): number {
  const speedKmh = options?.speedKmh ?? 26;
  const trafficMultiplier = options?.trafficMultiplier ?? 1.15;
  const prepMinutes = options?.prepMinutes ?? 0;
  const travelMinutes = (distanceKm / speedKmh) * 60 * trafficMultiplier;
  return Math.max(2, Math.round(prepMinutes + travelMinutes));
}

export function calculateOrderTotals(
  items: Array<{ unitPrice: number; quantity: number }>,
  options?: { coupon?: Coupon | null; deliveryFeeBase?: number; taxRate?: number },
): { subtotal: number; tax: number; deliveryFee: number; discount: number; total: number } {
  const subtotal = Math.round(
    items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
  );
  const deliveryFeeBase = options?.deliveryFeeBase ?? 35;
  const deliveryFee = subtotal >= 499 ? 0 : deliveryFeeBase;
  const taxRate = options?.taxRate ?? 0.05;
  const tax = Math.round(subtotal * taxRate);

  let discount = 0;
  const coupon = options?.coupon;
  if (coupon && coupon.active && subtotal >= coupon.minOrder) {
    if (coupon.discountType === 'FLAT') {
      discount = Math.min(coupon.discountValue, subtotal);
    } else {
      discount = Math.min(
        Math.round((subtotal * coupon.discountValue) / 100),
        coupon.maxDiscount,
      );
    }
  }

  const total = Math.max(0, subtotal + tax + deliveryFee - discount);
  return { subtotal, tax, deliveryFee, discount, total };
}

export function angularDifferenceDeg(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

export function calculateSurgeMultiplier(
  pendingReadyOrders: number,
  availableRiders: number,
): { multiplier: number; level: 'NORMAL' | 'ELEVATED' | 'HIGH' | 'PEAK'; ratio: number } {
  const safePending = Math.max(0, pendingReadyOrders);
  const safeAvailable = Math.max(0, availableRiders);
  if (safePending === 0) {
    return { multiplier: 1.0, level: 'NORMAL', ratio: 0 };
  }
  if (safeAvailable === 0) {
    return { multiplier: 1.8, level: 'PEAK', ratio: safePending };
  }
  const ratio = Math.round((safePending / safeAvailable) * 100) / 100;
  if (ratio >= 2.5) return { multiplier: 1.8, level: 'PEAK', ratio };
  if (ratio >= 1.5) return { multiplier: 1.5, level: 'HIGH', ratio };
  if (ratio >= 1.0) return { multiplier: 1.25, level: 'ELEVATED', ratio };
  return { multiplier: 1.0, level: 'NORMAL', ratio };
}

export const MAX_BATCH_ORDERS = 2;

export function evaluateRouteBatchMatch(
  rider: RiderProfile,
  activeOrders: Order[],
  candidateRestaurantId: string,
  candidateRestaurantLoc: LatLng,
  candidateDeliveryLoc: LatLng,
  restaurantLocations: Map<string, LatLng>,
): {
  eligible: boolean;
  pairedOrderId?: string;
  scoreBonus: number;
  bearingDiffDeg?: number;
  dropGapKm?: number;
  pickupGapKm?: number;
  reason?: string;
} {
  // Batching is strictly capped at 2 orders per route and never exceeds rider capacity
  const maxAllowed = Math.min(rider.capacity, MAX_BATCH_ORDERS);
  if (rider.activeOrderIds.length !== 1 || rider.activeOrderIds.length >= maxAllowed) {
    return { eligible: false, scoreBonus: 0 };
  }

  const candidateBearing = calculateBearingDeg(candidateRestaurantLoc, candidateDeliveryLoc);
  let bestMatch: {
    pairedOrderId: string;
    scoreBonus: number;
    bearingDiffDeg: number;
    dropGapKm: number;
    pickupGapKm: number;
    reason: string;
    rank: number;
  } | null = null;

  for (const activeOrder of activeOrders) {
    if (!rider.activeOrderIds.includes(activeOrder.id)) continue;
    if (activeOrder.status !== 'READY' && activeOrder.status !== 'PICKED_UP') continue;
    if (activeOrder.batchedWithOrderId) continue;

    const activeRestLoc = restaurantLocations.get(activeOrder.restaurantId) ?? candidateRestaurantLoc;
    const pickupGapKm =
      activeOrder.restaurantId === candidateRestaurantId
        ? 0
        : haversineDistanceKm(activeRestLoc, candidateRestaurantLoc);
    if (pickupGapKm > 1.2) continue;

    // If the rider already picked up the first order, avoid pulling them far back for a second pickup
    if (activeOrder.status === 'PICKED_UP') {
      const riderToSecondPickupKm = haversineDistanceKm(rider.location, candidateRestaurantLoc);
      if (riderToSecondPickupKm > 1.2) continue;
    }

    const dropGapKm = haversineDistanceKm(activeOrder.deliveryLocation, candidateDeliveryLoc);
    const activeBearing = calculateBearingDeg(activeRestLoc, activeOrder.deliveryLocation);
    const bearingDiffDeg = angularDifferenceDeg(activeBearing, candidateBearing);

    if (bearingDiffDeg <= 55 || dropGapKm <= 2.5) {
      // Calibrated bonus offsets loadFactor (1.4) so aligned batches beat a farther free rider
      const scoreBonus = pickupGapKm === 0 ? -1.8 : -1.45;
      const rank = pickupGapKm * 2 + dropGapKm + bearingDiffDeg / 90;
      const reason =
        pickupGapKm === 0
          ? `Same restaurant batch (${dropGapKm.toFixed(1)} km drop-off gap, ${bearingDiffDeg}° delta)`
          : `Nearby pickup batch (${pickupGapKm.toFixed(1)} km pickup, ${bearingDiffDeg}° bearing delta)`;

      if (!bestMatch || rank < bestMatch.rank) {
        bestMatch = {
          pairedOrderId: activeOrder.id,
          scoreBonus,
          bearingDiffDeg,
          dropGapKm,
          pickupGapKm,
          reason,
          rank,
        };
      }
    }
  }

  if (!bestMatch) {
    return { eligible: false, scoreBonus: 0 };
  }

  return {
    eligible: true,
    pairedOrderId: bestMatch.pairedOrderId,
    scoreBonus: bestMatch.scoreBonus,
    bearingDiffDeg: bestMatch.bearingDiffDeg,
    dropGapKm: bestMatch.dropGapKm,
    pickupGapKm: bestMatch.pickupGapKm,
    reason: bestMatch.reason,
  };
}

export function isRiderLocationStale(
  lastLocationAt: string | undefined,
  nowMs: number = Date.now(),
  thresholdMs: number = 60_000,
): boolean {
  if (!lastLocationAt) return true;
  const lastMs = Date.parse(lastLocationAt);
  if (Number.isNaN(lastMs)) return true;
  return nowMs - lastMs >= thresholdMs;
}

export function scoreRiderSuitability(
  rider: RiderProfile,
  distanceKm: number,
  options?: { batchBonus?: number; surgeMultiplier?: number },
): number {
  const loadFactor = rider.activeOrderIds.length * 1.4;
  const acceptanceRate =
    rider.totalOffers > 0 ? rider.acceptedOffers / rider.totalOffers : 1;
  const reliabilityBonus = acceptanceRate * 0.6 + (rider.rating - 4) * 0.4;
  const batchBonus = options?.batchBonus ?? 0;
  // During surge, slightly reduce penalty on busy riders who still have capacity
  const surgeLoadDiscount =
    (options?.surgeMultiplier ?? 1) > 1.2 && rider.activeOrderIds.length > 0 ? -0.35 : 0;
  // Lower score is better
  return Math.round((distanceKm + loadFactor + batchBonus + surgeLoadDiscount - reliabilityBonus) * 1000) / 1000;
}

export function isRiderEligibleForDispatch(
  rider: RiderProfile,
  excludedIds: Set<string>,
): boolean {
  if (excludedIds.has(rider.id)) return false;
  if (rider.availability === 'OFFLINE') return false;
  if (rider.activeOrderIds.length >= rider.capacity) return false;
  if (rider.availability === 'BUSY' && rider.activeOrderIds.length >= rider.capacity) {
    return false;
  }
  return true;
}

export function classifyOrderDelay(
  order: Order,
  nowMs: number = Date.now(),
  context?: { availableRidersCount: number; distanceKm: number; weatherAlert?: boolean },
): { category: DelayCategory; reason: string; severity: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH' } {
  if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
    return {
      category: order.delayReason ?? 'NONE',
      reason: order.delayNote ?? 'Order completed with no active delay.',
      severity: 'NONE',
    };
  }

  const placedMs = new Date(order.placedAt).getTime();
  const elapsedMin = Math.max(0, (nowMs - placedMs) / 60000);

  if (context?.weatherAlert && (order.status === 'READY' || order.status === 'PICKED_UP')) {
    return {
      category: 'WEATHER',
      reason: 'Heavy weather conditions in the delivery corridor are slowing transit speed.',
      severity: 'MEDIUM',
    };
  }

  if (order.status === 'ACCEPTED' && order.acceptedAt) {
    const prepElapsed = (nowMs - new Date(order.acceptedAt).getTime()) / 60000;
    if (prepElapsed > order.prepTimeMinutes + 4) {
      return {
        category: 'RESTAURANT_PREP',
        reason: `Kitchen preparation has exceeded the estimated ${order.prepTimeMinutes} min window by ${Math.round(prepElapsed - order.prepTimeMinutes)} min.`,
        severity: prepElapsed > order.prepTimeMinutes + 10 ? 'HIGH' : 'MEDIUM',
      };
    }
  }

  if (order.status === 'READY' && !order.assignedRiderId) {
    const readyElapsed = order.readyAt ? (nowMs - new Date(order.readyAt).getTime()) / 60000 : 0;
    if ((context?.availableRidersCount ?? 0) === 0) {
      return {
        category: 'RIDER_AVAILABILITY',
        reason: 'All nearby riders are currently at full delivery capacity. Retrying dispatch automatically.',
        severity: 'HIGH',
      };
    }
    if (readyElapsed > 2) {
      return {
        category: 'RIDER_AVAILABILITY',
        reason: 'Waiting for a nearby rider to accept the active delivery offer.',
        severity: readyElapsed > 5 ? 'MEDIUM' : 'LOW',
      };
    }
  }

  if (order.status === 'PICKED_UP' && order.pickedUpAt) {
    const transitElapsed = (nowMs - new Date(order.pickedUpAt).getTime()) / 60000;
    const expectedTransit = estimateEtaMinutes(context?.distanceKm ?? 3.5);
    if (transitElapsed > expectedTransit + 5) {
      return {
        category: 'TRAFFIC',
        reason: `Heavier traffic along the route is adding ~${Math.round(transitElapsed - expectedTransit)} min to delivery time.`,
        severity: transitElapsed > expectedTransit + 12 ? 'HIGH' : 'MEDIUM',
      };
    }
  }

  if (order.status === 'PLACED' && elapsedMin > 6) {
    return {
      category: 'OPERATIONAL',
      reason: 'Awaiting restaurant order confirmation.',
      severity: elapsedMin > 12 ? 'HIGH' : 'MEDIUM',
    };
  }

  return {
    category: 'NONE',
    reason: 'Order is progressing on schedule.',
    severity: 'NONE',
  };
}

export function buildWebhookSignature(
  rawBody: string,
  secret: string,
  timestampSeconds: number = Math.floor(Date.now() / 1000),
): string {
  const payload = `${timestampSeconds}.${rawBody}`;
  const v1 = crypto.createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
  return `t=${timestampSeconds},v1=${v1}`;
}

export function verifyWebhookSignature(
  signatureHeader: string | undefined,
  rawBody: string,
  secret: string,
  options?: { maxSkewSeconds?: number; nowSeconds?: number },
): { valid: boolean; reason?: string; timestamp?: number } {
  if (!signatureHeader) {
    return { valid: false, reason: 'Missing X-Signature header' };
  }
  const parts = Object.fromEntries(
    signatureHeader
      .split(',')
      .map((pair) => pair.trim().split('='))
      .filter((pair) => pair.length === 2),
  );
  const tStr = parts.t;
  const v1 = parts.v1;
  if (!tStr || !v1 || !/^\d+$/.test(tStr) || !/^[0-9a-f]{64}$/i.test(v1)) {
    return { valid: false, reason: 'Malformed X-Signature header format' };
  }

  const timestamp = Number(tStr);
  const nowSeconds = options?.nowSeconds ?? Math.floor(Date.now() / 1000);
  const maxSkewSeconds = options?.maxSkewSeconds ?? 300;
  if (Math.abs(nowSeconds - timestamp) > maxSkewSeconds) {
    return { valid: false, reason: 'Webhook signature timestamp outside tolerance window' };
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');

  const sigBuf = Buffer.from(v1.toLowerCase(), 'hex');
  const expBuf = Buffer.from(expectedHex.toLowerCase(), 'hex');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: 'Invalid HMAC-SHA256 signature' };
  }

  return { valid: true, timestamp };
}

export function parsePaymentWebhookPayload(body: unknown):
  | {
      ok: true;
      eventId: string;
      orderId: string;
      status: 'PAID' | 'FAILED' | 'REFUNDED';
      amount?: number;
      providerRef: string;
    }
  | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Webhook body must be a JSON object.' };
  }
  const obj = body as Record<string, unknown>;
  const data =
    obj.data && typeof obj.data === 'object'
      ? (obj.data as Record<string, unknown>)
      : {};

  const eventId = String(obj.event_id ?? obj.eventId ?? obj.id ?? '').trim();
  const orderId = String(
    data.order_id ?? data.orderId ?? obj.order_id ?? obj.orderId ?? '',
  ).trim();

  if (!eventId || !orderId) {
    return {
      ok: false,
      error: 'event id and order_id (top-level or data.order_id) are required.',
    };
  }

  const rawType = String(obj.type ?? '').trim().toLowerCase();
  const rawStatus = String(data.status ?? obj.status ?? '').trim().toUpperCase();

  let status: 'PAID' | 'FAILED' | 'REFUNDED' = 'PAID';
  if (
    rawType === 'payment.failed' ||
    rawStatus === 'FAILED'
  ) {
    status = 'FAILED';
  } else if (
    rawType === 'payment.refunded' ||
    rawType === 'charge.refunded' ||
    rawStatus === 'REFUNDED'
  ) {
    status = 'REFUNDED';
  } else if (
    rawType === 'payment.succeeded' ||
    rawType === 'payment_intent.succeeded' ||
    rawStatus === 'PAID' ||
    rawStatus === 'SUCCEEDED' ||
    (!rawType && !rawStatus)
  ) {
    status = 'PAID';
  }

  const rawAmount = data.amount ?? obj.amount;
  const amount =
    typeof rawAmount === 'number' && Number.isFinite(rawAmount) ? rawAmount : undefined;

  return {
    ok: true,
    eventId,
    orderId,
    status,
    amount,
    providerRef: String(obj.provider_ref ?? data.provider_ref ?? eventId),
  };
}

