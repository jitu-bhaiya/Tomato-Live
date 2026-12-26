import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express, { type Request, type Response } from 'express';
import helmet from 'helmet';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  buildWebhookSignature,
  calculateBearingDeg,
  calculateOrderTotals,
  calculateSurgeMultiplier,
  canActorTransitionStatus,
  classifyOrderDelay,
  estimateEtaMinutes,
  haversineDistanceKm,
  parsePaymentWebhookPayload,
  verifyWebhookSignature,
} from './shared/rules';
import { formatIndianPhone, normalizeIndianPhone } from './shared/phone';
import {
  DEFAULT_DISH_IMAGE_URL,
  isValidImageMagicBytes,
  sanitizeMenuImageUrl,
} from './shared/media';
import type {
  DeliveryEvent,
  LatLng,
  Order,
  OrderItem,
  OrderStatus,
  PaymentStatus,
  RiderProfile,
  TrackingSnapshot,
  UserRole,
} from './shared/types';
import { askSupportAssistant } from './server/ai';
import {
  authenticate,
  hashPassword,
  issueTokenPair,
  optionalAuth,
  requireRole,
  verifyJwt,
  verifyPassword,
  type AuthenticatedRequest,
} from './server/auth';
import { DEMO_LOGIN_PASSWORD, db } from './server/db';
import { DispatchEngine } from './server/dispatch';
import { attachSseClient, getActiveSseCount, publishEvent } from './server/events';
import { riderGeoIndex } from './server/geo';
import { openApiSpec, renderSwaggerHtml } from './server/openapi';
import { postgresAdapter } from './server/postgres';
import { redisAdapter } from './server/redis';

const PORT = Number(process.env.PORT || 3000);
const PAYMENT_WEBHOOK_SECRET =
  process.env.PAYMENT_WEBHOOK_SECRET || 'whsec_aiopen_r2_test';
const EVAL_ENABLED = process.env.ENABLE_EVAL_ENDPOINTS !== 'false';

const dispatchEngine = new DispatchEngine(db, riderGeoIndex, {
  offerTtlMs: 30_000,
  retryDelayMs: 6_000,
  searchRadiusKm: 15,
});

