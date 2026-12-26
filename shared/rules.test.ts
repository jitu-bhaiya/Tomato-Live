import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildWebhookSignature,
  calculateOrderTotals,
  calculateSurgeMultiplier,
  canActorTransitionStatus,
  classifyOrderDelay,
  estimateEtaMinutes,
  evaluateRouteBatchMatch,
  haversineDistanceKm,
  isRiderEligibleForDispatch,
  isRiderLocationStale,
  isValidStatusTransition,
  parsePaymentWebhookPayload,
  verifyWebhookSignature,
} from './rules';
import {
  formatIndianPhone,
  normalizeIndianPhone,
  sanitizeIndianPhoneInput,
} from './phone';
import { isValidImageMagicBytes, sanitizeMenuImageUrl } from './media';
import type { Coupon, LatLng, Order, RiderProfile } from './types';

test('order state machine allows legal transitions and rejects invalid jumps', () => {
  assert.equal(isValidStatusTransition('PLACED', 'ACCEPTED'), true);
  assert.equal(isValidStatusTransition('ACCEPTED', 'READY'), true);
  assert.equal(isValidStatusTransition('READY', 'PICKED_UP'), true);
  assert.equal(isValidStatusTransition('PICKED_UP', 'DELIVERED'), true);
  assert.equal(isValidStatusTransition('PLACED', 'CANCELLED'), true);

  assert.equal(isValidStatusTransition('PLACED', 'DELIVERED'), false);
  assert.equal(isValidStatusTransition('DELIVERED', 'READY'), false);
  assert.equal(isValidStatusTransition('CANCELLED', 'ACCEPTED'), false);
  assert.equal(isValidStatusTransition('READY', 'READY'), false);
});

test('actor permissions enforce role boundaries on state transitions', () => {
  assert.equal(canActorTransitionStatus('CUSTOMER', 'PLACED', 'CANCELLED'), true);
  assert.equal(canActorTransitionStatus('CUSTOMER', 'PLACED', 'ACCEPTED'), false);
  assert.equal(canActorTransitionStatus('RESTAURANT', 'ACCEPTED', 'READY'), true);
  assert.equal(canActorTransitionStatus('RESTAURANT', 'READY', 'DELIVERED'), false);
  assert.equal(canActorTransitionStatus('RIDER', 'READY', 'PICKED_UP'), true);
  assert.equal(canActorTransitionStatus('RIDER', 'PICKED_UP', 'DELIVERED'), true);
  assert.equal(canActorTransitionStatus('RIDER', 'PLACED', 'ACCEPTED'), false);
});

test('order pricing computes subtotal, free delivery threshold, taxes, and promo discount', () => {
  const coupon: Coupon = {
    code: 'TOMATO50',
    description: 'Flat 50 off',
    discountType: 'FLAT',
    discountValue: 50,
    minOrder: 299,
    maxDiscount: 50,
    active: true,
    usageCount: 0,
  };
  const totals = calculateOrderTotals(
    [
      { unitPrice: 300, quantity: 1 },
      { unitPrice: 200, quantity: 1 },
    ],
    { coupon },
  );
  assert.equal(totals.subtotal, 500);
  assert.equal(totals.deliveryFee, 0);
  assert.equal(totals.tax, 25);
  assert.equal(totals.discount, 50);
  assert.equal(totals.total, 475);
});

test('haversine distance and ETA produce realistic values', () => {
  const km = haversineDistanceKm(
    { lat: 26.2442, lng: 73.0168 },
    { lat: 26.2389, lng: 73.0285 },
  );
  assert.ok(km > 1.0 && km < 2.0, `Expected ~1.3 km, got ${km}`);
  const eta = estimateEtaMinutes(km);
  assert.ok(eta >= 2 && eta <= 10);
});

test('rider eligibility enforces offline exclusion, capacity, and exclusion list', () => {
  const base: RiderProfile = {
    id: 'r1',
    userId: 'u1',
    name: 'Test Rider',
    phone: '0',
    vehicleType: 'BIKE',
    vehicleNumber: 'X',
    availability: 'ONLINE',
    capacity: 2,
    activeOrderIds: ['o1'],
    location: { lat: 26.23, lng: 73.02 },
    heading: 0,
    rating: 4.9,
    completedDeliveries: 10,
    acceptedOffers: 10,
    totalOffers: 10,
    earningsToday: 0,
    earningsWeek: 0,
    lastLocationAt: new Date().toISOString(),
  };

  assert.equal(isRiderEligibleForDispatch(base, new Set()), true);
  assert.equal(isRiderEligibleForDispatch(base, new Set(['r1'])), false);
  assert.equal(isRiderEligibleForDispatch({ ...base, availability: 'OFFLINE' }, new Set()), false);
  assert.equal(
    isRiderEligibleForDispatch({ ...base, activeOrderIds: ['o1', 'o2'] }, new Set()),
    false,
  );
});

