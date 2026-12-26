import assert from 'node:assert/strict';
import test from 'node:test';
import { TomatoStore } from '../server/db';
import { DispatchEngine } from '../server/dispatch';
import { GeoIndex } from '../server/geo';

function createIsolatedEnv(offerTtlMs = 200) {
  const store = new TomatoStore({ persist: false, freshSeed: true });
  const geo = new GeoIndex();
  for (const r of store.state.riders) {
    if (r.availability !== 'OFFLINE') {
      geo.geoAdd(r.id, r.location);
    }
  }
  const engine = new DispatchEngine(store, geo, {
    offerTtlMs,
    retryDelayMs: 100,
    searchRadiusKm: 15,
  });
  return { store, geo, engine };
}

test('dispatch selects nearest eligible rider and excludes offline/full riders', async () => {
  const { store, engine } = createIsolatedEnv(5000);
  const targetOrder = store.state.orders.find((o) => o.id === 'ord_live_102')!;
  targetOrder.status = 'READY';
  targetOrder.readyAt = new Date().toISOString();

  await engine.enqueueOrderDispatch(targetOrder.id);

  const pendingOffers = store.state.offers.filter((o) => o.orderId === targetOrder.id && o.status === 'PENDING');
  assert.equal(pendingOffers.length, 1);
  // Offline rider Arjun must never receive an offer
  assert.notEqual(pendingOffers[0].riderId, 'rider_arjun');
  // Kabir (ONLINE, closest to Forno Bellini) should be offered first
  assert.equal(pendingOffers[0].riderId, 'rider_kabir');

  engine.shutdown();
});

test('concurrent offer acceptance never double-assigns an order or duplicates state', async () => {
  const { store, engine } = createIsolatedEnv(5000);
  const order = store.state.orders.find((o) => o.id === 'ord_live_102')!;
  order.status = 'READY';
  order.readyAt = new Date().toISOString();

  await engine.enqueueOrderDispatch(order.id);
  const offer = store.state.offers.find((o) => o.orderId === order.id && o.status === 'PENDING')!;

  // Fire 5 simultaneous accept requests for the same offer
  const results = await Promise.all(
    Array.from({ length: 5 }, () => engine.acceptOffer(offer.riderId, offer.id)),
  );
  const successes = results.filter((r) => r.ok);
  const failures = results.filter((r) => !r.ok);

  assert.equal(successes.length, 1, 'Exactly one concurrent acceptance must succeed');
  assert.equal(failures.length, 4, 'All duplicate acceptances must be rejected');
  assert.equal(store.state.orderAssignments[order.id]?.riderId, offer.riderId);

  engine.shutdown();
});

test('expired offer is rejected on late acceptance and rolls over to next eligible rider', async () => {
  const { store, engine } = createIsolatedEnv(80);
  const order = store.state.orders.find((o) => o.id === 'ord_live_102')!;
  order.status = 'READY';
  order.readyAt = new Date().toISOString();

  await engine.enqueueOrderDispatch(order.id);
  const firstOffer = store.state.offers.find((o) => o.orderId === order.id)!;

  await new Promise((r) => setTimeout(r, 140));

  const lateAccept = await engine.acceptOffer(firstOffer.riderId, firstOffer.id);
  assert.equal(lateAccept.ok, false);
  if (!lateAccept.ok) {
    assert.equal(lateAccept.status, 410);
  }

  // Verify rollover created a second offer for a different rider
  const allOffers = store.state.offers.filter((o) => o.orderId === order.id);
  assert.ok(allOffers.length >= 2, 'Expected rollover offer to next eligible rider');
  assert.notEqual(allOffers[1].riderId, firstOffer.riderId);

  engine.shutdown();
});

test('rider capacity limit prevents accepting beyond max concurrent orders', async () => {
  const { store, engine } = createIsolatedEnv(5000);
  const kabir = store.state.riders.find((r) => r.id === 'rider_kabir')!;
  kabir.capacity = 1;

  const order1 = store.state.orders.find((o) => o.id === 'ord_live_102')!;
  order1.status = 'READY';
  order1.readyAt = new Date().toISOString();
  await engine.enqueueOrderDispatch(order1.id);

  const offer1 = store.state.offers.find((o) => o.orderId === order1.id && o.status === 'PENDING')!;
  const acc1 = await engine.acceptOffer(offer1.riderId, offer1.id);
  assert.equal(acc1.ok, true);

  // Kabir now has 1/1 active orders and should not be dispatched a second order
  const newOrder = {
    ...order1,
    id: 'ord_cap_test',
    assignedRiderId: undefined,
    assignedRiderName: undefined,
    status: 'READY' as const,
  };
  store.state.orders.push(newOrder);
  await engine.enqueueOrderDispatch(newOrder.id);
  const offer2 = store.state.offers.find((o) => o.orderId === newOrder.id && o.status === 'PENDING');
  if (offer2) {
    assert.notEqual(offer2.riderId, 'rider_kabir', 'Full rider must not receive additional offers');
  }

  engine.shutdown();
});

