import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceSimulation,
  createSimulationState,
  DEFAULT_DEMAND_DELAY_SECONDS,
  edgeTravelTimeSeconds,
  generateScenarioEvents,
  runMultiSeedExperiment,
  runExperiment,
  travelTime
} from '../src/main/resources/static/simulation-engine.js';
import { buildRoadNetworkGraph, getEdge, getEffectiveTraffic } from '../src/main/resources/static/dispatch-logic.js';
import { calculateMetrics } from '../src/main/resources/static/metrics.js';

const scenario = {
  seed: 42,
  courierCount: 3,
  grid: { columns: 5, rows: 4 },
  depots: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 3 }],
  demandDelay: 2
};

const bikeNetworkData = {
  layout: 'manhattan_midtown_bicycle',
  bounds: { minX: 0, maxX: 0.3, minY: 0, maxY: 0.1 },
  nodes: [
    { key: 'a', x: 0, y: 0 },
    { key: 'b', x: 0.1, y: 0 },
    { key: 'c', x: 0.3, y: 0 }
  ],
  edges: [
    { from: 'a', to: 'b', distanceKm: 0.12, highway: 'secondary' },
    { from: 'b', to: 'a', distanceKm: 0.12, highway: 'secondary' },
    { from: 'b', to: 'c', distanceKm: 0.24, highway: 'cycleway' },
    { from: 'c', to: 'b', distanceKm: 0.24, highway: 'cycleway' }
  ],
  depotNodeKeys: ['a'],
  requestLocations: [
    { key: 'b', kind: 'restaurant', weight: 1 },
    { key: 'c', kind: 'fast_food', weight: 1 }
  ]
};
const bikeSpeedProfile = {
  overall: { medianKmh: 15 },
  hourly: [
    { hour: 16, medianKmh: 12 },
    { hour: 17, medianKmh: 10 }
  ]
};

function averageStrategyMetric(runs, algorithm, metric) {
  const values = runs.flatMap(run =>
    run.states.filter(state => state.algorithm === algorithm).map(metric)
  );
  return values.reduce((total, value) => total + value, 0) / values.length;
}

test('Manhattan mode uses the mapped food locations and hourly e-bike speed profile', () => {
  const graph = buildRoadNetworkGraph(bikeNetworkData, bikeSpeedProfile);
  const state = createSimulationState({ graph, courierCount: 1 });
  const edge = getEdge(state.graph, { key: 'a' }, { key: 'b' });
  const events = generateScenarioEvents({
    graph,
    seed: 42,
    durationSeconds: 360,
    demandDelay: 180
  });

  assert.equal(edge.referenceSpeedKmh, 12);
  assert.equal(edgeTravelTimeSeconds(edge), 36);
  assert.equal(events.length, 2);
  events.forEach(event => {
    assert.ok(['b', 'c'].includes(event.pickup.key));
    assert.notEqual(event.pickup.key, event.destination.key);
  });

  advanceSimulation(state, 3600000);
  assert.equal(getEdge(state.graph, { key: 'a' }, { key: 'b' }).referenceSpeedKmh, 10);
});

test('courier movement follows projected road coordinates and physical edge length', () => {
  const graph = buildRoadNetworkGraph(bikeNetworkData, bikeSpeedProfile);
  const state = createSimulationState({
    graph,
    courierCount: 1,
    algorithm: 'nearest',
    scenarioEvents: [{
      at: 0,
      pickup: { key: 'b', x: 0.1, y: 0 },
      destination: { key: 'c', x: 0.3, y: 0 },
      priority: 1,
      pickupWaitSeconds: 0,
      dropoffServiceSeconds: 0
    }]
  });

  advanceSimulation(state, 10000);
  advanceSimulation(state, 10000);

  assert.ok(state.couriers[0].x > 0);
  assert.ok(state.couriers[0].x < 0.1);
  assert.ok(state.couriers[0].request.actualDistance > 0);
  assert.ok(state.couriers[0].request.actualDistance < 0.12);
});