test('HMAC-SHA256 webhook signature verifies valid payloads and rejects tampered or stale ones', () => {
  const secret = 'whsec_test_secret';
  const rawBody = JSON.stringify({ event_id: 'evt_1', order_id: 'ord_1', status: 'PAID' });
  const nowSec = 1_750_000_000;
  const sig = buildWebhookSignature(rawBody, secret, nowSec);

  assert.equal(
    verifyWebhookSignature(sig, rawBody, secret, { nowSeconds: nowSec + 30 }).valid,
    true,
  );
  assert.equal(
    verifyWebhookSignature(sig, `${rawBody} `, secret, { nowSeconds: nowSec + 30 }).valid,
    false,
  );
  assert.equal(
    verifyWebhookSignature(sig, rawBody, secret, { nowSeconds: nowSec + 600 }).valid,
    false,
  );
  assert.equal(verifyWebhookSignature(undefined, rawBody, secret).valid, false);
});

test('delay classifier detects rider shortage and kitchen prep overruns', () => {
  const now = Date.now();
  const baseOrder: Order = {
    id: 'ord_d1',
    customerId: 'c1',
    customerName: 'A',
    restaurantId: 'r1',
    restaurantName: 'Spice',
    items: [],
    subtotal: 200,
    tax: 10,
    deliveryFee: 35,
    discount: 0,
    total: 245,
    status: 'READY',
    paymentStatus: 'PAID',
    paymentMethod: 'UPI',
    deliveryAddress: 'Addr',
    deliveryLocation: { lat: 26.23, lng: 73.02 },
    prepTimeMinutes: 15,
    placedAt: new Date(now - 25 * 60000).toISOString(),
    readyAt: new Date(now - 4 * 60000).toISOString(),
    updatedAt: new Date(now).toISOString(),
  };

  const riderShortage = classifyOrderDelay(baseOrder, now, { availableRidersCount: 0, distanceKm: 2 });
  assert.equal(riderShortage.category, 'RIDER_AVAILABILITY');
  assert.equal(riderShortage.severity, 'HIGH');

  const kitchenOrder: Order = {
    ...baseOrder,
    status: 'ACCEPTED',
    acceptedAt: new Date(now - 28 * 60000).toISOString(),
    readyAt: undefined,
  };
  const prepDelay = classifyOrderDelay(kitchenOrder, now, { availableRidersCount: 3, distanceKm: 2 });
  assert.equal(prepDelay.category, 'RESTAURANT_PREP');
});

test('surge multiplier scales cleanly with demand-to-rider ratio', () => {
  assert.equal(calculateSurgeMultiplier(0, 5).multiplier, 1.0);
  assert.equal(calculateSurgeMultiplier(2, 5).level, 'NORMAL');
  assert.equal(calculateSurgeMultiplier(5, 5).multiplier, 1.25);
  assert.equal(calculateSurgeMultiplier(8, 5).multiplier, 1.5);
  assert.equal(calculateSurgeMultiplier(15, 5).multiplier, 1.8);
  assert.equal(calculateSurgeMultiplier(3, 0).level, 'PEAK');
});