test('duplicate enqueueOrderDispatch calls do not create duplicate active offers', async () => {
  const { store, engine } = createIsolatedEnv(5000);
  const order = store.state.orders.find((o) => o.id === 'ord_live_102')!;
  order.status = 'READY';
  order.readyAt = new Date().toISOString();

  await Promise.all([
    engine.enqueueOrderDispatch(order.id),
    engine.enqueueOrderDispatch(order.id),
    engine.enqueueOrderDispatch(order.id),
  ]);

  const activeOffers = store.state.offers.filter(
    (o) => o.orderId === order.id && o.status === 'PENDING',
  );
  assert.equal(activeOffers.length, 1);

  engine.shutdown();
});

test('rider silent for 60s goes offline, leaves geo index, and rolls over pending offer', async () => {
  const { store, geo, engine } = createIsolatedEnv(5000);
  const order = store.state.orders.find((o) => o.id === 'ord_live_102')!;
  order.status = 'READY';
  order.readyAt = new Date().toISOString();

  await engine.enqueueOrderDispatch(order.id);
  const initialOffer = store.state.offers.find((o) => o.orderId === order.id && o.status === 'PENDING')!;
  const offeredRider = store.state.riders.find((r) => r.id === initialOffer.riderId)!;

  // All other online riders are actively pinging; only the offered rider goes silent for 90s
  const freshIso = new Date().toISOString();
  for (const r of store.state.riders) {
    if (r.id !== offeredRider.id && r.availability !== 'OFFLINE') {
      r.lastLocationAt = freshIso;
    }
  }
  offeredRider.lastLocationAt = new Date(Date.now() - 90_000).toISOString();
  const sweep = await engine.sweepStaleRiders(60_000);

  assert.ok(sweep.offlinedRiderIds.includes(offeredRider.id));
  assert.equal(offeredRider.availability, 'OFFLINE');
  assert.equal(geo.geoPos(offeredRider.id), null);
  assert.equal(initialOffer.status, 'EXPIRED');
  assert.equal(engine.wasAutoOfflined(offeredRider.id), true);

  // Verify rollover sent a fresh offer to another online rider
  const rollover = store.state.offers.find(
    (o) => o.orderId === order.id && o.status === 'PENDING',
  );
  assert.ok(rollover, 'Expected rollover offer after silent rider went offline');
  assert.notEqual(rollover.riderId, offeredRider.id);

  engine.shutdown();
});

test('dispatch worker batches 2 nearby same-route orders onto one rider and links both orders', async () => {
  const { store, geo, engine } = createIsolatedEnv(5000);
  const rest = store.state.restaurants.find((r) => r.id === 'rest_forno_bellini')!;
  const freshIso = new Date().toISOString();

  // Keep only Kabir (near restaurant, capacity 2) and Neha (slightly farther, free)
  const kabir = store.state.riders.find((r) => r.id === 'rider_kabir')!;
  const neha = store.state.riders.find((r) => r.id === 'rider_neha')!;
  const rohan = store.state.riders.find((r) => r.id === 'rider_rohan')!;
  kabir.location = { lat: rest.location.lat + 0.002, lng: rest.location.lng };
  kabir.activeOrderIds = [];
  kabir.availability = 'ONLINE';
  kabir.capacity = 2;
  kabir.lastLocationAt = freshIso;
  geo.geoAdd(kabir.id, kabir.location);

  neha.location = { lat: rest.location.lat + 0.003, lng: rest.location.lng };
  neha.activeOrderIds = [];
  neha.availability = 'ONLINE';
  neha.capacity = 2;
  neha.lastLocationAt = freshIso;
  geo.geoAdd(neha.id, neha.location);

  rohan.availability = 'OFFLINE';
  geo.geoRemove(rohan.id);

  const order1 = store.state.orders.find((o) => o.id === 'ord_live_102')!;
  order1.status = 'READY';
  order1.readyAt = freshIso;
  order1.assignedRiderId = undefined;
  order1.assignedRiderName = undefined;
  order1.batchedWithOrderId = undefined;
  order1.deliveryLocation = { lat: rest.location.lat + 0.02, lng: rest.location.lng + 0.005 };

  const order2 = {
    ...order1,
    id: 'ord_batch_2',
    assignedRiderId: undefined,
    assignedRiderName: undefined,
    batchedWithOrderId: undefined,
    deliveryLocation: { lat: rest.location.lat + 0.024, lng: rest.location.lng + 0.006 },
  };
  store.state.orders.push(order2);

  // Dispatch and accept order 1 -> Kabir gets it
  await engine.enqueueOrderDispatch(order1.id);
  const off1 = store.state.offers.find((o) => o.orderId === order1.id && o.status === 'PENDING')!;
  assert.equal(off1.riderId, kabir.id);
  const acc1 = await engine.acceptOffer(off1.riderId, off1.id);
  assert.equal(acc1.ok, true);

  // Dispatch order 2 along the same route -> Kabir wins as a batch despite Neha being free and nearby
  await engine.enqueueOrderDispatch(order2.id);
  const off2 = store.state.offers.find((o) => o.orderId === order2.id && o.status === 'PENDING')!;
  assert.equal(off2.riderId, kabir.id, 'Nearby rider with aligned order should receive batch offer');
  assert.equal(off2.batched, true);
  assert.equal(off2.batchedWithOrderId, order1.id);
  assert.ok(off2.batchReason);

  const acc2 = await engine.acceptOffer(off2.riderId, off2.id);
  assert.equal(acc2.ok, true);

  // Both orders linked bidirectionally and rider marked BUSY at 2/2 capacity
  assert.equal(order1.batchedWithOrderId, order2.id);
  assert.equal(order2.batchedWithOrderId, order1.id);
  assert.equal(kabir.activeOrderIds.length, 2);
  assert.equal(kabir.availability, 'BUSY');

  engine.shutdown();
});