test('travelTime is positive and reflects current traffic on the route', () => {
  const state = createSimulationState(scenario);
  const direct = travelTime(state.graph, { x: 0, y: 0 }, { x: 1, y: 0 });
  const longer = travelTime(state.graph, { x: 0, y: 0 }, { x: 4, y: 3 });

  assert.ok(direct > 0);
  assert.ok(longer > direct);
});

test('free-flow travel time maps a half-kilometer edge to a city speed', () => {
  const state = createSimulationState({ ...scenario, grid: { columns: 2, rows: 1 } });
  const edge = getEdge(state.graph, { x: 0, y: 0 }, { x: 1, y: 0 });
  edge.congestion = 0.2;
  edge.traffic = 0;

  assert.equal(edgeTravelTimeSeconds(edge), 72);
  edge.traffic = 2.6;
  assert.ok(edgeTravelTimeSeconds(edge) > 72 * 2);
  assert.ok(edgeTravelTimeSeconds(edge) < 72 * 2.5);
});

test('radial diagonal segments preserve distance and travel speed', () => {
  const from = { x: 6, y: 2 };
  const to = { x: 7, y: 3 };
  const state = createSimulationState({
    seed: 42,
    layout: 'radial',
    courierCount: 1,
    grid: { columns: 15, rows: 6 },
    depots: [from],
    algorithm: 'first_available',
    scenarioEvents: [{
      at: 0.05,
      pickup: from,
      destination: to,
      priority: 1,
      pickupWaitSeconds: 0,
      dropoffServiceSeconds: 0
    }]
  });
  const edge = getEdge(state.graph, from, to);
  const expectedDistance = Math.SQRT2 * 0.5;
  const expectedFreeFlowTime = (expectedDistance / 25) * 3600;
  edge.congestion = 0.2;
  edge.traffic = 0;

  assert.ok(Math.abs(edgeTravelTimeSeconds(edge) - expectedFreeFlowTime) < 1e-10);
  assert.ok(Math.abs(travelTime(state.graph, from, to) - expectedFreeFlowTime) < 1e-10);

  for (let step = 0; step < 10 && state.delivered === 0; step += 1) {
    advanceSimulation(state, 200000);
  }

  assert.equal(state.delivered, 1);
  assert.ok(Math.abs(state.totalCompletedDistance - expectedDistance) < 1e-10);
});

test('traffic-aware ETA selects a low-traffic detour over a congested direct route', () => {
  const state = createSimulationState({
    ...scenario,
    grid: { columns: 3, rows: 2 }
  });
  state.graph.adjacency.forEach((edges, key) => {
    edges.forEach(edge => {
      edge.congestion = 0.2;
      edge.traffic = key === '0,0' && edge.x === 1 && edge.y === 0 ||
        key === '1,0' && edge.x === 2 && edge.y === 0
        ? 2.6
        : 0;
    });
  });
  const getEdge = (from, to) => state.graph.adjacency.get(`${from.x},${from.y}`)
    .find(edge => edge.x === to.x && edge.y === to.y);
  const directRouteTime = [
    getEdge({ x: 0, y: 0 }, { x: 1, y: 0 }),
    getEdge({ x: 1, y: 0 }, { x: 2, y: 0 })
  ].reduce((total, edge) => {
    return total + edgeTravelTimeSeconds(edge);
  }, 0);

  assert.ok(travelTime(state.graph, { x: 0, y: 0 }, { x: 2, y: 0 }) < directRouteTime);
});

test('traffic is seeded, changes in random bursts, and stays consistent across policies', () => {
  const createTrafficState = (seed, algorithm) =>
    createSimulationState({ ...scenario, seed, algorithm, scenarioEvents: [] });
  const first = createTrafficState(42, 'first_available');
  const replay = createTrafficState(42, 'traffic');
  const differentSeed = createTrafficState(43, 'traffic');

  advanceSimulation(first, 1000);
  advanceSimulation(replay, 1000);
  advanceSimulation(differentSeed, 1000);
  assert.deepEqual(first.trafficTargets, replay.trafficTargets);
  assert.notDeepEqual(first.trafficTargets, differentSeed.trafficTargets);

  const initialTargets = new Map(first.trafficTargets);
  advanceSimulation(first, 60000);
  assert.notDeepEqual(first.trafficTargets, initialTargets);
});