test('route batch matcher rewards same-restaurant aligned drop-offs and rejects opposite routes', () => {
  const restLoc: LatLng = { lat: 26.2442, lng: 73.0168 };
  const restMap = new Map<string, LatLng>([['rest_1', restLoc]]);
  const rider: RiderProfile = {
    id: 'r_batch',
    userId: 'u_b',
    name: 'Batch Rider',
    phone: '0',
    vehicleType: 'BIKE',
    vehicleNumber: 'B1',
    availability: 'ONLINE',
    capacity: 2,
    activeOrderIds: ['ord_a'],
    location: restLoc,
    heading: 0,
    rating: 4.8,
    completedDeliveries: 5,
    acceptedOffers: 5,
    totalOffers: 5,
    earningsToday: 0,
    earningsWeek: 0,
    lastLocationAt: new Date().toISOString(),
  };
  const orderA: Order = {
    id: 'ord_a',
    customerId: 'c1',
    customerName: 'A',
    restaurantId: 'rest_1',
    restaurantName: 'Spice',
    items: [],
    subtotal: 200,
    tax: 10,
    deliveryFee: 35,
    discount: 0,
    total: 245,
    status: 'READY',
    paymentStatus: 'PAID',
    paymentMethod: 'UPI',
    deliveryAddress: 'North 1',
    deliveryLocation: { lat: 26.28, lng: 73.02 },
    prepTimeMinutes: 15,
    placedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Heading north too -> eligible batch
  const aligned = evaluateRouteBatchMatch(
    rider,
    [orderA],
    'rest_1',
    restLoc,
    { lat: 26.29, lng: 73.022 },
    restMap,
  );
  assert.equal(aligned.eligible, true);
  assert.equal(aligned.pairedOrderId, 'ord_a');
  assert.ok(aligned.scoreBonus < 0);

  // Heading far south -> not batched
  const opposite = evaluateRouteBatchMatch(
    rider,
    [orderA],
    'rest_1',
    restLoc,
    { lat: 26.19, lng: 73.02 },
    restMap,
  );
  assert.equal(opposite.eligible, false);

  // Rider already carrying 2 orders cannot batch a 3rd even when capacity is 3
  const capped = evaluateRouteBatchMatch(
    { ...rider, capacity: 3, activeOrderIds: ['ord_a', 'ord_b'] },
    [orderA],
    'rest_1',
    restLoc,
    { lat: 26.29, lng: 73.022 },
    restMap,
  );
  assert.equal(capped.eligible, false);

  // Active order already paired with another order cannot chain into a 3-order batch
  const chained = evaluateRouteBatchMatch(
    rider,
    [{ ...orderA, batchedWithOrderId: 'ord_existing_pair' }],
    'rest_1',
    restLoc,
    { lat: 26.29, lng: 73.022 },
    restMap,
  );
  assert.equal(chained.eligible, false);

  // Already PICKED_UP order whose rider is far past the second pickup should not pull rider back
  const farRider = evaluateRouteBatchMatch(
    { ...rider, location: { lat: 26.275, lng: 73.02 } },
    [{ ...orderA, status: 'PICKED_UP' }],
    'rest_1',
    restLoc,
    { lat: 26.285, lng: 73.021 },
    restMap,
  );
  assert.equal(farRider.eligible, false);
});

test('silent rider staleness predicate triggers after 60 seconds', () => {
  const now = 1_750_000_000_000;
  assert.equal(isRiderLocationStale(new Date(now - 30_000).toISOString(), now, 60_000), false);
  assert.equal(isRiderLocationStale(new Date(now - 61_000).toISOString(), now, 60_000), true);
  assert.equal(isRiderLocationStale(undefined, now, 60_000), true);
});

test('payment webhook parser supports evaluator nested format and flat legacy format', () => {
  const nestedPaid = parsePaymentWebhookPayload({
    id: 'evt_nested_1',
    type: 'payment.succeeded',
    data: { order_id: 'ord_999', amount: 450 },
  });
  assert.equal(nestedPaid.ok, true);
  if (nestedPaid.ok) {
    assert.equal(nestedPaid.eventId, 'evt_nested_1');
    assert.equal(nestedPaid.orderId, 'ord_999');
    assert.equal(nestedPaid.status, 'PAID');
    assert.equal(nestedPaid.amount, 450);
  }

  const nestedFailed = parsePaymentWebhookPayload({
    id: 'evt_nested_2',
    type: 'payment.failed',
    data: { order_id: 'ord_999', amount: 450 },
  });
  assert.equal(nestedFailed.ok, true);
  if (nestedFailed.ok) {
    assert.equal(nestedFailed.status, 'FAILED');
  }

  const flat = parsePaymentWebhookPayload({
    event_id: 'evt_flat_1',
    order_id: 'ord_123',
    status: 'PAID',
  });
  assert.equal(flat.ok, true);
  if (flat.ok) {
    assert.equal(flat.eventId, 'evt_flat_1');
    assert.equal(flat.orderId, 'ord_123');
    assert.equal(flat.status, 'PAID');
  }

  const missing = parsePaymentWebhookPayload({ id: 'evt_bad', type: 'payment.succeeded', data: {} });
  assert.equal(missing.ok, false);
});

test('phone normalization and paste sanitization handle +91, leading 0, and formatting', () => {
  assert.equal(normalizeIndianPhone('9829011223'), '9829011223');
  assert.equal(normalizeIndianPhone('+91 98290 11223'), '9829011223');
  assert.equal(normalizeIndianPhone('09829011223'), '9829011223');
  assert.equal(normalizeIndianPhone('12345'), null);
  assert.equal(normalizeIndianPhone('9198290112234'), null);

  assert.equal(formatIndianPhone('9829011223'), '+91 98290 11223');
  assert.equal(sanitizeIndianPhoneInput('+91 98290 11223'), '9829011223');
  assert.equal(sanitizeIndianPhoneInput('098290-11223'), '9829011223');
  assert.equal(sanitizeIndianPhoneInput('98290abc11223'), '9829011223');
});

test('menu image sanitizer permits safe local/http URLs and blocks unsafe schemes or traversal', () => {
  assert.equal(
    sanitizeMenuImageUrl('/src/assets/images/dish_indian_thali_1798138214784.jpg'),
    '/src/assets/images/dish_indian_thali_1798138214784.jpg',
  );
  assert.equal(sanitizeMenuImageUrl('/uploads/abc123.webp'), '/uploads/abc123.webp');
  assert.equal(
    sanitizeMenuImageUrl('https://images.example.com/butter-chicken.jpg'),
    'https://images.example.com/butter-chicken.jpg',
  );
  assert.equal(sanitizeMenuImageUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeMenuImageUrl('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(sanitizeMenuImageUrl('/uploads/../server.ts'), null);
  assert.equal(sanitizeMenuImageUrl('//evil.example.com/x.png'), null);
  assert.equal(sanitizeMenuImageUrl(''), null);

  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')]);
  assert.equal(isValidImageMagicBytes(png, 'image/png'), true);
  assert.equal(isValidImageMagicBytes(jpg, 'image/jpeg'), true);
  assert.equal(isValidImageMagicBytes(webp, 'image/webp'), true);
  assert.equal(isValidImageMagicBytes(Buffer.from('not an image at all'), 'image/png'), false);
});

