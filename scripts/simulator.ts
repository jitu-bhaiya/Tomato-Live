import { TomatoStore } from '../server/db';
import { DispatchEngine } from '../server/dispatch';
import { GeoIndex } from '../server/geo';

async function runSimulation() {
  const ORDER_COUNT = 300;
  const RIDER_COUNT = 100;
  const RIDER_CAPACITY = 3; // Allows 100 riders to absorb all 300 orders while verifying batching & capacity bounds
  const BATCH_SIZE = 20;
  const CENTER = { lat: 26.2389, lng: 73.0243 };
  const startedAt = Date.now();

  console.log(
    `Starting Tomato Live dispatch simulation (${ORDER_COUNT} orders, ${RIDER_COUNT} moving riders, capacity ${RIDER_CAPACITY})...`,
  );
  const store = new TomatoStore({ persist: false, freshSeed: true });
  const geo = new GeoIndex();

  // Replace riders with 100 active moving riders around Jodhpur center
  store.state.riders = Array.from({ length: RIDER_COUNT }, (_, i) => {
    const loc = {
      lat: CENTER.lat + (Math.random() - 0.5) * 0.04,
      lng: CENTER.lng + (Math.random() - 0.5) * 0.04,
    };
    const rider = {
      id: `sim_rider_${i + 1}`,
      userId: `sim_u_${i + 1}`,
      name: `Sim Rider ${i + 1}`,
      phone: '+91 90000 00000',
      vehicleType: (i % 3 === 0 ? 'EV' : i % 2 === 0 ? 'SCOOTER' : 'BIKE') as
        | 'EV'
        | 'SCOOTER'
        | 'BIKE',
      vehicleNumber: `SIM-${i + 1}`,
      availability: 'ONLINE' as const,
      capacity: RIDER_CAPACITY,
      activeOrderIds: [] as string[],
      location: loc,
      heading: Math.floor(Math.random() * 360),
      rating: 4.5 + Math.random() * 0.5,
      completedDeliveries: 0,
      acceptedOffers: 0,
      totalOffers: 0,
      earningsToday: 0,
      earningsWeek: 0,
      lastLocationAt: new Date().toISOString(),
    };
    geo.geoAdd(rider.id, loc);
    return rider;
  });

  const engine = new DispatchEngine(store, geo, {
    offerTtlMs: 30_000,
    retryDelayMs: 50,
    searchRadiusKm: 20,
  });

  // Create 300 ready orders across restaurants to exercise surge + route batching
  const orderIds: string[] = [];
  for (let i = 0; i < ORDER_COUNT; i += 1) {
    const rest = store.state.restaurants[i % store.state.restaurants.length];
    const id = `sim_ord_${i + 1}`;
    orderIds.push(id);
    store.state.orders.push({
      id,
      customerId: 'usr_customer_1',
      customerName: `Sim Customer ${i + 1}`,
      restaurantId: rest.id,
      restaurantName: rest.name,
      items: [
        {
          menuItemId: 'item_butter_chicken',
          name: 'Butter Chicken',
          quantity: 1,
          unitPrice: 380,
          lineTotal: 380,
        },
      ],
      subtotal: 380,
      tax: 19,
      deliveryFee: 35,
      discount: 0,
      total: 434,
      status: 'READY',
      paymentStatus: 'PAID',
      paymentMethod: 'UPI',
      deliveryAddress: `Sector ${i + 1}`,
      deliveryLocation: {
        lat: rest.location.lat + (Math.random() - 0.5) * 0.025,
        lng: rest.location.lng + (Math.random() - 0.5) * 0.025,
      },
      prepTimeMinutes: 15,
      placedAt: new Date().toISOString(),
      readyAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  let assignedCount = 0;
  let batchedCount = 0;
  let maxSurge = 1.0;
  let doubleAssignments = 0;
  let capacityViolations = 0;

  // Dispatch in concurrent waves to stress-test race safety
  for (let offset = 0; offset < orderIds.length; offset += BATCH_SIZE) {
    const wave = orderIds.slice(offset, offset + BATCH_SIZE);

    // Move a subset of riders to emulate live 5s GPS pings
    for (let k = 0; k < 10; k += 1) {
      const r = store.state.riders[Math.floor(Math.random() * RIDER_COUNT)];
      r.location = {
        lat: r.location.lat + (Math.random() - 0.5) * 0.001,
        lng: r.location.lng + (Math.random() - 0.5) * 0.001,
      };
      r.lastLocationAt = new Date().toISOString();
      geo.geoAdd(r.id, r.location);
    }

    await Promise.all(wave.map((oid) => engine.enqueueOrderDispatch(oid)));

    const pendingOffers = store.state.offers.filter(
      (o) => wave.includes(o.orderId) && o.status === 'PENDING',
    );

    const results = await Promise.all(
      pendingOffers.map((off) => engine.acceptOffer(off.riderId, off.id)),
    );

    for (const res of results) {
      if (res.ok) {
        assignedCount += 1;
        if (res.offer.batched) batchedCount += 1;
        if ((res.offer.surgeMultiplier ?? 1) > maxSurge) {
          maxSurge = res.offer.surgeMultiplier ?? 1;
        }
      }
    }
  }

  // Follow-up retry pass mirroring automatic dispatch retry after capacity contention
  for (let round = 0; round < 5; round += 1) {
    const remaining = orderIds.filter((oid) => {
      const o = store.state.orders.find((x) => x.id === oid);
      return o && o.status === 'READY' && !o.assignedRiderId;
    });
    if (remaining.length === 0) break;
    for (const oid of remaining) {
      await engine.enqueueOrderDispatch(oid);
      const pending = store.state.offers.filter(
        (o) => o.orderId === oid && o.status === 'PENDING',
      );
      if (pending.length > 0) {
        const res = await engine.acceptOffer(pending[0].riderId, pending[0].id);
        if (res.ok) {
          assignedCount += 1;
          if (res.offer.batched) batchedCount += 1;
        }
      }
    }
  }

  // Assert zero double assignments and zero capacity violations
  const seenOrderIds = new Set<string>();
  for (const rider of store.state.riders) {
    if (rider.activeOrderIds.length > rider.capacity) {
      capacityViolations += 1;
    }
    for (const oid of rider.activeOrderIds) {
      if (seenOrderIds.has(oid)) doubleAssignments += 1;
      seenOrderIds.add(oid);
    }
  }

  // Confirm 60s silent rider sweep works under load
  const silentRider = store.state.riders[0];
  silentRider.availability = 'ONLINE';
  silentRider.lastLocationAt = new Date(Date.now() - 90_000).toISOString();
  const sweep = await engine.sweepStaleRiders(60_000);
  const silentRiderOfflined = sweep.offlinedRiderIds.includes(silentRider.id);

  engine.shutdown();

  const elapsedMs = Date.now() - startedAt;
  console.log('--- Simulation Results ---');
  console.log(`Orders dispatched & assigned: ${assignedCount} / ${ORDER_COUNT}`);
  console.log(`Batched route matches:        ${batchedCount}`);
  console.log(`Peak surge multiplier:        ${maxSurge.toFixed(2)}x`);
  console.log(`Silent 60s rider offlined:    ${silentRiderOfflined}`);
  console.log(`Total capacity across fleet:  ${RIDER_COUNT * RIDER_CAPACITY}`);
  console.log(`Double assignments:           ${doubleAssignments}`);
  console.log(`Capacity violations:          ${capacityViolations}`);
  console.log(`Elapsed time:                 ${elapsedMs} ms`);

  if (doubleAssignments > 0 || capacityViolations > 0 || !silentRiderOfflined) {
    process.exitCode = 1;
  }
}

runSimulation().catch((err) => {
  console.error(err);
  process.exit(1);
});