test('traffic remains localized to a few hotspots instead of saturating the whole map', () => {
  const state = createSimulationState({
    ...scenario,
    grid: { columns: 15, rows: 6 },
    scenarioEvents: []
  });

  for (let interval = 0; interval < 60; interval += 1) {
    advanceSimulation(state, 60000);
  }

  const targets = [...state.trafficTargets.values()];
  assert.ok(targets.length > 0);
  assert.ok(targets.filter(target => target >= 0.8).length < targets.length * 0.25);
  assert.ok(targets.filter(target => target === 0).length > targets.length * 0.4);

  const centralTargets = [];
  const outerTargets = [];
  const centralTraffic = [];
  const outerTraffic = [];
  const allTraffic = [];
  state.trafficTargets.forEach((target, key) => {
    const [fromKey, toKey] = key.split('|');
    const [fromX, fromY] = fromKey.split(',').map(Number);
    const [toX, toY] = toKey.split(',').map(Number);
    const midpointX = (fromX + toX) / 2;
    const midpointY = (fromY + toY) / 2;
    const isCentral = Math.abs(midpointX - 7) <= 3 &&
      Math.abs(midpointY - 2.5) <= 1.5;
    (isCentral ? centralTargets : outerTargets).push(target);
    const traffic = getEffectiveTraffic(getEdge(
      state.graph,
      { x: fromX, y: fromY },
      { x: toX, y: toY }
    ));
    (isCentral ? centralTraffic : outerTraffic).push(traffic);
    allTraffic.push(traffic);
  });
  const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  assert.ok(average(centralTargets) > average(outerTargets) + 0.05);
  assert.ok(average(centralTraffic) > average(outerTraffic) + 0.75);
  assert.ok(outerTraffic.filter(traffic => traffic < 1).length > outerTraffic.length * 0.75);
  assert.ok(allTraffic.filter(traffic => traffic >= 2.2).length < allTraffic.length * 0.15);
});

test('heavy traffic slows the route without creating implausible travel times', () => {
  const state = createSimulationState({
    ...scenario,
    grid: { columns: 2, rows: 1 }
  });
  state.graph.adjacency.forEach(edges => {
    edges.forEach(edge => { edge.congestion = 0.2; });
  });
  const clearTravelTime = travelTime(state.graph, { x: 0, y: 0 }, { x: 1, y: 0 });
  state.graph.adjacency.forEach(edges => {
    edges.forEach(edge => { edge.traffic = 2.6; });
  });

  const congestedTravelTime = travelTime(state.graph, { x: 0, y: 0 }, { x: 1, y: 0 });
  assert.ok(congestedTravelTime > clearTravelTime * 2);
  assert.ok(congestedTravelTime < clearTravelTime * 2.5);
});

test('yellow and red traffic impose progressively larger travel delays', () => {
  const travelTimeAtTraffic = trafficLevel => {
    const state = createSimulationState({
      ...scenario,
      grid: { columns: 2, rows: 1 }
    });
    state.graph.adjacency.forEach(edges => edges.forEach(edge => {
      edge.congestion = 0.2;
      edge.traffic = trafficLevel;
    }));
    return travelTime(state.graph, { x: 0, y: 0 }, { x: 1, y: 0 });
  };
  const clear = travelTimeAtTraffic(0);
  const yellow = travelTimeAtTraffic(0.8);
  const red = travelTimeAtTraffic(2);

  assert.ok(yellow > clear * 1.3);
  assert.ok(red > yellow * 1.3);
});