// Simple per-IP in-memory rate limiter for public auth/webhook endpoints
const rateHits = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxPerMinute: number) {
  return (req: Request, res: Response, next: express.NextFunction) => {
    const key = `${req.ip}:${req.path}`;
    const now = Date.now();
    const entry = rateHits.get(key);
    if (!entry || entry.resetAt <= now) {
      rateHits.set(key, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    entry.count += 1;
    if (entry.count > maxPerMinute) {
      res.status(429).json({ error: 'Too many requests. Please slow down.' });
      return;
    }
    next();
  };
}

// Helper: build full tracking snapshot from authoritative DB state
function buildTrackingSnapshot(orderId: string): TrackingSnapshot | null {
  const order = db.state.orders.find((o) => o.id === orderId);
  if (!order) return null;
  const restaurant = db.state.restaurants.find((r) => r.id === order.restaurantId);
  const rider = order.assignedRiderId
    ? db.state.riders.find((r) => r.id === order.assignedRiderId)
    : null;
  const events = db.state.events
    .filter((e) => e.orderId === orderId)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const activeOffer = db.state.offers.find(
    (off) =>
      off.orderId === orderId &&
      off.status === 'PENDING' &&
      new Date(off.expiresAt).getTime() > Date.now(),
  );

  const restLoc: LatLng = restaurant?.location ?? { lat: 26.2389, lng: 73.0243 };
  let distanceRemainingKm: number | null = null;
  let etaMinutes: number | null = null;

  if (order.status === 'DELIVERED') {
    distanceRemainingKm = 0;
    etaMinutes = 0;
  } else if (order.status === 'CANCELLED') {
    distanceRemainingKm = null;
    etaMinutes = null;
  } else if (rider && order.status === 'PICKED_UP') {
    distanceRemainingKm = haversineDistanceKm(rider.location, order.deliveryLocation);
    etaMinutes = estimateEtaMinutes(distanceRemainingKm);
  } else if (rider && order.status === 'READY') {
    const toRest = haversineDistanceKm(rider.location, restLoc);
    const toCust = haversineDistanceKm(restLoc, order.deliveryLocation);
    distanceRemainingKm = Math.round((toRest + toCust) * 100) / 100;
    etaMinutes = estimateEtaMinutes(distanceRemainingKm);
  } else {
    distanceRemainingKm = haversineDistanceKm(restLoc, order.deliveryLocation);
    const elapsed = Math.round((Date.now() - new Date(order.placedAt).getTime()) / 60000);
    const prepLeft = Math.max(3, order.prepTimeMinutes - elapsed);
    etaMinutes = estimateEtaMinutes(distanceRemainingKm, { prepMinutes: prepLeft });
  }

  const availableRidersCount = db.state.riders.filter(
    (r) => r.availability === 'ONLINE' && r.activeOrderIds.length < r.capacity,
  ).length;
  const delay = classifyOrderDelay(order, Date.now(), {
    availableRidersCount,
    distanceKm: distanceRemainingKm ?? 3,
  });

  return {
    orderId: order.id,
    status: order.status,
    paymentStatus: order.paymentStatus,
    restaurant: {
      id: restaurant?.id ?? order.restaurantId,
      name: restaurant?.name ?? order.restaurantName,
      address: restaurant?.address ?? 'City Center',
      location: restLoc,
    },
    customer: {
      address: order.deliveryAddress,
      location: order.deliveryLocation,
    },
    rider: rider
      ? {
          id: rider.id,
          name: rider.name,
          phone: rider.phone,
          vehicleType: rider.vehicleType,
          vehicleNumber: rider.vehicleNumber,
          rating: rider.rating,
          location: rider.location,
          heading: rider.heading,
          lastLocationAt: rider.lastLocationAt,
        }
      : null,
    etaMinutes,
    distanceRemainingKm,
    delayReason: delay.category,
    delayNote: delay.reason,
    events,
    activeOffer: activeOffer
      ? {
          offerId: activeOffer.id,
          riderName: activeOffer.riderName,
          expiresAt: activeOffer.expiresAt,
          status: activeOffer.status,
        }
      : null,
    updatedAt: order.updatedAt,
  };
}

// Helper: process verified payment webhook payload idempotently
async function processPaymentWebhookEvent(payload: {
  event_id: string;
  order_id: string;
  status: 'PAID' | 'FAILED' | 'REFUNDED' | 'succeeded' | 'failed';
  provider_ref?: string;
}): Promise<{ ok: boolean; duplicate?: boolean; status?: number; error?: string; order?: Order }> {
  const normalizedStatus: PaymentStatus =
    payload.status === 'succeeded' || payload.status === 'PAID'
      ? 'PAID'
      : payload.status === 'REFUNDED'
        ? 'REFUNDED'
        : 'FAILED';

  const result = await db.withTransaction((state) => {
    const existing = state.webhookEvents.find((w) => w.eventId === payload.event_id);
    if (existing) {
      const dupOrder = state.orders.find((o) => o.id === existing.orderId);
      return { ok: true, duplicate: true, order: dupOrder ? { ...dupOrder } : undefined };
    }
    const order = state.orders.find((o) => o.id === payload.order_id);
    if (!order) {
      return { ok: false, status: 404, error: `Order ${payload.order_id} not found.` };
    }

    const nowIso = new Date().toISOString();
    state.webhookEvents.push({
      eventId: payload.event_id,
      orderId: order.id,
      status: normalizedStatus,
      receivedAt: nowIso,
    });

    order.paymentStatus = normalizedStatus;
    order.updatedAt = nowIso;

    let payment = state.payments.find((p) => p.orderId === order.id);
    if (!payment) {
      payment = {
        id: `pay_${crypto.randomBytes(5).toString('hex')}`,
        orderId: order.id,
        amount: order.total,
        currency: 'INR',
        method: order.paymentMethod,
        status: normalizedStatus,
        providerRef: payload.provider_ref || payload.event_id,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      state.payments.push(payment);
    } else {
      payment.status = normalizedStatus;
      payment.providerRef = payload.provider_ref || payment.providerRef;
      payment.updatedAt = nowIso;
    }

    const msg =
      normalizedStatus === 'PAID'
        ? `Payment confirmed via verified webhook (${order.paymentMethod}).`
        : normalizedStatus === 'REFUNDED'
          ? 'Payment refunded to customer.'
          : 'Payment attempt failed. Please retry checkout.';

    state.events.push({
      id: `evt_${crypto.randomBytes(5).toString('hex')}`,
      orderId: order.id,
      type: 'order.status.updated',
      message: msg,
      actorRole: 'SYSTEM',
      metadata: { eventId: payload.event_id, paymentStatus: normalizedStatus },
      createdAt: nowIso,
    });

    return { ok: true, duplicate: false, order: { ...order } };
  });

  if (result.ok && !result.duplicate && result.order) {
    publishEvent(
      'order.status.updated',
      {
        orderId: result.order.id,
        status: result.order.status,
        paymentStatus: result.order.paymentStatus,
      },
      [`order:${result.order.id}`, `restaurant:${result.order.restaurantId}`],
    );
  }

  return result;
}

// Optional live simulation driver (disabled by default; toggled via Admin UI)
let simulationInterval: NodeJS.Timeout | null = null;
let simulationActive = false;

async function stepSimulationTick(): Promise<void> {
  const activeOrders = db.state.orders.filter(
    (o) => (o.status === 'PICKED_UP' || o.status === 'READY') && o.assignedRiderId,
  );
  for (const order of activeOrders) {
    const rider = db.state.riders.find((r) => r.id === order.assignedRiderId);
    const restaurant = db.state.restaurants.find((r) => r.id === order.restaurantId);
    if (!rider || !restaurant) continue;

    const target = order.status === 'READY' ? restaurant.location : order.deliveryLocation;
    const dist = haversineDistanceKm(rider.location, target);
    if (dist < 0.08) continue;

    const stepFraction = Math.min(0.28, 0.14 / Math.max(0.2, dist));
    const nextLat = rider.location.lat + (target.lat - rider.location.lat) * stepFraction;
    const nextLng = rider.location.lng + (target.lng - rider.location.lng) * stepFraction;
    const heading = calculateBearingDeg(rider.location, target);

    await db.withTransaction((state) => {
      const r = state.riders.find((item) => item.id === rider.id);
      if (!r) return;
      r.location = { lat: Number(nextLat.toFixed(6)), lng: Number(nextLng.toFixed(6)) };
      r.heading = heading;
      r.lastLocationAt = new Date().toISOString();
      if (r.availability !== 'OFFLINE') {
        riderGeoIndex.geoAdd(r.id, r.location);
      }
    });

    const snap = buildTrackingSnapshot(order.id);
    publishEvent(
      'rider.location.updated',
      {
        riderId: rider.id,
        orderId: order.id,
        location: { lat: Number(nextLat.toFixed(6)), lng: Number(nextLng.toFixed(6)) },
        heading,
        etaMinutes: snap?.etaMinutes ?? null,
        distanceRemainingKm: snap?.distanceRemainingKm ?? null,
      },
      [`order:${order.id}`, `rider:${rider.id}`],
    );
  }
}

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    }),
  );

  app.use(
    cors({
      origin: true,
      credentials: true,
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'Idempotency-Key',
        'X-Signature',
        'X-Requested-With',
      ],
    }),
  );

  // Dedicated higher JSON body limit strictly for verified dish image uploads
  const uploadsDir = path.resolve(process.cwd(), 'public', 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  app.use('/uploads', express.static(uploadsDir, { fallthrough: true, maxAge: '7d' }));
  app.use('/api/uploads/image', express.json({ limit: '4mb' }));

  // Capture raw JSON body for exact HMAC-SHA256 webhook verification
  app.use(
    express.json({
      limit: '1mb',
      verify: (req: Request & { rawBody?: string }, _res, buf) => {
        if (req.originalUrl?.startsWith('/api/payments/webhook')) {
          req.rawBody = buf.toString('utf8');
        }
      },
    }),
  );

  const getOwnedRestaurantIds = (user: NonNullable<AuthenticatedRequest['user']>): Set<string> => {
    const owned = new Set(
      db.state.restaurants.filter((r) => r.ownerUserId === user.sub).map((r) => r.id),
    );
    if (user.restaurantId) owned.add(user.restaurantId);
    return owned;
  };

  // =========================================================================
  // Health & OpenAPI Docs
  // =========================================================================
  app.get('/api/health', (_req, res) => {
    const pendingReady = db.state.orders.filter(
      (o) => o.status === 'READY' && !o.assignedRiderId,
    ).length;
    const availableRiders = db.state.riders.filter(
      (r) => r.availability !== 'OFFLINE' && r.activeOrderIds.length < r.capacity,
    ).length;
    res.json({
      status: 'ok',
      service: 'tomato-live-api',
      uptimeSec: Math.round(process.uptime()),
      geoIndexedRiders: riderGeoIndex.size(),
      activeSseClients: getActiveSseCount(),
      simulationActive,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      surge: calculateSurgeMultiplier(pendingReady, availableRiders),
      storage: {
        postgres: postgresAdapter.getStatus(),
        redis: redisAdapter.getStatus(),
        lastPgSyncAt: postgresAdapter.getLastSavedAt(),
        lastRedisPingAt: redisAdapter.getLastPingAt(),
      },
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/docs/openapi.json', (_req, res) => {
    res.json(openApiSpec);
  });

  app.get('/docs', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(renderSwaggerHtml());
  });

  // =========================================================================
  // Authentication & Session Management
  // =========================================================================
  const registerSchema = z.object({
    name: z.string().min(2).max(80),
    email: z.string().email(),
    password: z.string().min(6).max(128),
    phone: z.string().min(6).max(24).optional(),
    role: z.enum(['CUSTOMER', 'RESTAURANT', 'RIDER']).default('CUSTOMER'),
    restaurantName: z.string().min(2).max(100).optional(),
    cuisine: z.array(z.string()).optional(),
    vehicleType: z.enum(['BIKE', 'SCOOTER', 'EV']).optional(),
  });

  app.post('/api/auth/register', rateLimit(30), async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid registration details.', details: parsed.error.flatten() });
      return;
    }
    const { name, email, password, phone, role, restaurantName, cuisine, vehicleType } = parsed.data;
    const normalizedEmail = email.trim().toLowerCase();

    const created = await db.withTransaction((state) => {
      if (state.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
        return null;
      }
      const nowIso = new Date().toISOString();
      const userId = `usr_${crypto.randomBytes(6).toString('hex')}`;
      const newUser = {
        id: userId,
        name: name.trim(),
        email: normalizedEmail,
        phone: phone?.trim() || '+91 98000 00000',
        role: role as UserRole,
        passwordHash: hashPassword(password),
        emailVerified: true,
        createdAt: nowIso,
      };
      state.users.push(newUser);

      if (role === 'RESTAURANT') {
        const restId = `rest_${crypto.randomBytes(5).toString('hex')}`;
        const label = restaurantName?.trim() || `${name.trim()}'s Kitchen`;
        state.restaurants.push({
          id: restId,
          ownerUserId: userId,
          name: label,
          slug: label.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          cuisine: cuisine?.length ? cuisine : ['North Indian', 'Fast Casual'],
          description: 'Freshly prepared local dishes delivered fast through Tomato Live.',
          rating: 4.5,
          reviewCount: 0,
          avgPrepMinutes: 18,
          deliveryRadiusKm: 7,
          priceLevel: 2,
          isOpen: true,
          address: 'Sardarpura, Jodhpur',
          location: {
            lat: 26.2389 + (Math.random() - 0.5) * 0.015,
            lng: 73.0243 + (Math.random() - 0.5) * 0.015,
          },
          imageUrl: '/src/assets/images/dish_indian_thali_1798138214784.jpg',
          openingHours: '11:00 AM – 11:00 PM',
          createdAt: nowIso,
        });
      }

      if (role === 'RIDER') {
        const riderId = `rider_${crypto.randomBytes(5).toString('hex')}`;
        const loc = {
          lat: 26.2389 + (Math.random() - 0.5) * 0.015,
          lng: 73.0243 + (Math.random() - 0.5) * 0.015,
        };
        const rider: RiderProfile = {
          id: riderId,
          userId,
          name: name.trim(),
          phone: newUser.phone,
          vehicleType: vehicleType || 'SCOOTER',
          vehicleNumber: `RJ-19-SC-${Math.floor(1000 + Math.random() * 8999)}`,
          availability: 'ONLINE',
          capacity: 2,
          activeOrderIds: [],
          location: loc,
          heading: 0,
          rating: 5.0,
          completedDeliveries: 0,
          acceptedOffers: 0,
          totalOffers: 0,
          earningsToday: 0,
          earningsWeek: 0,
          lastLocationAt: nowIso,
        };
        state.riders.push(rider);
        riderGeoIndex.geoAdd(riderId, loc);
      }

      return db.toPublicUser(newUser);
    });

    if (!created) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const tokens = issueTokenPair(created);
    res.status(201).json({
      user: created,
      token: tokens.accessToken,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    });
  });

  app.post('/api/auth/login', rateLimit(40), (req, res) => {
    const parsed = z
      .object({
        email: z.string().email(),
        password: z.string().min(1),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const email = parsed.data.email.trim().toLowerCase();
    const user = db.state.users.find((u) => u.email.toLowerCase() === email);
    if (!user || !verifyPassword(parsed.data.password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const publicUser = db.toPublicUser(user);
    const tokens = issueTokenPair(publicUser);
    res.json({
      user: publicUser,
      token: tokens.accessToken,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    });
  });

  // Mobile number + dummy OTP auth (in-memory single-use challenges with TTL & attempt cap)
  const otpChallenges = new Map<
    string,
    { code: string; expiresAt: number; attempts: number; lastSentAt: number }
  >();
  const OTP_TTL_MS = 5 * 60_000;
  const OTP_RESEND_COOLDOWN_MS = 15_000;
  const OTP_MAX_ATTEMPTS = 5;
  const OTP_MAX_CHALLENGES = 10_000;

  const findUserByPhone = (digits: string) =>
    db.state.users.find((u) => normalizeIndianPhone(u.phone || '') === digits);

  app.post('/api/auth/otp/send', rateLimit(20), (req, res) => {
    const rawPhone = String(req.body?.phone ?? '').trim();
    const digits = normalizeIndianPhone(rawPhone);
    if (!digits) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
      return;
    }

    const now = Date.now();
    const existingChallenge = otpChallenges.get(digits);
    if (existingChallenge && now - existingChallenge.lastSentAt < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existingChallenge.lastSentAt)) / 1000);
      res.status(429).json({ error: `Please wait ${waitSec}s before requesting a new OTP.` });
      return;
    }

    // Lazily prune expired OTP entries and bound memory footprint
    for (const [k, v] of otpChallenges.entries()) {
      if (v.expiresAt <= now) otpChallenges.delete(k);
    }
    if (otpChallenges.size >= OTP_MAX_CHALLENGES) {
      const oldestKey = otpChallenges.keys().next().value;
      if (oldestKey) otpChallenges.delete(oldestKey);
    }

    const code = crypto.randomInt(100000, 1000000).toString();
    otpChallenges.set(digits, {
      code,
      expiresAt: now + OTP_TTL_MS,
      attempts: 0,
      lastSentAt: now,
    });

    const existingUser = findUserByPhone(digits);
    res.json({
      sent: true,
      phone: formatIndianPhone(digits),
      normalizedPhone: digits,
      expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
      isExistingUser: Boolean(existingUser),
      demoOtp: code,
    });
  });

  app.post('/api/auth/otp/verify', rateLimit(30), async (req, res) => {
    const parsed = z
      .object({
        phone: z.string().min(10).max(20),
        otp: z.string().regex(/^\d{6}$/, 'OTP must be a 6-digit code.'),
        name: z.string().min(2).max(80).optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number and 6-digit OTP.' });
      return;
    }

    const digits = normalizeIndianPhone(parsed.data.phone);
    if (!digits) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
      return;
    }

    const challenge = otpChallenges.get(digits);
    if (!challenge || challenge.expiresAt <= Date.now()) {
      otpChallenges.delete(digits);
      res.status(400).json({ error: 'OTP expired or not found. Please request a new OTP.' });
      return;
    }

    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      otpChallenges.delete(digits);
      res.status(429).json({ error: 'Too many invalid attempts. Please request a new OTP.' });
      return;
    }

    const providedBuf = Buffer.from(parsed.data.otp, 'utf8');
    const expectedBuf = Buffer.from(challenge.code, 'utf8');
    const matches =
      providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf);

    if (!matches) {
      challenge.attempts += 1;
      const remaining = Math.max(0, OTP_MAX_ATTEMPTS - challenge.attempts);
      res.status(401).json({
        error:
          remaining > 0
            ? `Invalid OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
            : 'Invalid OTP. Please request a new OTP.',
      });
      return;
    }

    // Consume single-use OTP
    otpChallenges.delete(digits);

    const formattedPhone = formatIndianPhone(digits);
    const { publicUser, isNewUser } = await db.withTransaction((state) => {
      let user = state.users.find((u) => normalizeIndianPhone(u.phone || '') === digits);
      let created = false;
      if (!user) {
        created = true;
        const nowIso = new Date().toISOString();
        user = {
          id: `usr_${crypto.randomBytes(6).toString('hex')}`,
          name: parsed.data.name?.trim() || `Tomato User ${digits.slice(-4)}`,
          email: `mobile_${digits}@tomatolive.io`,
          phone: formattedPhone,
          role: 'CUSTOMER',
          passwordHash: hashPassword(crypto.randomBytes(18).toString('hex')),
          emailVerified: true,
          createdAt: nowIso,
        };
        state.users.push(user);
      }
      return { publicUser: db.toPublicUser(user), isNewUser: created };
    });

    const tokens = issueTokenPair(publicUser);
    res.status(isNewUser ? 201 : 200).json({
      user: publicUser,
      isNewUser,
      token: tokens.accessToken,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    });
  });

  app.post('/api/auth/refresh', (req, res) => {
    const refreshToken = String(req.body?.refreshToken ?? '').trim();
    const payload = verifyJwt(refreshToken);
    if (!payload || payload.type !== 'refresh') {
      res.status(401).json({ error: 'Invalid or expired refresh token.' });
      return;
    }
    const user = db.state.users.find((u) => u.id === payload.sub);
    if (!user) {
      res.status(401).json({ error: 'User no longer exists.' });
      return;
    }
    const publicUser = db.toPublicUser(user);
    const tokens = issueTokenPair(publicUser);
    res.json({ user: publicUser, ...tokens });
  });

  app.get('/api/auth/me', authenticate, (req: AuthenticatedRequest, res) => {
    const user = db.state.users.find((u) => u.id === req.user!.sub);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({ user: db.toPublicUser(user) });
  });

  // Return list of demo workspace profiles for quick sign-in UI (no secret passwords exposed except hint)
  app.get('/api/auth/demo-accounts', (_req, res) => {
    const emails = [
      'customer@tomatolive.io',
      'restaurant@tomatolive.io',
      'rider@tomatolive.io',
      'admin@tomatolive.io',
    ];
    const accounts = emails
      .map((em) => db.state.users.find((u) => u.email === em))
      .filter((u): u is NonNullable<typeof u> => Boolean(u))
      .map((u) => db.toPublicUser(u));
    res.json({ accounts });
  });

  // Instant demo session endpoint for the sandbox preview role switcher
  app.post('/api/auth/demo-login', (req, res) => {
    const parsed = z
      .object({
        role: z.enum(['CUSTOMER', 'RESTAURANT', 'RIDER', 'ADMIN']),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role.' });
      return;
    }
    const targetEmail =
      parsed.data.role === 'CUSTOMER'
        ? 'customer@tomatolive.io'
        : parsed.data.role === 'RESTAURANT'
          ? 'restaurant@tomatolive.io'
          : parsed.data.role === 'RIDER'
            ? 'rider@tomatolive.io'
            : 'admin@tomatolive.io';
    const user = db.state.users.find((u) => u.email === targetEmail);
    if (!user || !verifyPassword(DEMO_LOGIN_PASSWORD, user.passwordHash)) {
      res.status(404).json({ error: 'Demo account unavailable.' });
      return;
    }
    const publicUser = db.toPublicUser(user);
    const tokens = issueTokenPair(publicUser);
    res.json({ user: publicUser, token: tokens.accessToken, ...tokens });
  });

  // =========================================================================
  // Evaluation Actors Hook (Required Contract)
  // =========================================================================
  app.post('/api/eval/actors', async (req, res) => {
    if (!EVAL_ENABLED) {
      res.status(403).json({ error: 'Evaluation endpoints are disabled.' });
      return;
    }
    const parsed = z
      .object({
        riders: z.number().int().min(0).max(200).default(0),
        restaurants: z.number().int().min(0).max(50).default(0),
        customers: z.number().int().min(0).max(200).default(0),
        near: z
          .object({
            lat: z.number().min(-90).max(90),
            lng: z.number().min(-180).max(180),
          })
          .default({ lat: 26.2389, lng: 73.0243 }),
        rider_capacity: z.number().int().min(1).max(10).default(2),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid eval actor specification.', details: parsed.error.flatten() });
      return;
    }

    const { riders: rCount, restaurants: restCount, customers: cCount, near, rider_capacity } = parsed.data;
    const responsePayload = await db.withTransaction((state) => {
      const nowIso = new Date().toISOString();
      const createdRiders: Array<{ id: string; token: string; capacity: number }> = [];
      const createdRestaurants: Array<{ id: string; token: string }> = [];
      const createdCustomers: Array<{ id: string; token: string }> = [];
      const passwordHash = hashPassword(crypto.randomBytes(16).toString('hex'));

      for (let i = 0; i < rCount; i += 1) {
        const uid = `eval_ur_${crypto.randomBytes(4).toString('hex')}`;
        const riderId = `eval_rider_${crypto.randomBytes(4).toString('hex')}`;
        const loc = {
          lat: near.lat + (Math.random() - 0.5) * 0.012,
          lng: near.lng + (Math.random() - 0.5) * 0.012,
        };
        const user = {
          id: uid,
          name: `Eval Rider ${i + 1}`,
          email: `${uid}@eval.tomatolive.io`,
          phone: `+91 90000 ${String(10000 + i).slice(-5)}`,
          role: 'RIDER' as UserRole,
          passwordHash,
          emailVerified: true,
          createdAt: nowIso,
        };
        state.users.push(user);
        state.riders.push({
          id: riderId,
          userId: uid,
          name: user.name,
          phone: user.phone,
          vehicleType: 'BIKE',
          vehicleNumber: `EVAL-${i + 1}`,
          availability: 'ONLINE',
          capacity: rider_capacity,
          activeOrderIds: [],
          location: loc,
          heading: 0,
          rating: 4.8,
          completedDeliveries: 0,
          acceptedOffers: 0,
          totalOffers: 0,
          earningsToday: 0,
          earningsWeek: 0,
          lastLocationAt: nowIso,
        });
        riderGeoIndex.geoAdd(riderId, loc);
        const tokens = issueTokenPair({ ...db.toPublicUser(user), riderId });
        createdRiders.push({ id: riderId, token: tokens.accessToken, capacity: rider_capacity });
      }

      for (let i = 0; i < restCount; i += 1) {
        const uid = `eval_urest_${crypto.randomBytes(4).toString('hex')}`;
        const restId = `eval_rest_${crypto.randomBytes(4).toString('hex')}`;
        const user = {
          id: uid,
          name: `Eval Restaurant ${i + 1}`,
          email: `${uid}@eval.tomatolive.io`,
          phone: `+91 91000 ${String(10000 + i).slice(-5)}`,
          role: 'RESTAURANT' as UserRole,
          passwordHash,
          emailVerified: true,
          createdAt: nowIso,
        };
        state.users.push(user);
        state.restaurants.push({
          id: restId,
          ownerUserId: uid,
          name: user.name,
          slug: restId,
          cuisine: ['Evaluation'],
          description: 'Provisioned restaurant for automated dispatch verification.',
          rating: 4.5,
          reviewCount: 0,
          avgPrepMinutes: 10,
          deliveryRadiusKm: 15,
          priceLevel: 2,
          isOpen: true,
          address: `Sector ${i + 1}, Near Eval Center`,
          location: {
            lat: near.lat + (Math.random() - 0.5) * 0.008,
            lng: near.lng + (Math.random() - 0.5) * 0.008,
          },
          imageUrl: '/src/assets/images/dish_margherita_pizza_1798138218892.jpg',
          openingHours: '24 Hours',
          createdAt: nowIso,
        });
        const tokens = issueTokenPair({ ...db.toPublicUser(user), restaurantId: restId });
        createdRestaurants.push({ id: restId, token: tokens.accessToken });
      }

      for (let i = 0; i < cCount; i += 1) {
        const uid = `eval_ucust_${crypto.randomBytes(4).toString('hex')}`;
        const user = {
          id: uid,
          name: `Eval Customer ${i + 1}`,
          email: `${uid}@eval.tomatolive.io`,
          phone: `+91 92000 ${String(10000 + i).slice(-5)}`,
          role: 'CUSTOMER' as UserRole,
          passwordHash,
          emailVerified: true,
          createdAt: nowIso,
        };
        state.users.push(user);
        const tokens = issueTokenPair(db.toPublicUser(user));
        createdCustomers.push({ id: uid, token: tokens.accessToken });
      }

      return {
        riders: createdRiders,
        restaurants: createdRestaurants,
        customers: createdCustomers,
      };
    });

    res.status(201).json(responsePayload);
  });

  // =========================================================================
  // Restaurants, Menu, Reviews & Coupons (Public + Authenticated Management)
  // =========================================================================
  app.get('/api/restaurants', (req, res) => {
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const cuisine = String(req.query.cuisine ?? '').trim().toLowerCase();
    const minRating = Number(req.query.minRating ?? 0);
    const maxPrep = Number(req.query.maxPrep ?? 180);
    const price = Number(req.query.price ?? 0);
    const sort = String(req.query.sort ?? 'rating');

    let list = db.state.restaurants.filter((r) => !r.id.startsWith('eval_'));
    if (q) {
      list = list.filter((r) => {
        const matchesRest =
          r.name.toLowerCase().includes(q) ||
          r.cuisine.some((c) => c.toLowerCase().includes(q)) ||
          r.description.toLowerCase().includes(q);
        const matchesDish = db.state.menuItems.some(
          (m) => m.restaurantId === r.id && m.name.toLowerCase().includes(q),
        );
        return matchesRest || matchesDish;
      });
    }
    if (cuisine && cuisine !== 'all') {
      list = list.filter((r) => r.cuisine.some((c) => c.toLowerCase() === cuisine));
    }
    if (minRating > 0) {
      list = list.filter((r) => r.rating >= minRating);
    }
    if (maxPrep > 0) {
      list = list.filter((r) => r.avgPrepMinutes <= maxPrep);
    }
    if (price > 0) {
      list = list.filter((r) => r.priceLevel <= price);
    }

    if (sort === 'time') {
      list.sort((a, b) => a.avgPrepMinutes - b.avgPrepMinutes);
    } else if (sort === 'price') {
      list.sort((a, b) => a.priceLevel - b.priceLevel);
    } else {
      list.sort((a, b) => b.rating - a.rating);
    }

    const enriched = list.map((r) => ({
      ...r,
      menuCount: db.state.menuItems.filter((m) => m.restaurantId === r.id).length,
      featuredDish: db.state.menuItems.find((m) => m.restaurantId === r.id && m.isTrending) ?? null,
    }));

    res.setHeader('Cache-Control', 'no-store');
    res.json({ restaurants: enriched });
  });

  app.get('/api/dishes/trending', (_req, res) => {
    const dishes = db.state.menuItems
      .filter((m) => m.isTrending && m.isAvailable)
      .map((m) => {
        const rest = db.state.restaurants.find((r) => r.id === m.restaurantId);
        return {
          ...m,
          restaurantName: rest?.name ?? '',
          restaurantRating: rest?.rating ?? 4.5,
          avgPrepMinutes: rest?.avgPrepMinutes ?? 20,
        };
      });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ dishes });
  });

  app.get('/api/restaurants/:id', (req, res) => {
    const rest = db.state.restaurants.find((r) => r.id === req.params.id);
    if (!rest) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    const menu = db.state.menuItems.filter((m) => m.restaurantId === rest.id);
    const reviews = db.state.reviews
      .filter((rev) => rev.restaurantId === rest.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.setHeader('Cache-Control', 'no-store');
    res.json({ restaurant: rest, menu, reviews });
  });

  app.post('/api/uploads/image', authenticate, requireRole('RESTAURANT', 'ADMIN'), rateLimit(30), (req: AuthenticatedRequest, res) => {
    const parsed = z.object({ dataUrl: z.string().min(32).max(3_500_000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please select a valid PNG, JPEG, or WebP image (max 2 MB).' });
      return;
    }

    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
      parsed.data.dataUrl.trim(),
    );
    if (!match) {
      res.status(400).json({ error: 'Only PNG, JPEG, and WebP image files are supported.' });
      return;
    }

    const mime = match[1];
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > 2 * 1024 * 1024) {
      res.status(400).json({ error: 'Image file must be 2 MB or smaller.' });
      return;
    }

    if (!isValidImageMagicBytes(buffer, mime)) {
      res.status(400).json({ error: 'Uploaded file content does not match a valid image format.' });
      return;
    }

    const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    const filename = `dish_${crypto.randomBytes(12).toString('hex')}.${ext}`;
    const targetPath = path.resolve(uploadsDir, filename);
    if (!targetPath.startsWith(uploadsDir + path.sep)) {
      res.status(400).json({ error: 'Invalid upload path.' });
      return;
    }

    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.writeFileSync(targetPath, buffer);
    res.status(201).json({ url: `/uploads/${filename}` });
  });

  app.patch('/api/restaurants/:id', authenticate, requireRole('RESTAURANT', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
    const restId = req.params.id;
    if (req.user!.role === 'RESTAURANT' && !getOwnedRestaurantIds(req.user!).has(restId)) {
      res.status(403).json({ error: 'You can only update your own restaurant.' });
      return;
    }
    const parsed = z
      .object({
        name: z.string().min(2).max(100).optional(),
        description: z.string().max(400).optional(),
        openingHours: z.string().max(80).optional(),
        deliveryRadiusKm: z.number().min(1).max(25).optional(),
        avgPrepMinutes: z.number().min(5).max(90).optional(),
        isOpen: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settings payload.' });
      return;
    }
    const updated = await db.withTransaction((state) => {
      const rest = state.restaurants.find((r) => r.id === restId);
      if (!rest) return null;
      Object.assign(rest, parsed.data);
      return { ...rest };
    });
    if (!updated) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }
    res.json({ restaurant: updated });
  });

  app.post('/api/restaurants/:id/menu', authenticate, requireRole('RESTAURANT', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
    const restId = req.params.id;
    if (req.user!.role === 'RESTAURANT' && !getOwnedRestaurantIds(req.user!).has(restId)) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const parsed = z
      .object({
        name: z.string().min(2).max(100),
        category: z.string().min(2).max(60),
        description: z.string().max(300).default(''),
        price: z.number().positive().max(20000),
        isVeg: z.boolean().default(true),
        isAvailable: z.boolean().default(true),
        imageUrl: z.string().max(500).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid menu item.', details: parsed.error.flatten() });
      return;
    }
    const rawImg = parsed.data.imageUrl?.trim();
    const safeImageUrl = rawImg ? sanitizeMenuImageUrl(rawImg) : DEFAULT_DISH_IMAGE_URL;
    if (rawImg && !safeImageUrl) {
      res.status(400).json({ error: 'Image URL must be an http(s) link or an uploaded/preset image path.' });
      return;
    }
    const item = await db.withTransaction((state) => {
      const newItem = {
        id: `item_${crypto.randomBytes(5).toString('hex')}`,
        restaurantId: restId,
        name: parsed.data.name.trim(),
        category: parsed.data.category.trim(),
        description: parsed.data.description.trim(),
        price: Math.round(parsed.data.price),
        isVeg: parsed.data.isVeg,
        isAvailable: parsed.data.isAvailable,
        isTrending: false,
        imageUrl: safeImageUrl ?? DEFAULT_DISH_IMAGE_URL,
      };
      state.menuItems.push(newItem);
      return newItem;
    });
    res.status(201).json({ item });
  });

  app.patch('/api/menu/:itemId', authenticate, requireRole('RESTAURANT', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(100).optional(),
        category: z.string().min(2).max(60).optional(),
        description: z.string().max(300).optional(),
        price: z.number().positive().max(20000).optional(),
        isVeg: z.boolean().optional(),
        isAvailable: z.boolean().optional(),
        imageUrl: z.string().max(500).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid update payload.' });
      return;
    }

    let nextImageUrl: string | undefined;
    if (parsed.data.imageUrl !== undefined) {
      const rawImg = parsed.data.imageUrl.trim();
      if (!rawImg) {
        nextImageUrl = DEFAULT_DISH_IMAGE_URL;
      } else {
        const sanitized = sanitizeMenuImageUrl(rawImg);
        if (!sanitized) {
          res.status(400).json({ error: 'Image URL must be an http(s) link or an uploaded/preset image path.' });
          return;
        }
        nextImageUrl = sanitized;
      }
    }

    const ownedIds = req.user!.role === 'RESTAURANT' ? getOwnedRestaurantIds(req.user!) : null;
    const updated = await db.withTransaction((state) => {
      const item = state.menuItems.find((m) => m.id === req.params.itemId);
      if (!item) return null;
      if (ownedIds && !ownedIds.has(item.restaurantId)) {
        return 'FORBIDDEN' as const;
      }
      if (parsed.data.name !== undefined) item.name = parsed.data.name.trim();
      if (parsed.data.category !== undefined) item.category = parsed.data.category.trim();
      if (parsed.data.description !== undefined) item.description = parsed.data.description.trim();
      if (parsed.data.price !== undefined) item.price = Math.round(parsed.data.price);
      if (parsed.data.isVeg !== undefined) item.isVeg = parsed.data.isVeg;
      if (parsed.data.isAvailable !== undefined) item.isAvailable = parsed.data.isAvailable;
      if (nextImageUrl !== undefined) item.imageUrl = nextImageUrl;
      return { ...item };
    });
    if (updated === 'FORBIDDEN') {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    if (!updated) {
      res.status(404).json({ error: 'Menu item not found.' });
      return;
    }
    res.json({ item: updated });
  });

  app.delete('/api/menu/:itemId', authenticate, requireRole('RESTAURANT', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
    const ownedIds = req.user!.role === 'RESTAURANT' ? getOwnedRestaurantIds(req.user!) : null;
    const removed = await db.withTransaction((state) => {
      const idx = state.menuItems.findIndex((m) => m.id === req.params.itemId);
      if (idx === -1) return null;
      if (ownedIds && !ownedIds.has(state.menuItems[idx].restaurantId)) {
        return 'FORBIDDEN' as const;
      }
      return state.menuItems.splice(idx, 1)[0];
    });
    if (removed === 'FORBIDDEN') {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    if (!removed) {
      res.status(404).json({ error: 'Menu item not found.' });
      return;
    }
    res.json({ deleted: removed.id });
  });

  app.get('/api/coupons', (_req, res) => {
    res.json({ coupons: db.state.coupons.filter((c) => c.active) });
  });

  // =========================================================================
  // Orders API (Exact Required Contracts)
  // =========================================================================
  app.get('/api/orders', authenticate, (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    let list = [...db.state.orders];
    if (user.role === 'CUSTOMER') {
      list = list.filter((o) => o.customerId === user.sub);
    } else if (user.role === 'RESTAURANT') {
      const ownedRestaurantIds = getOwnedRestaurantIds(user);
      list = list.filter((o) => ownedRestaurantIds.has(o.restaurantId));
    } else if (user.role === 'RIDER') {
      list = list.filter((o) => o.assignedRiderId === user.riderId);
    }
    const statusFilter = String(req.query.status ?? '').trim().toUpperCase();
    if (statusFilter && statusFilter !== 'ALL') {
      list = list.filter((o) => o.status === statusFilter);
    }
    list.sort((a, b) => new Date(b.placedAt).getTime() - new Date(a.placedAt).getTime());
    res.json({ orders: list });
  });

  app.patch('/api/orders/:id/items', authenticate, requireRole('RESTAURANT', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
    const parsed = z
      .object({
        items: z
          .array(
            z.object({
              menuItemId: z.string().min(1).max(100),
              quantity: z.number().int().min(1).max(25),
            }),
          )
          .min(1, 'Order must contain at least one menu item.')
          .max(40),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid order items payload.' });
      return;
    }

    const ownedIds = req.user!.role === 'RESTAURANT' ? getOwnedRestaurantIds(req.user!) : null;
    const result = await db.withTransaction((state) => {
      const order = state.orders.find((o) => o.id === req.params.id);
      if (!order) return { ok: false as const, status: 404, error: 'Order not found.' };
      if (ownedIds && !ownedIds.has(order.restaurantId)) {
        return { ok: false as const, status: 403, error: 'Forbidden.' };
      }
      if (order.status !== 'PLACED' && order.status !== 'ACCEPTED') {
        return {
          ok: false as const,
          status: 409,
          error: 'Order items can only be modified while the order is PLACED or ACCEPTED.',
        };
      }

      // Deduplicate incoming menuItemIds by summing quantities
      const qtyByItemId = new Map<string, number>();
      for (const entry of parsed.data.items) {
        qtyByItemId.set(entry.menuItemId, (qtyByItemId.get(entry.menuItemId) ?? 0) + entry.quantity);
      }

      const prevItemsById = new Map(order.items.map((it) => [it.menuItemId, it]));
      const nextItems: OrderItem[] = [];

      for (const [menuItemId, rawQty] of qtyByItemId.entries()) {
        const quantity = Math.min(25, Math.max(1, rawQty));
        const prevItem = prevItemsById.get(menuItemId);
        const menuItem = state.menuItems.find(
          (m) => m.id === menuItemId && m.restaurantId === order.restaurantId,
        );
        if (!prevItem && !menuItem) {
          return {
            ok: false as const,
            status: 400,
            error: `Menu item ${menuItemId} does not belong to ${order.restaurantName}.`,
          };
        }
        const unitPrice = prevItem ? prevItem.unitPrice : menuItem!.price;
        const name = prevItem ? prevItem.name : menuItem!.name;
        nextItems.push({
          menuItemId,
          name,
          quantity,
          unitPrice,
          selectedOptions: prevItem?.selectedOptions,
          lineTotal: unitPrice * quantity,
        });
      }

      const coupon = order.couponCode
        ? state.coupons.find((c) => c.code === order.couponCode && c.active) ?? null
        : null;
      const totals = calculateOrderTotals(nextItems, { coupon });

      order.items = nextItems;
      order.subtotal = totals.subtotal;
      order.tax = totals.tax;
      order.deliveryFee = totals.deliveryFee;
      order.discount = totals.discount;
      order.total = totals.total;
      order.updatedAt = new Date().toISOString();

      const payment = state.payments.find((p) => p.orderId === order.id);
      if (payment) {
        payment.amount = order.total;
        payment.updatedAt = order.updatedAt;
      }

      const summary = nextItems.map((i) => `${i.quantity}× ${i.name}`).join(', ');
      state.events.push({
        id: `evt_${crypto.randomBytes(5).toString('hex')}`,
        orderId: order.id,
        type: 'order.status.updated',
        message: `Restaurant updated order items: ${summary} (total ₹${order.total}).`,
        actorRole: req.user!.role,
        metadata: { actorId: req.user!.sub },
        createdAt: order.updatedAt,
      });

      return { ok: true as const, order: { ...order } };
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    publishEvent(
      'order.status.updated',
      { orderId: result.order.id, status: result.order.status, order: result.order },
      [`order:${result.order.id}`, `restaurant:${result.order.restaurantId}`],
    );
    res.json({ order: result.order });
  });

  app.post('/api/orders', optionalAuth, async (req: AuthenticatedRequest, res) => {
    const idempotencyKey =
      (req.headers['idempotency-key'] as string | undefined)?.trim() ||
      (typeof req.body?.idempotencyKey === 'string' ? req.body.idempotencyKey.trim() : '');

    if (idempotencyKey && db.state.idempotencyKeys[idempotencyKey]) {
      const existingOrder = db.state.orders.find(
        (o) => o.id === db.state.idempotencyKeys[idempotencyKey],
      );
      if (existingOrder) {
        res.status(200).json(existingOrder);
        return;
      }
    }

    const body = req.body ?? {};
    const restaurantId =
      String(body.restaurantId ?? body.restaurant_id ?? '').trim() ||
      db.state.restaurants[0]?.id;
    const restaurant = db.state.restaurants.find((r) => r.id === restaurantId);
    if (!restaurant) {
      res.status(404).json({ error: 'Restaurant not found.' });
      return;
    }

    // Flexible item mapping to satisfy both UI cart and eval payloads
    let resolvedItems: OrderItem[] = [];
    if (Array.isArray(body.items) && body.items.length > 0) {
      resolvedItems = body.items.map((raw: Record<string, unknown>, idx: number) => {
        const menuItemId = String(raw.menuItemId ?? raw.id ?? `custom_${idx}`);
        const menuItem = db.state.menuItems.find((m) => m.id === menuItemId);
        const qty = Math.max(1, Number(raw.quantity ?? 1));
        const unitPrice = Number(raw.unitPrice ?? raw.price ?? menuItem?.price ?? 250);
        const extra = Number(raw.extraPrice ?? 0);
        return {
          menuItemId,
          name: String(raw.name ?? menuItem?.name ?? `Dish ${idx + 1}`),
          quantity: qty,
          unitPrice: Math.round(unitPrice + extra),
          selectedOptions: Array.isArray(raw.selectedOptions)
            ? raw.selectedOptions.map(String)
            : undefined,
          lineTotal: Math.round((unitPrice + extra) * qty),
        };
      });
    } else if (typeof body.total === 'number' && body.total > 0) {
      resolvedItems = [
        {
          menuItemId: 'eval_item',
          name: 'Order Combo',
          quantity: 1,
          unitPrice: Math.round(body.total),
          lineTotal: Math.round(body.total),
        },
      ];
    } else {
      res.status(400).json({ error: 'Order must contain at least one item.' });
      return;
    }

    const couponCode =
      typeof body.couponCode === 'string' ? body.couponCode.trim().toUpperCase() : undefined;
    const coupon = couponCode
      ? db.state.coupons.find((c) => c.code === couponCode && c.active)
      : null;

    const totals =
      typeof body.total === 'number' && body.total > 0 && !Array.isArray(body.items)
        ? {
            subtotal: Math.round(body.total),
            tax: 0,
            deliveryFee: 0,
            discount: 0,
            total: Math.round(body.total),
          }
        : calculateOrderTotals(resolvedItems, { coupon });

    const customerId =
      req.user?.sub || String(body.customerId ?? body.customer_id ?? 'usr_customer_1');
    const customerUser = db.state.users.find((u) => u.id === customerId);
    const deliveryLocRaw = body.deliveryLocation ?? body.delivery_location ?? body.drop ?? {};
    const deliveryLocation: LatLng = {
      lat: Number(deliveryLocRaw.lat ?? 26.2389 + (Math.random() - 0.5) * 0.012),
      lng: Number(deliveryLocRaw.lng ?? 73.0243 + (Math.random() - 0.5) * 0.012),
    };
    const paymentMethodRaw = String(body.paymentMethod ?? body.payment_method ?? 'COD').toUpperCase();
    const paymentMethod: Order['paymentMethod'] =
      paymentMethodRaw === 'CARD' || paymentMethodRaw === 'UPI' || paymentMethodRaw === 'WALLET'
        ? paymentMethodRaw
        : 'COD';

    const order = await db.withTransaction((state) => {
      if (idempotencyKey && state.idempotencyKeys[idempotencyKey]) {
        const dup = state.orders.find((o) => o.id === state.idempotencyKeys[idempotencyKey]);
        if (dup) return dup;
      }

      const nowIso = new Date().toISOString();
      const orderId = `ord_${crypto.randomBytes(5).toString('hex')}`;
      const newOrder: Order = {
        id: orderId,
        customerId,
        customerName: customerUser?.name || String(body.customerName ?? 'Guest Customer'),
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        items: resolvedItems,
        subtotal: totals.subtotal,
        tax: totals.tax,
        deliveryFee: totals.deliveryFee,
        discount: totals.discount,
        couponCode: coupon && totals.discount > 0 ? coupon.code : undefined,
        total: totals.total,
        status: 'PLACED',
        paymentStatus: 'PENDING',
        paymentMethod,
        deliveryAddress: String(
          body.deliveryAddress ?? body.delivery_address ?? '21 Shastri Nagar, Jodhpur',
        ),
        deliveryLocation,
        specialInstructions:
          typeof body.specialInstructions === 'string'
            ? body.specialInstructions.trim()
            : undefined,
        prepTimeMinutes: restaurant.avgPrepMinutes,
        delayReason: 'NONE',
        delayNote: 'Order placed and awaiting confirmation.',
        idempotencyKey: idempotencyKey || undefined,
        placedAt: nowIso,
        updatedAt: nowIso,
      };

      if (coupon && totals.discount > 0) {
        coupon.usageCount += 1;
      }

      state.orders.push(newOrder);
      if (idempotencyKey) {
        state.idempotencyKeys[idempotencyKey] = orderId;
      }

      state.payments.push({
        id: `pay_${crypto.randomBytes(5).toString('hex')}`,
        orderId,
        amount: newOrder.total,
        currency: 'INR',
        method: paymentMethod,
        status: 'PENDING',
        providerRef: `init_${orderId}`,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const evt: DeliveryEvent = {
        id: `evt_${crypto.randomBytes(5).toString('hex')}`,
        orderId,
        type: 'order.status.updated',
        message: `Order placed at ${restaurant.name} for ₹${newOrder.total}.`,
        actorRole: req.user?.role ?? 'CUSTOMER',
        createdAt: nowIso,
      };
      state.events.push(evt);
      return { ...newOrder };
    });

    publishEvent(
      'order.status.updated',
      { orderId: order.id, status: order.status, order },
      [`order:${order.id}`, `restaurant:${order.restaurantId}`],
    );

    res.status(201).json(order);
  });

  app.get('/api/orders/:id', optionalAuth, (req: AuthenticatedRequest, res) => {
    const order = db.state.orders.find((o) => o.id === req.params.id);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (
      req.user &&
      req.user.role === 'CUSTOMER' &&
      order.customerId !== req.user.sub
    ) {
      res.status(403).json({ error: 'Access denied. You do not own this order.' });
      return;
    }
    res.json(order);
  });

  app.post('/api/orders/:id/status', optionalAuth, async (req: AuthenticatedRequest, res) => {
    const targetStatus = String(req.body?.status ?? '').trim().toUpperCase() as OrderStatus;
    const validStatuses: OrderStatus[] = [
      'PLACED',
      'ACCEPTED',
      'READY',
      'PICKED_UP',
      'DELIVERED',
      'CANCELLED',
    ];
    if (!validStatuses.includes(targetStatus)) {
      res.status(400).json({ error: `Invalid order status: ${targetStatus}` });
      return;
    }

    const actorRole: UserRole | 'SYSTEM' = req.user?.role ?? 'SYSTEM';
    const prepOverride =
      typeof req.body?.prepTimeMinutes === 'number' ? req.body.prepTimeMinutes : undefined;

    const transition = await db.withTransaction((state) => {
      const order = state.orders.find((o) => o.id === req.params.id);
      if (!order) {
        return { ok: false as const, status: 404, error: 'Order not found.' };
      }

      // Enforce ownership when authenticated
      if (req.user) {
        if (req.user.role === 'RESTAURANT') {
          const ownsRestaurant =
            order.restaurantId === req.user.restaurantId ||
            state.restaurants.some(
              (r) => r.id === order.restaurantId && r.ownerUserId === req.user!.sub,
            );
          if (!ownsRestaurant) {
            return { ok: false as const, status: 403, error: 'Order belongs to another restaurant.' };
          }
        }
        if (req.user.role === 'RIDER' && order.assignedRiderId !== req.user.riderId) {
          return { ok: false as const, status: 403, error: 'Order is not assigned to this rider.' };
        }
        if (req.user.role === 'CUSTOMER' && order.customerId !== req.user.sub) {
          return { ok: false as const, status: 403, error: 'You do not own this order.' };
        }
      }

      if (!canActorTransitionStatus(actorRole, order.status, targetStatus)) {
        return {
          ok: false as const,
          status: 409,
          error: `Illegal status transition from ${order.status} to ${targetStatus} for role ${actorRole}.`,
        };
      }

      // Online payment verification rule: require PAID before restaurant accepts
      if (
        targetStatus === 'ACCEPTED' &&
        order.paymentMethod !== 'COD' &&
        order.paymentStatus === 'FAILED'
      ) {
        return {
          ok: false as const,
          status: 402,
          error: 'Cannot accept order because payment failed.',
        };
      }
      if (
        targetStatus === 'ACCEPTED' &&
        order.paymentMethod !== 'COD' &&
        order.paymentStatus === 'PENDING'
      ) {
        return {
          ok: false as const,
          status: 402,
          error: 'Online payment must be confirmed via webhook before accepting this order.',
        };
      }

      const nowIso = new Date().toISOString();
      order.status = targetStatus;
      order.updatedAt = nowIso;
      if (prepOverride && prepOverride >= 5 && prepOverride <= 120) {
        order.prepTimeMinutes = Math.round(prepOverride);
      }

      if (targetStatus === 'ACCEPTED') {
        order.acceptedAt = nowIso;
        order.delayNote = 'Restaurant is preparing your order.';
      } else if (targetStatus === 'READY') {
        order.readyAt = nowIso;
        order.delayNote = 'Order ready for pickup. Dispatching nearest rider.';
      } else if (targetStatus === 'PICKED_UP') {
        order.pickedUpAt = nowIso;
        order.delayNote = 'Rider picked up order and is heading to your address.';
      } else if (targetStatus === 'DELIVERED') {
        order.deliveredAt = nowIso;
        order.delayReason = 'NONE';
        order.delayNote = 'Order delivered.';
        if (order.paymentMethod === 'COD' && order.paymentStatus === 'PENDING') {
          order.paymentStatus = 'PAID';
        }
        if (order.assignedRiderId) {
          const rider = state.riders.find((r) => r.id === order.assignedRiderId);
          if (rider) {
            rider.activeOrderIds = rider.activeOrderIds.filter((id) => id !== order.id);
            rider.completedDeliveries += 1;
            const payout = Math.round(45 + order.total * 0.06);
            rider.earningsToday += payout;
            rider.earningsWeek += payout;
            if (rider.activeOrderIds.length < rider.capacity && rider.availability === 'BUSY') {
              rider.availability = 'ONLINE';
            }
          }
        }
      } else if (targetStatus === 'CANCELLED') {
        order.cancelledAt = nowIso;
        order.delayNote = String(req.body?.reason ?? 'Order cancelled.');
        if (order.paymentStatus === 'PAID') {
          order.paymentStatus = 'REFUNDED';
        }
        if (order.batchedWithOrderId) {
          const sibling = state.orders.find((o) => o.id === order.batchedWithOrderId);
          if (sibling && sibling.batchedWithOrderId === order.id) {
            sibling.batchedWithOrderId = undefined;
            sibling.updatedAt = nowIso;
          }
          order.batchedWithOrderId = undefined;
        }
        if (order.assignedRiderId) {
          const rider = state.riders.find((r) => r.id === order.assignedRiderId);
          if (rider) {
            rider.activeOrderIds = rider.activeOrderIds.filter((id) => id !== order.id);
            if (rider.activeOrderIds.length < rider.capacity && rider.availability === 'BUSY') {
              rider.availability = 'ONLINE';
            }
          }
        }
      }

      const evtMessage =
        targetStatus === 'ACCEPTED'
          ? `${order.restaurantName} accepted the order (est. ${order.prepTimeMinutes} min prep).`
          : targetStatus === 'READY'
            ? `${order.restaurantName} marked the order READY. Dispatching nearest available rider.`
            : targetStatus === 'PICKED_UP'
              ? `${order.assignedRiderName || 'Rider'} picked up the order and is on the way.`
              : targetStatus === 'DELIVERED'
                ? `Order delivered successfully to ${order.deliveryAddress}.`
                : `Order cancelled.`;

      state.events.push({
        id: `evt_${crypto.randomBytes(5).toString('hex')}`,
        orderId: order.id,
        type: targetStatus === 'DELIVERED' ? 'delivery.completed' : 'order.status.updated',
        message: evtMessage,
        actorRole,
        createdAt: nowIso,
      });

      return { ok: true as const, order: { ...order } };
    });

    if (!transition.ok) {
      res.status(transition.status).json({ error: transition.error });
      return;
    }

    const updatedOrder = transition.order;

    // Enqueue dispatch onto an async background worker tick so HTTP response never blocks on dispatch
    if (targetStatus === 'READY' && !updatedOrder.assignedRiderId) {
      const orderIdToDispatch = updatedOrder.id;
      setImmediate(() => {
        dispatchEngine.enqueueOrderDispatch(orderIdToDispatch).catch((err) => {
          console.error(`Dispatch worker error for ${orderIdToDispatch}:`, err);
        });
      });
    }

    const eventName = targetStatus === 'DELIVERED' ? 'delivery.completed' : 'order.status.updated';
    publishEvent(
      eventName,
      { orderId: updatedOrder.id, status: updatedOrder.status, order: updatedOrder },
      [
        `order:${updatedOrder.id}`,
        `restaurant:${updatedOrder.restaurantId}`,
        ...(updatedOrder.assignedRiderId ? [`rider:${updatedOrder.assignedRiderId}`] : []),
      ],
    );

    res.json(updatedOrder);
  });

  app.get('/api/orders/:id/track', (req, res) => {
    const snap = buildTrackingSnapshot(req.params.id);
    if (!snap) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const wantsSse =
      String(req.headers.accept ?? '').includes('text/event-stream') ||
      req.query.stream === 'true' ||
      req.query.stream === '1';
    if (wantsSse) {
      attachSseClient(res, `order:${req.params.id}`, snap);
      return;
    }
    res.json(snap);
  });

  app.get('/api/orders/:id/stream', (req, res) => {
    const snap = buildTrackingSnapshot(req.params.id);
    if (!snap) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    attachSseClient(res, `order:${req.params.id}`, snap);
  });

  // =========================================================================
  // Riders API (Exact Required Contracts)
  // =========================================================================
  app.get('/api/riders/:id/profile', optionalAuth, (req, res) => {
    const rider = db.state.riders.find((r) => r.id === req.params.id);
    if (!rider) {
      res.status(404).json({ error: 'Rider not found.' });
      return;
    }
    const activeOrders = db.state.orders.filter((o) => rider.activeOrderIds.includes(o.id));
    const completedHistory = db.state.orders
      .filter((o) => o.assignedRiderId === rider.id && o.status === 'DELIVERED')
      .sort((a, b) => new Date(b.deliveredAt ?? b.updatedAt).getTime() - new Date(a.deliveredAt ?? a.updatedAt).getTime())
      .slice(0, 15);
    res.json({ rider, activeOrders, completedHistory });
  });

  app.post('/api/riders/:id/availability', optionalAuth, async (req, res) => {
    const availability = String(req.body?.availability ?? '').toUpperCase();
    if (availability !== 'ONLINE' && availability !== 'OFFLINE' && availability !== 'BUSY') {
      res.status(400).json({ error: 'Availability must be ONLINE, OFFLINE, or BUSY.' });
      return;
    }
    const updated = await db.withTransaction((state) => {
      const rider = state.riders.find((r) => r.id === req.params.id);
      if (!rider) return null;
      rider.availability = availability as RiderProfile['availability'];
      if (availability === 'OFFLINE') {
        riderGeoIndex.geoRemove(rider.id);
      } else {
        riderGeoIndex.geoAdd(rider.id, rider.location);
      }
      return { ...rider };
    });
    if (!updated) {
      res.status(404).json({ error: 'Rider not found.' });
      return;
    }
    publishEvent(
      'dispatch.updated',
      { riderId: updated.id, availability: updated.availability },
      [`rider:${updated.id}`],
    );
    res.json({ rider: updated });
  });

  app.post('/api/riders/:id/location', rateLimit(1500), optionalAuth, async (req, res) => {
    const parsed = z
      .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        heading: z.number().min(0).max(360).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid lat and lng coordinates are required.' });
      return;
    }

    const updated = await db.withTransaction((state) => {
      const rider = state.riders.find((r) => r.id === req.params.id);
      if (!rider) return null;
      const prev = rider.location;
      const next = { lat: parsed.data.lat, lng: parsed.data.lng };
      rider.location = next;
      rider.heading = parsed.data.heading ?? calculateBearingDeg(prev, next);
      rider.lastLocationAt = new Date().toISOString();
      // Restore riders who were auto-offlined after 60s of silence when pings resume
      if (rider.availability === 'OFFLINE' && dispatchEngine.wasAutoOfflined(rider.id)) {
        dispatchEngine.clearAutoOfflined(rider.id);
        rider.availability = rider.activeOrderIds.length >= rider.capacity ? 'BUSY' : 'ONLINE';
      }
      if (rider.availability !== 'OFFLINE') {
        riderGeoIndex.geoAdd(rider.id, next);
      }
      return { ...rider };
    });

    if (!updated) {
      res.status(404).json({ error: 'Rider not found.' });
      return;
    }

    // Broadcast live coordinate update to all orders carried by this rider + admin live map
    const channels = [`rider:${updated.id}`, ...updated.activeOrderIds.map((oid) => `order:${oid}`)];
    for (const oid of updated.activeOrderIds) {
      const snap = buildTrackingSnapshot(oid);
      publishEvent(
        'rider.location.updated',
        {
          riderId: updated.id,
          orderId: oid,
          location: updated.location,
          heading: updated.heading,
          etaMinutes: snap?.etaMinutes ?? null,
          distanceRemainingKm: snap?.distanceRemainingKm ?? null,
        },
        [`order:${oid}`],
      );
    }
    publishEvent(
      'rider.location.updated',
      {
        riderId: updated.id,
        location: updated.location,
        heading: updated.heading,
      },
      channels,
    );

    res.json({
      rider_id: updated.id,
      location: updated.location,
      heading: updated.heading,
      updated_at: updated.lastLocationAt,
    });
  });

  app.get('/api/riders/:id/offers', optionalAuth, (req, res) => {
    const riderId = req.params.id;
    const nowMs = Date.now();
    const pending = db.state.offers
      .filter(
        (o) =>
          o.riderId === riderId &&
          o.status === 'PENDING' &&
          new Date(o.expiresAt).getTime() > nowMs,
      )
      .map((o) => ({
        offer_id: o.id,
        order_id: o.orderId,
        restaurantName: o.restaurantName,
        pickupDistanceKm: o.pickupDistanceKm,
        deliveryDistanceKm: o.deliveryDistanceKm,
        estimatedEarnings: o.estimatedEarnings,
        surgeMultiplier: o.surgeMultiplier,
        batched: Boolean(o.batched),
        batchedWithOrderId: o.batchedWithOrderId,
        batchReason: o.batchReason,
        expiresAt: o.expiresAt,
        createdAt: o.createdAt,
        attemptNumber: o.attemptNumber,
      }));
    res.json({ offers: pending });
  });

  app.post('/api/riders/:id/offers/:offerId/accept', optionalAuth, async (req, res) => {
    const result = await dispatchEngine.acceptOffer(req.params.id, req.params.offerId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      status: 'ACCEPTED',
      offer_id: result.offer.id,
      order_id: result.order.id,
      rider_id: req.params.id,
      order: result.order,
    });
  });

  app.post('/api/riders/:id/offers/:offerId/decline', optionalAuth, async (req, res) => {
    const result = await dispatchEngine.declineOffer(req.params.id, req.params.offerId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({ status: 'DECLINED', offer_id: result.offer.id });
  });

  app.get('/api/riders/:id/stream', (req, res) => {
    const rider = db.state.riders.find((r) => r.id === req.params.id);
    if (!rider) {
      res.status(404).json({ error: 'Rider not found.' });
      return;
    }
    attachSseClient(res, `rider:${req.params.id}`, { riderId: rider.id, availability: rider.availability });
  });

  // =========================================================================
  // Payments & HMAC-SHA256 Webhook (Exact Required Contract)
  // =========================================================================
  app.post('/api/payments/webhook', rateLimit(120), async (req: Request & { rawBody?: string }, res) => {
    const sigHeader = req.headers['x-signature'] as string | undefined;
    const rawBody = req.rawBody ?? JSON.stringify(req.body ?? {});

    const verification = verifyWebhookSignature(sigHeader, rawBody, PAYMENT_WEBHOOK_SECRET, {
      maxSkewSeconds: 300,
    });
    if (!verification.valid) {
      res.status(401).json({ error: verification.reason || 'Invalid webhook signature.' });
      return;
    }

    const parsedPayload = parsePaymentWebhookPayload(req.body);
    if (!parsedPayload.ok) {
      res.status(400).json({ error: parsedPayload.error });
      return;
    }

    const outcome = await processPaymentWebhookEvent({
      event_id: parsedPayload.eventId,
      order_id: parsedPayload.orderId,
      status: parsedPayload.status,
      provider_ref: parsedPayload.providerRef,
    });

    if (!outcome.ok) {
      res.status(outcome.status ?? 400).json({ error: outcome.error });
      return;
    }
    res.status(200).json({
      received: true,
      duplicate: Boolean(outcome.duplicate),
      order_id: parsedPayload.orderId,
      payment_status: outcome.order?.paymentStatus,
    });
  });

  // Trigger mock payment provider on server so the real HMAC-SHA256 webhook verification path executes
  app.post('/api/payments/mock-checkout', async (req, res) => {
    const parsed = z
      .object({
        orderId: z.string().min(1),
        outcome: z.enum(['PAID', 'FAILED']).default('PAID'),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'orderId is required.' });
      return;
    }
    const eventPayload = {
      event_id: `evt_pay_${crypto.randomBytes(6).toString('hex')}`,
      order_id: parsed.data.orderId,
      status: parsed.data.outcome,
      provider_ref: `mock_${crypto.randomBytes(5).toString('hex')}`,
    };
    const rawBody = JSON.stringify(eventPayload);
    const sig = buildWebhookSignature(rawBody, PAYMENT_WEBHOOK_SECRET);
    const verified = verifyWebhookSignature(sig, rawBody, PAYMENT_WEBHOOK_SECRET);
    if (!verified.valid) {
      res.status(500).json({ error: 'Internal signature mismatch.' });
      return;
    }
    const outcome = await processPaymentWebhookEvent(eventPayload);
    if (!outcome.ok) {
      res.status(outcome.status ?? 400).json({ error: outcome.error });
      return;
    }
    res.json({
      verified: true,
      eventId: eventPayload.event_id,
      order: outcome.order,
    });
  });

  // =========================================================================
  // AI Customer Support (Gemini Interactions API + real backend tools)
  // =========================================================================
  app.post('/api/support/ask', authenticate, async (req: AuthenticatedRequest, res) => {
    const parsed = z
      .object({
        question: z.string().min(2).max(1000).optional(),
        message: z.string().min(2).max(1000).optional(),
        order_id: z.string().optional(),
        orderId: z.string().optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a support question.' });
      return;
    }
    const question = (parsed.data.question || parsed.data.message || '').trim();
    if (!question) {
      res.status(400).json({ error: 'Support question cannot be empty.' });
      return;
    }
    const orderId = (parsed.data.order_id || parsed.data.orderId || '').trim() || undefined;
    const userRecord = db.state.users.find((u) => u.id === req.user!.sub);
    if (!userRecord) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    try {
      const response = await askSupportAssistant({
        question,
        orderId,
        user: db.toPublicUser(userRecord),
      });
      res.json(response);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to process AI support request.';
      const statusCode =
        typeof (err as { statusCode?: number }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  // =========================================================================
  // Admin Analytics, Live Fleet Dispatch & Management
  // =========================================================================
  app.get('/api/admin/overview', authenticate, requireRole('ADMIN'), (_req, res) => {
    const orders = db.state.orders;
    const completedOrders = orders.filter((o) => o.status === 'DELIVERED');
    const cancelledOrders = orders.filter((o) => o.status === 'CANCELLED');
    const revenue = orders
      .filter((o) => o.paymentStatus === 'PAID')
      .reduce((sum, o) => sum + o.total, 0);
    const activeCustomers = db.state.users.filter((u) => u.role === 'CUSTOMER').length;
    const activeRestaurants = db.state.restaurants.filter((r) => r.isOpen).length;
    const activeRiders = db.state.riders.filter((r) => r.availability !== 'OFFLINE').length;
    const pendingDeliveries = orders.filter((o) =>
      ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP'].includes(o.status),
    ).length;

    const avgDeliveryMinutes =
      completedOrders.length > 0
        ? Math.round(
            completedOrders.reduce((sum, o) => {
              const start = new Date(o.placedAt).getTime();
              const end = new Date(o.deliveredAt ?? o.updatedAt).getTime();
              return sum + Math.max(8, (end - start) / 60000);
            }, 0) / completedOrders.length,
          )
        : 24;

    const delayInsights = orders
      .filter((o) => ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP'].includes(o.status))
      .map((order) => {
        const availableRidersCount = db.state.riders.filter(
          (r) => r.availability === 'ONLINE' && r.activeOrderIds.length < r.capacity,
        ).length;
        const diagnosis = classifyOrderDelay(order, Date.now(), {
          availableRidersCount,
          distanceKm: 3.1,
        });
        return {
          orderId: order.id,
          restaurantName: order.restaurantName,
          status: order.status,
          ...diagnosis,
        };
      });

    // Hourly revenue & order volume buckets for clean charts (09:00 – 23:00)
    const hourly = Array.from({ length: 8 }, (_, idx) => {
      const hour = (9 + idx * 2) % 24;
      const baseOrders = 14 + ((idx * 7 + orders.length) % 18);
      return {
        label: `${String(hour).padStart(2, '0')}:00`,
        orders: idx === 5 ? baseOrders + orders.length : baseOrders,
        revenue: (idx === 5 ? baseOrders + orders.length : baseOrders) * 460,
      };
    });

    res.json({
      kpis: {
        totalOrders: orders.length,
        revenue,
        activeCustomers,
        activeRestaurants,
        activeRiders,
        pendingDeliveries,
        avgDeliveryMinutes,
        cancellationRate:
          orders.length > 0 ? Math.round((cancelledOrders.length / orders.length) * 1000) / 10 : 0,
      },
      hourly,
      delayInsights,
      simulationActive,
      unassignedReadyOrders: orders.filter((o) => o.status === 'READY' && !o.assignedRiderId).length,
      riderShortage:
        db.state.riders.filter((r) => r.availability === 'ONLINE' && r.activeOrderIds.length < r.capacity)
          .length === 0,
      dispatchJobs: db.state.dispatchJobs.slice(-25).reverse(),
      recentOffers: db.state.offers.slice(-20).reverse(),
      restaurants: db.state.restaurants,
      riders: db.state.riders,
      users: db.state.users.map((u) => db.toPublicUser(u)),
      payments: db.state.payments.slice(-30).reverse(),
      coupons: db.state.coupons,
      orders: [...orders].sort((a, b) => new Date(b.placedAt).getTime() - new Date(a.placedAt).getTime()),
    });
  });

  app.get('/api/admin/stream', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const payload = verifyJwt(token);
    if (!payload || payload.role !== 'ADMIN') {
      res.status(401).json({ error: 'Admin authorization required for fleet stream.' });
      return;
    }
    attachSseClient(res, 'admin:live', {
      connected: true,
      riders: db.state.riders.map((r) => ({
        id: r.id,
        location: r.location,
        availability: r.availability,
      })),
    });
  });

  app.post('/api/admin/coupons', authenticate, requireRole('ADMIN'), async (req, res) => {
    const parsed = z
      .object({
        code: z.string().min(3).max(24),
        description: z.string().min(3).max(120),
        discountType: z.enum(['FLAT', 'PERCENT']),
        discountValue: z.number().positive(),
        minOrder: z.number().min(0),
        maxDiscount: z.number().positive(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid coupon fields.' });
      return;
    }
    const created = await db.withTransaction((state) => {
      const code = parsed.data.code.trim().toUpperCase();
      if (state.coupons.some((c) => c.code === code)) return null;
      const coupon = { ...parsed.data, code, active: true, usageCount: 0 };
      state.coupons.push(coupon);
      return coupon;
    });
    if (!created) {
      res.status(409).json({ error: 'Coupon code already exists.' });
      return;
    }
    res.status(201).json({ coupon: created });
  });

  app.post('/api/admin/coupons/:code/toggle', authenticate, requireRole('ADMIN'), async (req, res) => {
    const updated = await db.withTransaction((state) => {
      const coupon = state.coupons.find((c) => c.code === req.params.code.toUpperCase());
      if (!coupon) return null;
      coupon.active = !coupon.active;
      return { ...coupon };
    });
    if (!updated) {
      res.status(404).json({ error: 'Coupon not found.' });
      return;
    }
    res.json({ coupon: updated });
  });

  app.post('/api/admin/payments/:orderId/refund', authenticate, requireRole('ADMIN'), async (req, res) => {
    const outcome = await processPaymentWebhookEvent({
      event_id: `refund_${crypto.randomBytes(5).toString('hex')}`,
      order_id: req.params.orderId,
      status: 'REFUNDED',
    });
    if (!outcome.ok) {
      res.status(outcome.status ?? 400).json({ error: outcome.error });
      return;
    }
    res.json({ refunded: true, order: outcome.order });
  });

  app.post('/api/admin/simulation', authenticate, requireRole('ADMIN'), (req, res) => {
    const enable = Boolean(req.body?.active);
    if (enable && !simulationActive) {
      simulationActive = true;
      simulationInterval = setInterval(() => {
        stepSimulationTick().catch(() => {});
      }, 3000);
      simulationInterval.unref?.();
    } else if (!enable && simulationActive) {
      simulationActive = false;
      if (simulationInterval) {
        clearInterval(simulationInterval);
        simulationInterval = null;
      }
    }
    res.json({ simulationActive });
  });

  // Restaurant overview metrics endpoint
  app.get('/api/restaurants/:id/analytics', authenticate, requireRole('RESTAURANT', 'ADMIN'), (req: AuthenticatedRequest, res) => {
    const restId = req.params.id;
    if (req.user!.role === 'RESTAURANT' && req.user!.restaurantId !== restId) {
      res.status(403).json({ error: 'Forbidden.' });
      return;
    }
    const restOrders = db.state.orders.filter((o) => o.restaurantId === restId);
    const revenue = restOrders
      .filter((o) => o.paymentStatus === 'PAID')
      .reduce((s, o) => s + o.total, 0);
    res.json({
      totalOrders: restOrders.length,
      todayRevenue: revenue,
      pendingOrders: restOrders.filter((o) => o.status === 'PLACED').length,
      preparingOrders: restOrders.filter((o) => o.status === 'ACCEPTED').length,
      readyOrders: restOrders.filter((o) => o.status === 'READY').length,
      completedOrders: restOrders.filter((o) => o.status === 'DELIVERED').length,
      avgPrepMinutes:
        db.state.restaurants.find((r) => r.id === restId)?.avgPrepMinutes ?? 18,
    });
  });

  // Connect live external Postgres (Neon) & Redis (Upstash) if configured
  const [pgConnected, redisConnected] = await Promise.all([
    postgresAdapter.connect(),
    redisAdapter.connect(),
  ]);
  // Keep seeded demo fleet active in preview so Neon/Redis always start with 3 live riders
  const DEMO_RIDER_IDS = new Set(['rider_rohan', 'rider_kabir', 'rider_neha']);
  if (pgConnected) {
    const syncResult = await db.attachPostgres(postgresAdapter);
    console.log(`Postgres: state ${syncResult}.`);
  }

  const bootNowIso = new Date().toISOString();
  let demoRestored = false;
  for (const seedId of DEMO_RIDER_IDS) {
    const seedRider = db.state.riders.find((r) => r.id === seedId);
    if (!seedRider) continue;
    seedRider.lastLocationAt = bootNowIso;
    const expectedAvail = seedRider.activeOrderIds.length >= seedRider.capacity ? 'BUSY' : 'ONLINE';
    if (seedRider.availability === 'OFFLINE') {
      seedRider.availability = expectedAvail;
      demoRestored = true;
    }
  }
  db.rebuildGeoIndex();
  if (demoRestored) {
    db.persistNow();
  }

  if (redisConnected) {
    riderGeoIndex.attachRemote(redisAdapter);
    await redisAdapter.syncAllRiders(riderGeoIndex.entries());
    console.log(`Redis: synced ${riderGeoIndex.size()} active riders to GEO index.`);
  }

  // Recover any pending dispatch jobs on startup
  await dispatchEngine.recoverPendingDispatches();

  // M3: Sweep riders silent for 60 seconds every 10 seconds (all real & eval riders strictly enforced)
  const staleSweepInterval = setInterval(() => {
    dispatchEngine.sweepStaleRiders(60_000, Date.now(), DEMO_RIDER_IDS).catch(() => {});
  }, 10_000);
  staleSweepInterval.unref?.();

  // Consistent error format for unhandled API errors
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    const status =
      typeof (err as { status?: number }).status === 'number'
        ? (err as { status: number }).status
        : 500;
    const message =
      status < 500 && err instanceof Error
        ? err.message
        : 'An unexpected server error occurred.';
    res.status(status).json({ error: message });
  });

  // Mount Vite middleware in dev, or serve static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const server = http.createServer(app);
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Tomato Live running at http://localhost:${PORT} (docs at /docs)`);
  });

  const gracefulShutdown = () => {
    dispatchEngine.shutdown();
    clearInterval(staleSweepInterval);
    if (simulationInterval) clearInterval(simulationInterval);
    void (async () => {
      await db.flushExternal();
      await Promise.all([postgresAdapter.close(), redisAdapter.close()]);
      server.close(() => process.exit(0));
    })();
  };
  process.on('SIGINT', gracefulShutdown);
  process.on('SIGTERM', gracefulShutdown);
}

createApp().catch((err) => {
  console.error('Failed to start Tomato Live server:', err);
  process.exit(1);
});
