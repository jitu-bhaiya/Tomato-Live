import crypto from 'node:crypto';
import {
  MAX_BATCH_ORDERS,
  calculateSurgeMultiplier,
  evaluateRouteBatchMatch,
  haversineDistanceKm,
  isRiderEligibleForDispatch,
  isRiderLocationStale,
  scoreRiderSuitability,
} from '../shared/rules';
import type { DeliveryOffer, DispatchJob, LatLng, Order, RiderProfile } from '../shared/types';
import { TomatoStore } from './db';
import { publishEvent } from './events';
import { GeoIndex } from './geo';

const OFFER_TTL_MS = 30_000;
const RETRY_DELAY_MS = 6_000;
const SEARCH_RADIUS_KM = 15;
const STALE_RIDER_MS = 60_000;

export interface DispatchOptions {
  offerTtlMs?: number;
  retryDelayMs?: number;
  searchRadiusKm?: number;
}

/**
 * BullMQ-compatible asynchronous intelligent dispatch engine with:
 * - Job deduplication per orderId
 * - Spatial proximity search via GeoIndex (Redis GEO semantics)
 * - Capacity & availability filtering + suitability ranking
 * - 30-second offer expiry timers with automatic rollover
 * - Mutex-locked transactional offer acceptance preventing double assignments
 */
export class DispatchEngine {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly retryTimers = new Map<string, NodeJS.Timeout>();
  private readonly autoOfflinedRiders = new Set<string>();
  private readonly offerTtlMs: number;
  private readonly retryDelayMs: number;
  private readonly searchRadiusKm: number;

  constructor(
    private readonly store: TomatoStore,
    private readonly geo: GeoIndex,
    options?: DispatchOptions,
  ) {
    this.offerTtlMs = options?.offerTtlMs ?? OFFER_TTL_MS;
    this.retryDelayMs = options?.retryDelayMs ?? RETRY_DELAY_MS;
    this.searchRadiusKm = options?.searchRadiusKm ?? SEARCH_RADIUS_KM;
  }

  wasAutoOfflined(riderId: string): boolean {
    return this.autoOfflinedRiders.has(riderId);
  }

  clearAutoOfflined(riderId: string): void {
    this.autoOfflinedRiders.delete(riderId);
  }

  /**
   * M3: Riders silent for >= 60 seconds go OFFLINE, are removed from GeoIndex,
   * and any unaccepted pending offers assigned to them roll over immediately.
   */
  async sweepStaleRiders(
    staleThresholdMs: number = STALE_RIDER_MS,
    nowMs: number = Date.now(),
    protectedRiderIds?: Set<string>,
  ): Promise<{ offlinedRiderIds: string[]; expiredOfferIds: string[] }> {
    const offlinedRiderIds: string[] = [];
    const expiredOffers: DeliveryOffer[] = [];

    await this.store.withTransaction((state) => {
      for (const rider of state.riders) {
        if (rider.availability === 'OFFLINE') continue;
        if (protectedRiderIds?.has(rider.id)) continue;
        if (!isRiderLocationStale(rider.lastLocationAt, nowMs, staleThresholdMs)) continue;

        rider.availability = 'OFFLINE';
        this.autoOfflinedRiders.add(rider.id);
        this.geo.geoRemove(rider.id);
        offlinedRiderIds.push(rider.id);

        for (const offer of state.offers) {
          if (offer.riderId === rider.id && offer.status === 'PENDING') {
            offer.status = 'EXPIRED';
            offer.respondedAt = new Date(nowMs).toISOString();
            expiredOffers.push({ ...offer });

            const job = state.dispatchJobs.find((j) => j.orderId === offer.orderId);
            if (job && job.status === 'OFFERING' && job.currentOfferId === offer.id) {
              if (!job.excludedRiderIds.includes(rider.id)) {
                job.excludedRiderIds.push(rider.id);
              }
              job.currentOfferId = undefined;
              job.status = 'QUEUED';
              job.updatedAt = new Date(nowMs).toISOString();
            }

            state.events.push({
              id: `evt_${crypto.randomBytes(5).toString('hex')}`,
              orderId: offer.orderId,
              type: 'delivery.offer.expired',
              message: `${rider.name} went offline (no GPS ping for 60s). Reassigning order.`,
              actorRole: 'SYSTEM',
              metadata: { offerId: offer.id, riderId: rider.id, reason: 'RIDER_OFFLINE' },
              createdAt: new Date(nowMs).toISOString(),
            });
          }
        }
      }
    });

    for (const riderId of offlinedRiderIds) {
      publishEvent('rider.offline', { riderId, reason: 'INACTIVITY_60S' }, [`rider:${riderId}`]);
    }
    for (const offer of expiredOffers) {
      this.clearOfferTimer(offer.id);
      publishEvent(
        'delivery.offer.expired',
        { orderId: offer.orderId, offerId: offer.id, riderId: offer.riderId, reason: 'RIDER_OFFLINE' },
        [`order:${offer.orderId}`, `rider:${offer.riderId}`],
      );
      await this.dispatchNextCandidate(offer.orderId, false);
    }

    return {
      offlinedRiderIds,
      expiredOfferIds: expiredOffers.map((o) => o.id),
    };
  }