test('ambient traffic slows couriers for every dispatch strategy', () => {
  const algorithms = ['first_available', 'independent', 'self_selection', 'traffic'];
  const distanceAfterOneSecond = (algorithm, trafficLevel) => {
    const state = createSimulationState({
      ...scenario,
      algorithm,
      courierCount: 1,
      grid: { columns: 3, rows: 1 },
      depots: [{ x: 0, y: 0 }],
      scenarioEvents: []
    });
    state.trafficSegment = 0;
    state.graph.adjacency.forEach((edges, fromKey) => {
      edges.forEach(edge => {
        const key = [fromKey, `${edge.x},${edge.y}`].sort().join('|');
        edge.traffic = trafficLevel;
        state.trafficTargets.set(key, trafficLevel);
      });
    });

    const courier = state.couriers[0];
    courier.status = 'delivering';
    courier.request = {
      assignedAt: 0,
      pickedUpAt: 0,
      destination: { x: 2, y: 0 },
      actualDistance: 2
    };
    courier.route = [{ x: 1, y: 0 }, { x: 2, y: 0 }];
    advanceSimulation(state, 1000);
    return courier.x;
  };

  algorithms.forEach(algorithm => {
    assert.ok(
      distanceAfterOneSecond(algorithm, 0) > distanceAfterOneSecond(algorithm, 0.5),
      `${algorithm} should move slower in congested traffic`
    );
  });
});

test('advancing the engine transitions requests through pickup and delivery', () => {
  const state = createSimulationState({ ...scenario, demandDelay: 1000 });
  state.scenarioEvents = [{
    at: 1,
    pickup: { x: 0, y: 0 },
    destination: { x: 1, y: 0 },
    priority: 3,
    pickupWaitSeconds: 0,
    dropoffServiceSeconds: 0
  }];

  for (let index = 0; index < 1500; index += 1) advanceSimulation(state, 100);

  assert.equal(state.delivered, 1);
  assert.equal(state.completedRequests.length, 1);
  assert.equal(state.requests.length, 0);
  assert.equal(state.couriers.filter(courier => courier.status === 'idle').length, 3);
  assert.ok(state.totalCompletedDistance > 0);
});

test('courier movement preserves fractional travel time across road segments', () => {
  const state = createSimulationState({
    ...scenario,
    courierCount: 1,
    grid: { columns: 3, rows: 1 },
    depots: [{ x: 0, y: 0 }],
    scenarioEvents: []
  });
  state.trafficSegment = 0;
  state.trafficTargets = new Map([['0,0|1,0', 0], ['1,0|2,0', 0]]);
  state.graph.adjacency.forEach(edges => edges.forEach(edge => {
    edge.congestion = 0.2;
    edge.traffic = 0;
  }));

  const courier = state.couriers[0];
  courier.status = 'delivering';
  courier.request = {
    assignedAt: 0,
    createdAt: 0,
    pickedUpAt: 0,
    destination: { x: 2, y: 0 },
    actualDistance: 0,
    dropoffServiceSeconds: 0
  };
  courier.route = [{ x: 1, y: 0 }, { x: 2, y: 0 }];
  const advanceInClearTraffic = milliseconds => {
    state.trafficSegment = Math.floor((state.elapsed + milliseconds / 1000) / 60);
    advanceSimulation(state, milliseconds);
  };

  advanceInClearTraffic(36000);
  assert.ok(Math.abs(courier.x - 0.5) < 0.0001);
  advanceInClearTraffic(36000);
  assert.ok(Math.abs(courier.x - 1) < 0.0001);
  advanceInClearTraffic(18000);
  assert.ok(Math.abs(courier.x - 1.25) < 0.0001);
  advanceInClearTraffic(54100);

  assert.equal(state.delivered, 1);
  assert.equal(courier.request, null);
  assert.equal(state.completedRequests[0].deliveredAt, 144);
});