test('dispatch worker never batches a 3rd order even when rider capacity exceeds 2', async () => {
  const { store, geo, engine } = createIsolatedEnv(5000);
  const rest = store.state.restaurants.find((r) => r.id === 'rest_forno_bellini')!;
  const freshIso = new Date().toISOString();

  const kabir = store.state.riders.find((r) => r.id === 'rider_kabir')!;
  const neha = store.state.riders.find((r) => r.id === 'rider_neha')!;
  const rohan = store.state.riders.find((r) => r.id === 'rider_rohan')!;
  kabir.location = { lat: rest.location.lat + 0.001, lng: rest.location.lng };
  kabir.capacity = 3;
  kabir.activeOrderIds = ['ord_b_1', 'ord_b_2'];
  kabir.availability = 'ONLINE';
  kabir.lastLocationAt = freshIso;
  geo.geoAdd(kabir.id, kabir.location);

  neha.location = { lat: rest.location.lat + 0.002, lng: rest.location.lng };
  neha.capacity = 2;
  neha.activeOrderIds = [];
  neha.availability = 'ONLINE';
  neha.lastLocationAt = freshIso;
  geo.geoAdd(neha.id, neha.location);

  rohan.availability = 'OFFLINE';
  geo.geoRemove(rohan.id);

  const base = store.state.orders.find((o) => o.id === 'ord_live_102')!;
  store.state.orders.push(
    {
      ...base,
      id: 'ord_b_1',
      status: 'READY',
      assignedRiderId: kabir.id,
      batchedWithOrderId: 'ord_b_2',
      deliveryLocation: { lat: rest.location.lat + 0.02, lng: rest.location.lng + 0.005 },
    },
    {
      ...base,
      id: 'ord_b_2',
      status: 'READY',
      assignedRiderId: kabir.id,
      batchedWithOrderId: 'ord_b_1',
      deliveryLocation: { lat: rest.location.lat + 0.022, lng: rest.location.lng + 0.006 },
    },
    {
      ...base,
      id: 'ord_b_3',
      status: 'READY',
      assignedRiderId: undefined,
      assignedRiderName: undefined,
      batchedWithOrderId: undefined,
      deliveryLocation: { lat: rest.location.lat + 0.023, lng: rest.location.lng + 0.006 },
    },
  );

  await engine.enqueueOrderDispatch('ord_b_3');
  const off3 = store.state.offers.find((o) => o.orderId === 'ord_b_3' && o.status === 'PENDING')!;
  assert.notEqual(off3.riderId, kabir.id, 'Rider with 2 batched orders must not receive a 3rd batched order');
  assert.equal(Boolean(off3.batched), false);

  engine.shutdown();
});