  private clearOrderTimers(orderId: string): void {
    const rt = this.retryTimers.get(orderId);
    if (rt) {
      clearTimeout(rt);
      this.retryTimers.delete(orderId);
    }
  }

  private clearOfferTimer(offerId: string): void {
    const t = this.timers.get(offerId);
    if (t) {
      clearTimeout(t);
      this.timers.delete(offerId);
    }
  }

  shutdown(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    for (const t of this.retryTimers.values()) clearTimeout(t);
    this.timers.clear();
    this.retryTimers.clear();
  }

  /**
   * Idempotent enqueue matching BullMQ jobId=dispatch:<orderId>.
   */
  async enqueueOrderDispatch(orderId: string): Promise<DispatchJob | null> {
    return this.dispatchNextCandidate(orderId, true);
  }

  async recoverPendingDispatches(): Promise<void> {
    const pendingOrderIds = this.store.state.orders
      .filter((o) => o.status === 'READY' && !o.assignedRiderId)
      .map((o) => o.id);

    for (const orderId of pendingOrderIds) {
      const existingPending = this.store.state.offers.find(
        (off) => off.orderId === orderId && off.status === 'PENDING',
      );
      if (existingPending) {
        const remaining = new Date(existingPending.expiresAt).getTime() - Date.now();
        if (remaining <= 0) {
          await this.expireOffer(existingPending.id);
        } else {
          this.scheduleOfferExpiry(existingPending.id, remaining);
        }
      } else {
        await this.enqueueOrderDispatch(orderId);
      }
    }
  }

  private scheduleOfferExpiry(offerId: string, delayMs: number): void {
    this.clearOfferTimer(offerId);
    const timer = setTimeout(() => {
      this.expireOffer(offerId).catch(() => {});
    }, Math.max(50, delayMs));
    timer.unref?.();
    this.timers.set(offerId, timer);
  }

  private scheduleRetry(orderId: string): void {
    this.clearOrderTimers(orderId);
    const timer = setTimeout(() => {
      this.retryTimers.delete(orderId);
      this.dispatchNextCandidate(orderId, false).catch(() => {});
    }, this.retryDelayMs);
    timer.unref?.();
    this.retryTimers.set(orderId, timer);
  }