test('first available dispatches immediately on reproducible routes that ignore traffic', () => {
  const createNaiveState = (traffic) => {
    const state = createSimulationState({
      seed: 42,
      algorithm: 'first_available',
      courierCount: 1,
      grid: { columns: 3, rows: 2 },
      depots: [{ x: 0, y: 0 }],
      scenarioEvents: [{
        at: 0.05,
        pickup: { x: 2, y: 1 },
        destination: { x: 0, y: 1 },
        priority: 2,
        pickupWaitSeconds: 0,
        dropoffServiceSeconds: 0
      }]
    });
    if (traffic) {
      state.graph.adjacency.forEach(neighbors => {
        neighbors.forEach(edge => { edge.traffic = 1.2; });
      });
    }
    return advanceSimulation(state, 100);
  };

  const state = createNaiveState(false);
  const congestedState = createNaiveState(true);
  const courier = state.couriers[0];
  const congestedCourier = congestedState.couriers[0];

  assert.equal(courier.status, 'to-pickup');
  assert.equal(courier.acceptanceRemaining, 0);
  assert.deepEqual(courier.route, congestedCourier.route);
  assert.deepEqual(courier.deliveryRoute, congestedCourier.deliveryRoute);
  assert.deepEqual(courier.route[courier.route.length - 1], { x: 2, y: 1 });
  assert.deepEqual(courier.deliveryRoute[courier.deliveryRoute.length - 1], { x: 0, y: 1 });

  for (let second = 0; second < 1200 && state.delivered === 0; second += 1) {
    advanceSimulation(state, 1000);
  }
  assert.equal(state.delivered, 1);
});

test('courier ratings sharply penalize late deliveries', () => {
  const runDelivery = (traffic) => {
    const state = createSimulationState({
      seed: 42,
      algorithm: 'first_available',
      courierCount: 1,
      grid: { columns: 2, rows: 1 },
      depots: [{ x: 0, y: 0 }],
      serviceTargetSeconds: 85,
      scenarioEvents: [{
        at: 0.05,
        pickup: { x: 0, y: 0 },
        destination: { x: 1, y: 0 },
        priority: 1,
        pickupWaitSeconds: 0,
        dropoffServiceSeconds: 0
      }]
    });
    state.trafficSegment = 0;
    state.graph.adjacency.forEach((edges, fromKey) => {
      edges.forEach(edge => {
        edge.congestion = 0.2;
        edge.traffic = traffic ? 1.2 : 0;
        const key = [fromKey, `${edge.x},${edge.y}`].sort().join('|');
        state.trafficTargets.set(key, traffic ? 1.2 : 0);
      });
    });
    for (let step = 0; step < 2000 && state.delivered === 0; step += 1) {
      advanceSimulation(state, 100);
    }
    assert.equal(state.delivered, 1);
    return state.totalRating;
  };

  const onTimeRating = runDelivery(false);
  const lateRating = runDelivery(true);

  assert.ok(onTimeRating >= 4.75);
  assert.ok(lateRating < onTimeRating - 0.1, `${onTimeRating} on-time vs ${lateRating} late`);
  assert.ok(lateRating <= 3.5, `${lateRating} should reflect a missed service target`);
});

test('scenario events are deterministic for the same seed', () => {
  assert.deepEqual(
    generateScenarioEvents({ ...scenario, durationSeconds: 10 }),
    generateScenarioEvents({ ...scenario, durationSeconds: 10 })
  );
  assert.notDeepEqual(
    generateScenarioEvents({ ...scenario, durationSeconds: 10 }),
    generateScenarioEvents({ ...scenario, seed: 43, durationSeconds: 10 })
  );
});

test('seed zero and different 64-bit-safe seeds remain reproducible', () => {
  const zeroA = createSimulationState({ ...scenario, seed: 0, algorithm: 'traffic' });
  const zeroB = createSimulationState({ ...scenario, seed: 0, algorithm: 'traffic' });
  const largeA = createSimulationState({ ...scenario, seed: '9007199254740991', algorithm: 'traffic' });
  const largeB = createSimulationState({ ...scenario, seed: '9007199254740991', algorithm: 'traffic' });
  const largeC = createSimulationState({ ...scenario, seed: '9007199254740992', algorithm: 'traffic' });

  assert.deepEqual(zeroA.trafficTargets, zeroB.trafficTargets);
  assert.deepEqual(generateScenarioEvents({ ...scenario, seed: 0, durationSeconds: 10 }),
    generateScenarioEvents({ ...scenario, seed: 0, durationSeconds: 10 }));
  assert.notDeepEqual(generateScenarioEvents({ ...scenario, seed: '9007199254740991', durationSeconds: 10 }),
    generateScenarioEvents({ ...scenario, seed: '9007199254740992', durationSeconds: 10 }));

  for (let index = 0; index < 120; index += 1) {
    advanceSimulation(zeroA, 2000);
    advanceSimulation(zeroB, 2000);
  }
  assert.deepEqual(zeroA.requests, zeroB.requests);
  assert.notEqual(largeA.seed, largeC.seed);
  assert.equal(largeA.seed, largeB.seed);
});