test('dispatch worker avoids batching opposite-direction order and enforces in-flight offer room', async () => {
  const { store, geo, engine } = createIsolatedEnv(5000);
  const rest = store.state.restaurants.find((r) => r.id === 'rest_forno_bellini')!;
  const freshIso = new Date().toISOString();

  const kabir = store.state.riders.find((r) => r.id === 'rider_kabir')!;
  const neha = store.state.riders.find((r) => r.id === 'rider_neha')!;
  const rohan = store.state.riders.find((r) => r.id === 'rider_rohan')!;
  kabir.location = { lat: rest.location.lat + 0.001, lng: rest.location.lng };
  kabir.capacity = 2;
  kabir.activeOrderIds = [];
  kabir.availability = 'ONLINE';
  kabir.lastLocationAt = freshIso;
  geo.geoAdd(kabir.id, kabir.location);

  neha.location = { lat: rest.location.lat + 0.002, lng: rest.location.lng };
  neha.capacity = 2;
  neha.activeOrderIds = [];
  neha.availability = 'ONLINE';
  neha.lastLocationAt = freshIso;
  geo.geoAdd(neha.id, neha.location);

  rohan.availability = 'OFFLINE';
  geo.geoRemove(rohan.id);

  const northOrder = store.state.orders.find((o) => o.id === 'ord_live_102')!;
  northOrder.status = 'READY';
  northOrder.assignedRiderId = kabir.id;
  northOrder.batchedWithOrderId = undefined;
  northOrder.deliveryLocation = { lat: rest.location.lat + 0.03, lng: rest.location.lng };
  kabir.activeOrderIds = [northOrder.id];

  const southOrder = {
    ...northOrder,
    id: 'ord_south_opp',
    assignedRiderId: undefined,
    assignedRiderName: undefined,
    batchedWithOrderId: undefined,
    deliveryLocation: { lat: rest.location.lat - 0.04, lng: rest.location.lng },
  };
  store.state.orders.push(southOrder);

  // Opposite-direction order should go to free rider Neha, not batched onto Kabir
  await engine.enqueueOrderDispatch(southOrder.id);
  const offSouth = store.state.offers.find((o) => o.orderId === southOrder.id && o.status === 'PENDING')!;
  assert.equal(offSouth.riderId, neha.id);
  assert.equal(Boolean(offSouth.batched), false);

  // Concurrent aligned orders: Kabir (1/2) gets at most 1 in-flight batch offer
  const alignedA = {
    ...northOrder,
    id: 'ord_aligned_a',
    assignedRiderId: undefined,
    assignedRiderName: undefined,
    deliveryLocation: { lat: rest.location.lat + 0.031, lng: rest.location.lng + 0.001 },
  };
  const alignedB = {
    ...northOrder,
    id: 'ord_aligned_b',
    assignedRiderId: undefined,
    assignedRiderName: undefined,
    deliveryLocation: { lat: rest.location.lat + 0.032, lng: rest.location.lng + 0.001 },
  };
  store.state.orders.push(alignedA, alignedB);

  await Promise.all([
    engine.enqueueOrderDispatch(alignedA.id),
    engine.enqueueOrderDispatch(alignedB.id),
  ]);

  const kabirPending = store.state.offers.filter(
    (o) => o.riderId === kabir.id && o.status === 'PENDING',
  );
  assert.ok(kabirPending.length <= 1, 'Rider at 1/2 capacity must receive at most 1 pending batch offer');

  engine.shutdown();
});

test('dispatch resets excludedRiderIds and re-offers after every rider has expired in a round', async () => {
  const { store, geo, engine } = createIsolatedEnv(5000);
  const freshIso = new Date().toISOString();

  // Only Kabir is online
  for (const r of store.state.riders) {
    if (r.id === 'rider_kabir') {
      r.availability = 'ONLINE';
      r.activeOrderIds = [];
      r.lastLocationAt = freshIso;
      geo.geoAdd(r.id, r.location);
    } else {
      r.availability = 'OFFLINE';
      geo.geoRemove(r.id);
    }
  }

  const order = store.state.orders.find((o) => o.id === 'ord_live_102')!;
  order.status = 'READY';
  order.assignedRiderId = undefined;

  // First offer goes to Kabir -> expire it (adds Kabir to excludedRiderIds)
  await engine.enqueueOrderDispatch(order.id);
  const firstOffer = store.state.offers.find((o) => o.orderId === order.id && o.status === 'PENDING')!;
  assert.equal(firstOffer.riderId, 'rider_kabir');

  await engine.expireOffer(firstOffer.id);

  // Kabir should receive a fresh round offer instead of deadlocking in RETRYING forever
  const secondOffer = store.state.offers.find((o) => o.orderId === order.id && o.status === 'PENDING');
  assert.ok(secondOffer, 'Expected dispatch to cycle back to online rider after round exhaustion');
  assert.equal(secondOffer.riderId, 'rider_kabir');
  assert.equal(store.state.dispatchJobs.find((j) => j.orderId === order.id)?.status, 'OFFERING');

  engine.shutdown();
});