  async dispatchNextCandidate(orderId: string, isNewJob: boolean): Promise<DispatchJob | null> {
    let createdOffer: DeliveryOffer | null = null;
    let shouldRetry = false;
    let jobSnapshot: DispatchJob | null = null;

    await this.store.withTransaction((state) => {
      const order = state.orders.find((o) => o.id === orderId);
      if (!order || order.status !== 'READY' || order.assignedRiderId || state.orderAssignments[orderId]) {
        return;
      }

      // Deduplicate: do not create a second active PENDING offer if one is still live
      const activeOffer = state.offers.find(
        (off) =>
          off.orderId === orderId &&
          off.status === 'PENDING' &&
          new Date(off.expiresAt).getTime() > Date.now(),
      );
      if (activeOffer) {
        jobSnapshot = state.dispatchJobs.find((j) => j.orderId === orderId) ?? null;
        return;
      }

      let job = state.dispatchJobs.find((j) => j.orderId === orderId);
      if (!job) {
        job = {
          orderId,
          status: 'QUEUED',
          attempts: 0,
          excludedRiderIds: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        state.dispatchJobs.push(job);
      } else if (isNewJob && job.status === 'OFFERING') {
        jobSnapshot = job;
        return;
      }

      const restaurant = state.restaurants.find((r) => r.id === order.restaurantId);
      if (!restaurant) {
        job.status = 'FAILED';
        job.lastError = 'Restaurant not found';
        job.updatedAt = new Date().toISOString();
        jobSnapshot = job;
        return;
      }

      const excluded = new Set(job.excludedRiderIds);
      const geoMatches = this.geo.geoRadius(restaurant.location, this.searchRadiusKm, 100);
      const restaurantLocations = new Map<string, LatLng>(
        state.restaurants.map((r) => [r.id, r.location]),
      );
      const activeOrders = state.orders.filter(
        (o) => o.status === 'READY' || o.status === 'PICKED_UP',
      );
      const unassignedReadyCount = activeOrders.filter(
        (o) => o.status === 'READY' && !o.assignedRiderId,
      ).length;
      const availableRidersCount = state.riders.filter(
        (r) => r.availability !== 'OFFLINE' && r.activeOrderIds.length < r.capacity,
      ).length;
      const surge = calculateSurgeMultiplier(unassignedReadyCount, availableRidersCount);

      // Track non-expired PENDING offers per rider so concurrent dispatch respects capacity
      const nowCheckMs = Date.now();
      const inFlightByRider = new Map<string, number>();
      for (const existingOffer of state.offers) {
        if (
          existingOffer.status === 'PENDING' &&
          new Date(existingOffer.expiresAt).getTime() > nowCheckMs
        ) {
          inFlightByRider.set(
            existingOffer.riderId,
            (inFlightByRider.get(existingOffer.riderId) ?? 0) + 1,
          );
        }
      }

      const hasOfferRoom = (rider: RiderProfile) =>
        rider.activeOrderIds.length + (inFlightByRider.get(rider.id) ?? 0) < rider.capacity;

      // Rank eligible riders from GeoIndex first, fall back to direct scan if index missed a rider
      const candidatePairs: Array<{
        rider: RiderProfile;
        distanceKm: number;
        score: number;
        batchOrderId?: string;
        batchReason?: string;
      }> = [];
      const seen = new Set<string>();

      const evaluateCandidate = (rider: RiderProfile, distanceKm: number) => {
        const inFlight = inFlightByRider.get(rider.id) ?? 0;
        const canBatchWithInFlight =
          rider.activeOrderIds.length + inFlight < Math.min(rider.capacity, MAX_BATCH_ORDERS);
        const batch = canBatchWithInFlight
          ? evaluateRouteBatchMatch(
              rider,
              activeOrders,
              restaurant.id,
              restaurant.location,
              order.deliveryLocation,
              restaurantLocations,
            )
          : { eligible: false, scoreBonus: 0, pairedOrderId: undefined, reason: undefined };
        return {
          rider,
          distanceKm,
          score: scoreRiderSuitability(rider, distanceKm, {
            batchBonus: batch.scoreBonus,
            surgeMultiplier: surge.multiplier,
          }),
          batchOrderId: batch.eligible ? batch.pairedOrderId : undefined,
          batchReason: batch.reason,
        };
      };

      for (const match of geoMatches) {
        const rider = state.riders.find((r) => r.id === match.member);
        if (!rider) continue;
        seen.add(rider.id);
        if (!isRiderEligibleForDispatch(rider, excluded)) continue;
        if (!hasOfferRoom(rider)) continue;
        candidatePairs.push(evaluateCandidate(rider, match.distanceKm));
      }

      // If no rider found in radius (or all free capacity currently has pending offers), check all eligible riders
      if (candidatePairs.length === 0) {
        for (const rider of state.riders) {
          if (seen.has(rider.id)) continue;
          if (!isRiderEligibleForDispatch(rider, excluded)) continue;
          if (!hasOfferRoom(rider)) continue;
          const dist = haversineDistanceKm(rider.location, restaurant.location);
          candidatePairs.push(evaluateCandidate(rider, dist));
        }
      }

      // If all eligible riders were already tried & expired in this round, cycle to a fresh round instead of deadlocking
      if (candidatePairs.length === 0 && job.excludedRiderIds.length > 0) {
        const freshCandidates: typeof candidatePairs = [];
        const emptyExcluded = new Set<string>();
        for (const rider of state.riders) {
          if (!isRiderEligibleForDispatch(rider, emptyExcluded)) continue;
          if (!hasOfferRoom(rider)) continue;
          const dist = haversineDistanceKm(rider.location, restaurant.location);
          freshCandidates.push(evaluateCandidate(rider, dist));
        }
        if (freshCandidates.length > 0) {
          job.excludedRiderIds = [];
          candidatePairs.push(...freshCandidates);
        }
      }

      candidatePairs.sort((a, b) => a.score - b.score);

      if (candidatePairs.length === 0) {
        job.status = 'RETRYING';
        job.lastError = 'No eligible available riders within range or below capacity.';
        job.nextRetryAt = new Date(Date.now() + this.retryDelayMs).toISOString();
        job.updatedAt = new Date().toISOString();
        order.delayReason = 'RIDER_AVAILABILITY';
        order.delayNote = 'All nearby riders are currently busy. Searching again automatically.';
        order.updatedAt = new Date().toISOString();
        shouldRetry = true;
        jobSnapshot = { ...job };
        return;
      }

      const best = candidatePairs[0];
      const deliveryDistanceKm = haversineDistanceKm(restaurant.location, order.deliveryLocation);
      const baseEarnings = 35 + deliveryDistanceKm * 12 + best.distanceKm * 5;
      const estimatedEarnings = Math.round(baseEarnings * surge.multiplier);
      const nowMs = Date.now();

      const offer: DeliveryOffer = {
        id: `off_${crypto.randomBytes(6).toString('hex')}`,
        orderId: order.id,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        riderId: best.rider.id,
        riderName: best.rider.name,
        status: 'PENDING',
        pickupDistanceKm: Math.round(best.distanceKm * 100) / 100,
        deliveryDistanceKm: Math.round(deliveryDistanceKm * 100) / 100,
        estimatedEarnings,
        surgeMultiplier: surge.multiplier,
        batched: Boolean(best.batchOrderId),
        batchedWithOrderId: best.batchOrderId,
        batchReason: best.batchReason,
        attemptNumber: job.attempts + 1,
        createdAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(nowMs + this.offerTtlMs).toISOString(),
      };

      best.rider.totalOffers += 1;
      state.offers.push(offer);

      job.attempts += 1;
      job.status = 'OFFERING';
      job.currentOfferId = offer.id;
      job.lastError = undefined;
      job.nextRetryAt = undefined;
      job.updatedAt = new Date(nowMs).toISOString();

      const batchNote = best.batchOrderId
        ? ` · batched route with ${best.batchOrderId}`
        : '';
      const surgeNote = surge.multiplier > 1 ? ` · ${surge.multiplier}x surge` : '';

      state.events.push({
        id: `evt_${crypto.randomBytes(5).toString('hex')}`,
        orderId: order.id,
        type: 'delivery.offer.created',
        message: `Delivery offer sent to ${best.rider.name} (${offer.pickupDistanceKm} km away${batchNote}${surgeNote}).`,
        actorRole: 'SYSTEM',
        metadata: {
          offerId: offer.id,
          riderId: best.rider.id,
          surgeMultiplier: surge.multiplier,
          batched: Boolean(best.batchOrderId),
          batchedWithOrderId: best.batchOrderId,
          batchReason: best.batchReason,
        },
        createdAt: new Date(nowMs).toISOString(),
      });

      createdOffer = offer;
      jobSnapshot = { ...job };
    });

    if (createdOffer) {
      const offer = createdOffer as DeliveryOffer;
      this.scheduleOfferExpiry(offer.id, this.offerTtlMs);
      publishEvent(
        'delivery.offer.created',
        {
          offer,
          orderId: offer.orderId,
          riderId: offer.riderId,
        },
        [`rider:${offer.riderId}`, `order:${offer.orderId}`],
      );
    } else if (shouldRetry) {
      this.scheduleRetry(orderId);
      publishEvent(
        'dispatch.updated',
        { orderId, status: 'RETRYING' },
        [`order:${orderId}`],
      );
    }

    return jobSnapshot;
  }

  async expireOffer(offerId: string): Promise<void> {
    this.clearOfferTimer(offerId);
    let expiredOffer: DeliveryOffer | null = null;

    await this.store.withTransaction((state) => {
      const offer = state.offers.find((o) => o.id === offerId);
      if (!offer || offer.status !== 'PENDING') return;

      offer.status = 'EXPIRED';
      offer.respondedAt = new Date().toISOString();
      expiredOffer = { ...offer };

      const job = state.dispatchJobs.find((j) => j.orderId === offer.orderId);
      if (job && job.status === 'OFFERING' && job.currentOfferId === offerId) {
        if (!job.excludedRiderIds.includes(offer.riderId)) {
          job.excludedRiderIds.push(offer.riderId);
        }
        job.currentOfferId = undefined;
        job.status = 'QUEUED';
        job.updatedAt = new Date().toISOString();
      }

      state.events.push({
        id: `evt_${crypto.randomBytes(5).toString('hex')}`,
        orderId: offer.orderId,
        type: 'delivery.offer.expired',
        message: `Offer to ${offer.riderName} expired after timeout. Reassigning to next nearest rider.`,
        actorRole: 'SYSTEM',
        metadata: { offerId: offer.id, riderId: offer.riderId },
        createdAt: new Date().toISOString(),
      });
    });

    if (expiredOffer) {
      const offer = expiredOffer as DeliveryOffer;
      publishEvent(
        'delivery.offer.expired',
        { offerId: offer.id, orderId: offer.orderId, riderId: offer.riderId },
        [`rider:${offer.riderId}`, `order:${offer.orderId}`],
      );
      await this.dispatchNextCandidate(offer.orderId, false);
    }
  }

  async acceptOffer(
    riderId: string,
    offerId: string,
  ): Promise<{ ok: true; order: Order; offer: DeliveryOffer } | { ok: false; status: number; error: string }> {
    const result = await this.store.withTransaction((state) => {
      const offer = state.offers.find((o) => o.id === offerId);
      if (!offer) {
        return { ok: false as const, status: 404, error: 'Delivery offer not found.' };
      }
      if (offer.riderId !== riderId) {
        return { ok: false as const, status: 403, error: 'Offer does not belong to this rider.' };
      }
      if (offer.status === 'EXPIRED') {
        return { ok: false as const, status: 410, error: 'Offer has already expired.' };
      }
      if (offer.status === 'DECLINED') {
        return { ok: false as const, status: 409, error: 'Offer was previously declined.' };
      }
      if (offer.status === 'ACCEPTED') {
        return { ok: false as const, status: 409, error: 'Offer already accepted.' };
      }
      if (new Date(offer.expiresAt).getTime() <= Date.now()) {
        offer.status = 'EXPIRED';
        offer.respondedAt = new Date().toISOString();
        return { ok: false as const, status: 410, error: 'Offer expired before acceptance.' };
      }

      const order = state.orders.find((o) => o.id === offer.orderId);
      if (!order) {
        return { ok: false as const, status: 404, error: 'Order not found.' };
      }
      // Unique assignment constraint preventing double assignment under concurrency
      if (order.assignedRiderId || state.orderAssignments[order.id]) {
        offer.status = 'EXPIRED';
        return { ok: false as const, status: 409, error: 'Order has already been assigned to another rider.' };
      }
      if (order.status !== 'READY') {
        return { ok: false as const, status: 409, error: `Order is no longer READY (current status: ${order.status}).` };
      }

      const rider = state.riders.find((r) => r.id === riderId);
      if (!rider) {
        return { ok: false as const, status: 404, error: 'Rider profile not found.' };
      }
      if (rider.availability === 'OFFLINE') {
        return { ok: false as const, status: 409, error: 'Offline riders cannot accept delivery offers.' };
      }
      if (rider.activeOrderIds.length >= rider.capacity) {
        return { ok: false as const, status: 409, error: `Rider capacity reached (${rider.capacity}/${rider.capacity}).` };
      }
      if (offer.batched && rider.activeOrderIds.length >= MAX_BATCH_ORDERS) {
        offer.status = 'EXPIRED';
        offer.respondedAt = new Date().toISOString();
        return {
          ok: false as const,
          status: 409,
          error: `Batch limit reached (${MAX_BATCH_ORDERS}/${MAX_BATCH_ORDERS} orders on one route).`,
        };
      }

      // Atomic state commit
      const nowIso = new Date().toISOString();
      offer.status = 'ACCEPTED';
      offer.respondedAt = nowIso;

      // Mark any other pending offers for this order expired
      for (const other of state.offers) {
        if (other.orderId === order.id && other.id !== offer.id && other.status === 'PENDING') {
          other.status = 'EXPIRED';
          other.respondedAt = nowIso;
        }
      }

      state.orderAssignments[order.id] = {
        orderId: order.id,
        riderId: rider.id,
        offerId: offer.id,
        assignedAt: nowIso,
      };

      const pairedOrder =
        offer.batched && offer.batchedWithOrderId
          ? state.orders.find(
              (o) =>
                o.id === offer.batchedWithOrderId &&
                rider.activeOrderIds.includes(o.id) &&
                (o.status === 'READY' || o.status === 'PICKED_UP') &&
                !o.batchedWithOrderId,
            )
          : undefined;

      order.assignedRiderId = rider.id;
      order.assignedRiderName = rider.name;
      if (pairedOrder) {
        order.batchedWithOrderId = pairedOrder.id;
        pairedOrder.batchedWithOrderId = order.id;
        pairedOrder.delayNote = `Batched delivery with ${order.id} via ${rider.name}.`;
        pairedOrder.updatedAt = nowIso;
        state.events.push({
          id: `evt_${crypto.randomBytes(5).toString('hex')}`,
          orderId: pairedOrder.id,
          type: 'delivery.order.batched',
          message: `Paired on the same route with order ${order.id} (${offer.batchReason || 'nearby route'}).`,
          actorRole: 'SYSTEM',
          metadata: { riderId: rider.id, batchedWithOrderId: order.id, offerId: offer.id },
          createdAt: nowIso,
        });
      }
      order.delayReason = 'NONE';
      order.delayNote = pairedOrder
        ? `Batched delivery with ${pairedOrder.id} via ${rider.name}.`
        : 'Rider assigned and heading to restaurant.';
      order.updatedAt = nowIso;

      if (!rider.activeOrderIds.includes(order.id)) {
        rider.activeOrderIds.push(order.id);
      }
      rider.acceptedOffers += 1;
      if (rider.activeOrderIds.length >= rider.capacity) {
        rider.availability = 'BUSY';
      }

      const job = state.dispatchJobs.find((j) => j.orderId === order.id);
      if (job) {
        job.status = 'ASSIGNED';
        job.currentOfferId = offer.id;
        job.updatedAt = nowIso;
      }

      state.events.push({
        id: `evt_${crypto.randomBytes(5).toString('hex')}`,
        orderId: order.id,
        type: 'delivery.offer.accepted',
        message: pairedOrder
          ? `${rider.name} accepted batched delivery (paired with ${pairedOrder.id}) and is heading to ${order.restaurantName}.`
          : `${rider.name} accepted the delivery and is heading to ${order.restaurantName}.`,
        actorRole: 'RIDER',
        metadata: {
          riderId: rider.id,
          offerId: offer.id,
          ...(pairedOrder ? { batched: true, batchedWithOrderId: pairedOrder.id } : {}),
        },
        createdAt: nowIso,
      });

      return { ok: true as const, order: { ...order }, offer: { ...offer } };
    });

    if (result.ok) {
      this.clearOfferTimer(offerId);
      this.clearOrderTimers(result.order.id);
      publishEvent(
        'delivery.offer.accepted',
        {
          orderId: result.order.id,
          riderId,
          riderName: result.order.assignedRiderName,
          offerId,
          ...(result.order.batchedWithOrderId
            ? { batched: true, batchedWithOrderId: result.order.batchedWithOrderId }
            : {}),
        },
        [
          `order:${result.order.id}`,
          `rider:${riderId}`,
          `restaurant:${result.order.restaurantId}`,
          ...(result.order.batchedWithOrderId ? [`order:${result.order.batchedWithOrderId}`] : []),
        ],
      );
    }

    return result;
  }

  async declineOffer(
    riderId: string,
    offerId: string,
  ): Promise<{ ok: true; offer: DeliveryOffer } | { ok: false; status: number; error: string }> {
    const result = await this.store.withTransaction((state) => {
      const offer = state.offers.find((o) => o.id === offerId);
      if (!offer) {
        return { ok: false as const, status: 404, error: 'Offer not found.' };
      }
      if (offer.riderId !== riderId) {
        return { ok: false as const, status: 403, error: 'Offer does not belong to this rider.' };
      }
      if (offer.status !== 'PENDING') {
        return { ok: false as const, status: 409, error: `Offer already ${offer.status.toLowerCase()}.` };
      }

      const nowIso = new Date().toISOString();
      offer.status = 'DECLINED';
      offer.respondedAt = nowIso;

      const job = state.dispatchJobs.find((j) => j.orderId === offer.orderId);
      if (job) {
        if (!job.excludedRiderIds.includes(riderId)) {
          job.excludedRiderIds.push(riderId);
        }
        job.currentOfferId = undefined;
        job.status = 'QUEUED';
        job.updatedAt = nowIso;
      }

      state.events.push({
        id: `evt_${crypto.randomBytes(5).toString('hex')}`,
        orderId: offer.orderId,
        type: 'delivery.offer.expired',
        message: `${offer.riderName} declined the offer. Searching for next available rider.`,
        actorRole: 'RIDER',
        metadata: { offerId, riderId, reason: 'DECLINED' },
        createdAt: nowIso,
      });

      return { ok: true as const, offer: { ...offer } };
    });

    if (result.ok) {
      this.clearOfferTimer(offerId);
      publishEvent(
        'delivery.offer.expired',
        { orderId: result.offer.orderId, offerId, riderId, reason: 'DECLINED' },
        [`order:${result.offer.orderId}`, `rider:${riderId}`],
      );
      await this.dispatchNextCandidate(result.offer.orderId, false);
    }

    return result;
  }
}