test('zero couriers produce pending workload instead of invalid state', () => {
  const state = createSimulationState({
    ...scenario,
    courierCount: 0,
    scenarioEvents: [{
      at: 1,
      pickup: { x: 0, y: 0 },
      destination: { x: 4, y: 3 },
      priority: 1
    }]
  });

  advanceSimulation(state, 2000);
  assert.equal(state.couriers.length, 0);
  assert.equal(state.delivered, 0);
  assert.equal(state.requests.length, 1);
});

test('default medium demand produces 15 orders per hour and 30 in two hours', () => {
  const oneHourEvents = generateScenarioEvents({ durationSeconds: 3600 });
  const twoHourEvents = generateScenarioEvents({ durationSeconds: 7200 });

  assert.equal(DEFAULT_DEMAND_DELAY_SECONDS, 240);
  assert.equal(oneHourEvents.length, 15);
  assert.equal(twoHourEvents.length, 30);
  assert.ok(new Set(oneHourEvents.map(event => event.at)).size > 1);
  assert.ok(oneHourEvents.every(event =>
    event.pickupWaitSeconds >= 120 &&
    event.pickupWaitSeconds <= 300 &&
    event.dropoffServiceSeconds >= 45 &&
    event.dropoffServiceSeconds <= 120
  ));
});

test('experiments replay the same workload for every policy', () => {
  const results = runExperiment({
    ...scenario,
    durationSeconds: 20,
    algorithms: ['first_available', 'independent', 'self_selection', 'traffic']
  });

  assert.equal(results.length, 4);
  assert.equal(results[0].scenarioEvents.length, results[3].scenarioEvents.length);
  assert.deepEqual(results[0].scenarioEvents, results[3].scenarioEvents);
  assert.deepEqual(
    results.map(result => result.completedRequests.map(request => request.id)),
    results.map(result => result.completedRequests.map(request => request.id))
  );
  results.forEach(result => {
    assert.equal(result.seed, 42);
    assert.ok(result.delivered <= result.completedRequests.length);
    assert.ok(Number.isFinite(result.totalCompletedDistance));
    assert.ok(Number.isFinite(result.totalAssignedDistance));
  });
});

test('default experiment strategies are ordered from naive to complex', () => {
  const results = runExperiment({ ...scenario, durationSeconds: 0 });

  assert.deepEqual(
    results.map(result => result.algorithm),
    ['first_available', 'independent', 'self_selection', 'traffic']
  );
});

test('independent acceptance remains the autonomous nearest-courier baseline', () => {
  const [traffic, independent] = runExperiment({
    ...scenario,
    courierCount: 2,
    demandDelay: 0.85,
    durationSeconds: 30,
    algorithms: ['traffic', 'independent']
  });

  assert.ok(independent.delivered <= traffic.delivered);
});

test('courier decisions stay autonomous with brief, distinct acceptance delays', () => {
  const results = runExperiment({
    ...scenario,
    courierCount: 6,
    demandDelay: 17,
    durationSeconds: 3600,
    stepMilliseconds: 2000,
    algorithms: ['independent', 'self_selection', 'traffic']
  });

  assert.equal(results[0].acceptanceDelaySeconds, 20);
  assert.equal(results[1].selfSelectionAcceptanceDelaySeconds, 10);
  assert.equal(results[0].independentAcceptanceProbability, 0.75);
  assert.equal(results[1].selfSelectionAcceptanceProbability, 0.95);
});

test('a declined offer is retried with another courier', () => {
  for (const algorithm of ['independent', 'self_selection']) {
    const state = createSimulationState({
      ...scenario,
      algorithm,
      courierCount: 2,
      grid: { columns: 5, rows: 1 },
      depots: [{ x: 0, y: 0 }, { x: 4, y: 0 }],
      independentAcceptanceProbability: 0,
      selfSelectionAcceptanceProbability: 0,
      scenarioEvents: [{
        at: 0.05,
        pickup: { x: 1, y: 0 },
        destination: { x: 2, y: 0 },
        priority: 3,
        pickupWaitSeconds: 0,
        dropoffServiceSeconds: 0
      }]
    });

    advanceSimulation(state, 100);
    const request = state.requests[0];
    const firstCourier = request.assigned;
    advanceSimulation(state, 30000);

    assert.notEqual(request.assigned, firstCourier, `${algorithm} should retry with a different courier`);
    assert.ok(state.couriers.some(courier => courier.id === request.assigned));
  }
});

test('traffic-aware dispatch improves service under high demand across seeds', () => {
  const runs = runMultiSeedExperiment({
    seeds: [90210, 42, 43, 44, 45, 46, 47, 48, 49, 50],
    grid: { columns: 15, rows: 6 },
    depots: [{ x: 1, y: 1 }, { x: 13, y: 1 }, { x: 2, y: 4 }, { x: 12, y: 4 }],
    courierCount: 6,
    demandDelay: 100,
    durationSeconds: 3600,
    stepMilliseconds: 2000
  });
  assert.ok(averageStrategyMetric(runs, 'traffic', state => state.delivered) >=
    averageStrategyMetric(runs, 'self_selection', state => state.delivered) + 1);
  assert.ok(averageStrategyMetric(runs, 'traffic', state => calculateMetrics(state).serviceLevel) >=
    averageStrategyMetric(runs, 'self_selection', state => calculateMetrics(state).serviceLevel) + 5);
  assert.ok(averageStrategyMetric(runs, 'traffic', state => calculateMetrics(state).missedSla) <
    averageStrategyMetric(runs, 'self_selection', state => calculateMetrics(state).missedSla));
});

test('traffic-aware dispatch separates results over two hours of medium demand across seeds', () => {
  const runs = runMultiSeedExperiment({
    seeds: [90210, 42, 43, 44, 45, 46, 47, 48, 49, 50],
    grid: { columns: 15, rows: 6 },
    depots: [{ x: 1, y: 1 }, { x: 13, y: 1 }, { x: 2, y: 4 }, { x: 12, y: 4 }],
    courierCount: 6,
    demandDelay: DEFAULT_DEMAND_DELAY_SECONDS,
    durationSeconds: 7200,
    stepMilliseconds: 2000
  });

  assert.ok(averageStrategyMetric(runs, 'traffic', state => state.delivered) >=
    averageStrategyMetric(runs, 'self_selection', state => state.delivered) + 1);
  assert.ok(averageStrategyMetric(runs, 'traffic', state => calculateMetrics(state).serviceLevel) >=
    averageStrategyMetric(runs, 'self_selection', state => calculateMetrics(state).serviceLevel) + 10);
  assert.ok(averageStrategyMetric(runs, 'traffic', state => calculateMetrics(state).missedSla) <
    averageStrategyMetric(runs, 'self_selection', state => calculateMetrics(state).missedSla));
  assert.ok(averageStrategyMetric(runs, 'traffic', state => calculateMetrics(state).p95DeliveryTime) <
    averageStrategyMetric(runs, 'self_selection', state => calculateMetrics(state).p95DeliveryTime));
});

test('two hours of medium demand leave a realistic queue with the stable seed', () => {
  const result = runExperiment({
    seed: 90210,
    courierCount: 6,
    grid: { columns: 15, rows: 6 },
    depots: [{ x: 1, y: 1 }, { x: 13, y: 1 }, { x: 2, y: 4 }, { x: 12, y: 4 }],
    demandDelay: DEFAULT_DEMAND_DELAY_SECONDS,
    durationSeconds: 7200,
    stepMilliseconds: 2000,
    algorithms: ['self_selection']
  })[0];

  assert.ok(result.delivered > 0 && result.delivered < 30);
  assert.ok(result.requests.length > 0);
});

test('self-selection uses a meaningful priority bonus and blended traffic cost', () => {
  const baseline = runExperiment({
    ...scenario,
    courierCount: 6,
    demandDelay: 17,
    durationSeconds: 3600,
    stepMilliseconds: 2000,
    selfSelectionTrafficWeight: 0,
    selfSelectionBonus: 0,
    algorithms: ['self_selection']
  })[0];
  const balanced = runExperiment({
    ...scenario,
    courierCount: 6,
    demandDelay: 17,
    durationSeconds: 3600,
    stepMilliseconds: 2000,
    algorithms: ['self_selection']
  })[0];

  assert.notDeepEqual(
    balanced.completedRequests.map(request => request.id),
    baseline.completedRequests.map(request => request.id)
  );
  assert.equal(balanced.selfSelectionTrafficWeight, 2);
  assert.equal(balanced.selfSelectionBonus, 6);
});

test('high demand creates backlog and separates dispatch strategies', () => {
  const options = {
    ...scenario,
    courierCount: 6,
    demandDelay: 60,
    durationSeconds: 3600,
    algorithms: ['first_available', 'independent', 'self_selection', 'traffic']
  };
  const results = runExperiment(options);
  const requested = generateScenarioEvents(options).length;

  assert.equal(requested, 60);
  assert.ok(results.some(result => result.delivered < requested));
  assert.ok(new Set(results.map(result => result.delivered)).size > 1);
});

test('traffic dispatch finds the best courier-request pairing for the full idle fleet', () => {
  const state = createSimulationState({
    seed: 42,
    algorithm: 'traffic',
    courierCount: 2,
    grid: { columns: 5, rows: 1 },
    depots: [{ x: 0, y: 0 }, { x: 4, y: 0 }],
    scenarioEvents: [
      {
        at: 0.05,
        pickup: { x: 1, y: 0 },
        destination: { x: 2, y: 0 },
        priority: 3,
        pickupWaitSeconds: 0,
        dropoffServiceSeconds: 0
      },
      {
        at: 0.05,
        pickup: { x: 0, y: 0 },
        destination: { x: 1, y: 0 },
        priority: 1,
        pickupWaitSeconds: 0,
        dropoffServiceSeconds: 0
      }
    ]
  });

  advanceSimulation(state, 100);

  assert.equal(state.requests[0].assigned, 1);
  assert.equal(state.requests[1].assigned, 0);
});

test('first available dispatches to the first idle courier while nearest uses distance', () => {
  const assignedCourier = algorithm => {
    const state = createSimulationState({
      seed: 42,
      algorithm,
      courierCount: 3,
      grid: { columns: 5, rows: 4 },
      depots: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 3 }],
      scenarioEvents: [{
        at: 0.05,
        pickup: { x: 2, y: 3 },
        destination: { x: 3, y: 3 },
        priority: 2,
        pickupWaitSeconds: 0,
        dropoffServiceSeconds: 0
      }]
    });
    advanceSimulation(state, 100);
    return state.couriers.find(courier => courier.request).id;
  };

  assert.equal(assignedCourier('first_available'), 0);
  assert.equal(assignedCourier('nearest'), 2);
});

test('multi-seed experiments preserve seed boundaries and engine version', () => {
  const runs = runMultiSeedExperiment({
    seeds: [42, 43],
    courierCount: 3,
    grid: { columns: 5, rows: 4 },
    depots: [{ x: 0, y: 0 }, { x: 4, y: 0 }],
    demandDelay: 17,
    durationSeconds: 30,
    algorithms: ['nearest', 'traffic']
  });

  assert.deepEqual(runs.map(run => run.seed), [42, 43]);
  assert.ok(runs.every(run => run.engineVersion.length > 0));
  assert.ok(runs.every(run => run.states.length === 2));
  assert.ok(runs.every(run => run.states.every(state => state.seed === run.seed)));
});
