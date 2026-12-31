import {
  buildGridGraph,
  GRID_EDGE_DISTANCE_KM,
  getEdge,
  getEffectiveTraffic,
  recomputeEdgeWeights,
  shortestPath,
  orderRequests
} from './dispatch-logic.js?v=20261230-8';

export const DEFAULT_DEMAND_DELAY_SECONDS = 180;
export const FREE_FLOW_SPEED_KMH = 25;
export const DEFAULT_SERVICE_TARGET_SECONDS = 1800;
export const SIMULATION_STEP_MILLISECONDS = 2000;
export const SIMULATION_ENGINE_VERSION = '20261230-11';
export const PICKUP_WAIT_MIN_SECONDS = 120;
export const PICKUP_WAIT_MAX_SECONDS = 300;
export const DROPOFF_SERVICE_MIN_SECONDS = 45;
export const DROPOFF_SERVICE_MAX_SECONDS = 120;
const TRAFFIC_CHANGE_INTERVAL_SECONDS = 60;
const TRAFFIC_RESPONSE_SECONDS = 18;
const TRAFFIC_DELAY_PER_INDEX = 0.45;
const FREE_FLOW_EDGE_SECONDS = (GRID_EDGE_DISTANCE_KM / FREE_FLOW_SPEED_KMH) * 3600;
const DEFAULT_NAMES = ['Maya', 'Leo', 'Nora', 'Sam', 'Iris', 'Alex', 'Zoe', 'Noah', 'Lina', 'Kai'];
const DEFAULT_COLORS = ['#e5684c', '#f09b52', '#c94f59'];

export function createRandom(seed) {
  let value;
  if (typeof seed === 'bigint') {
    value = seed & 0xffffffffffffffffn;
  } else if (typeof seed === 'number' && Number.isFinite(seed)) {
    value = BigInt(Math.trunc(seed)) & 0xffffffffffffffffn;
  } else if (typeof seed === 'string' && /^-?\d+$/.test(seed)) {
    value = BigInt(seed) & 0xffffffffffffffffn;
  } else {
    value = 90210n;
  }

  return () => {
    value = (value + 0x9e3779b97f4a7c15n) & 0xffffffffffffffffn;
    let mixed = value;
    mixed = ((mixed ^ (mixed >> 30n)) * 0xbf58476d1ce4e5b9n) & 0xffffffffffffffffn;
    mixed = ((mixed ^ (mixed >> 27n)) * 0x94d049bb133111ebn) & 0xffffffffffffffffn;
    mixed ^= mixed >> 31n;
    const scaled = Number(mixed >> 11n);
    return scaled / Number(1n << 53n);
  };
}

function randomStation(random, grid, exclude) {
  let station;
  do {
    station = {
      x: Math.floor(random() * grid.columns),
      y: Math.floor(random() * grid.rows)
    };
  } while (exclude && station.x === exclude.x && station.y === exclude.y);
  return station;
}

function randomCentralStation(random, grid) {
  const centerX = (grid.columns - 1) / 2;
  const centerY = (grid.rows - 1) / 2;
  const spreadX = Math.max(1, Math.round(grid.columns * 0.2));
  const spreadY = Math.max(1, Math.round(grid.rows * 0.2));
  return {
    x: Math.max(0, Math.min(grid.columns - 1, Math.round(centerX + (random() * 2 - 1) * spreadX))),
    y: Math.max(0, Math.min(grid.rows - 1, Math.round(centerY + (random() * 2 - 1) * spreadY)))
  };
}

function roadDistance(graph, from, to) {
  const route = roadRoute(graph, from, to);
  return routeDistance(route);
}

function roadRoute(graph, from, to) {
  return shortestPath(graph, from, to, edge => edge.distanceKm ?? GRID_EDGE_DISTANCE_KM);
}

function streetDistance(graph, from, to) {
  return roadDistance(graph, from, to);
}

function trafficAwareRoute(graph, from, to) {
  return shortestPath(graph, from, to, edge => edgeTravelTimeSeconds(edge));
}

function trafficSlowdown(edge) {
  const traffic = getEffectiveTraffic(edge);
  return 1 + (Math.max(0, traffic - 0.2) * TRAFFIC_DELAY_PER_INDEX);
}

export function edgeTravelTimeSeconds(edge) {
  const distanceKm = edge?.distanceKm ?? GRID_EDGE_DISTANCE_KM;
  return (distanceKm / FREE_FLOW_SPEED_KMH) * 3600 * trafficSlowdown(edge);
}

function courierRoute(state, from, to) {
  if (state.algorithm === 'traffic') {
    return trafficAwareRoute(state.graph, from, to);
  }
  return roadRoute(state.graph, from, to);
}

function routeDistance(route) {
  return route.slice(1).reduce((total, node, index) => {
    const previous = route[index];
    return total + Math.hypot(node.x - previous.x, node.y - previous.y) *
      GRID_EDGE_DISTANCE_KM;
  }, 0);
}

function trafficWeightedDistance(graph, from, to) {
  const route = trafficAwareRoute(graph, from, to);
  return route.slice(1).reduce((total, node, index) => {
    const edge = getEdge(graph, route[index], node);
    return total + (edgeTravelTimeSeconds(edge) / FREE_FLOW_EDGE_SECONDS) * GRID_EDGE_DISTANCE_KM;
  }, 0);
}

function selfSelectionCost(state, courier, request) {
  const distance = streetDistance(state.graph, courier, request.pickup);
  const trafficDistance = trafficWeightedDistance(state.graph, courier, request.pickup);
  return distance + state.selfSelectionTrafficWeight * (trafficDistance - distance);
}

export function travelTime(graph, from, to) {
  const route = trafficAwareRoute(graph, from, to);
  return route.reduce((total, node, index) => {
    if (index === 0) return total;
    const edge = getEdge(graph, route[index - 1], node);
    return total + edgeTravelTimeSeconds(edge);
  }, 0);
}

function randomInRange(random, minimum, maximum) {
  return minimum + (random() * (maximum - minimum));
}

function randomServiceTimes(random) {
  return {
    pickupWaitSeconds: randomInRange(random, PICKUP_WAIT_MIN_SECONDS, PICKUP_WAIT_MAX_SECONDS),
    dropoffServiceSeconds: randomInRange(random, DROPOFF_SERVICE_MIN_SECONDS, DROPOFF_SERVICE_MAX_SECONDS)
  };
}

function createRequest(
  random,
  state,
  pickup,
  destination,
  colors,
  priority,
  pickupWaitSeconds,
  dropoffServiceSeconds,
  createdAt
) {
  const generatedServices =
    pickupWaitSeconds === undefined || dropoffServiceSeconds === undefined
      ? randomServiceTimes(random)
      : null;
  return {
    id: `${state.seed}-${state.nextRequestId++}`,
    pickup: { ...pickup },
    destination: { ...destination },
    priority: priority ?? (1 + Math.floor(random() * 3)),
    pickupWaitSeconds: pickupWaitSeconds ?? generatedServices.pickupWaitSeconds,
    dropoffServiceSeconds: dropoffServiceSeconds ?? generatedServices.dropoffServiceSeconds,
    age: 0,
    createdAt: createdAt ?? state.elapsed,
    color: colors[Math.floor(random() * colors.length)]
  };
}

function updateCourierRating(state, courier, request) {
  const pickupTime = request.pickedUpAt - request.createdAt;
  const deliveryTime = request.deliveredAt - request.pickedUpAt;
  const totalTime = request.deliveredAt - request.createdAt;
  const serviceTarget = Math.max(1, state.serviceTargetSeconds);
  const efficiencyPenalty = Math.min(totalTime / serviceTarget, 1) * 0.25;
  const delayPenalty = 2 * Math.max(0, totalTime - serviceTarget) / serviceTarget;
  const orderRating = Math.max(1, Math.min(5, 5 - efficiencyPenalty - delayPenalty));
  const completed = courier.profile.completedOrders;

  courier.profile.rating = ((courier.profile.rating * completed) + orderRating) / (completed + 1);
  courier.profile.completedOrders += 1;
  courier.profile.totalPickupTime += pickupTime;
  courier.profile.totalDeliveryTime += deliveryTime;
  courier.profile.completedDistance += request.actualDistance;
  state.totalCompletedDistance += request.actualDistance;
  state.totalRating += orderRating;
  state.deliveryTimes.push(totalTime);
  if (totalTime <= state.serviceTargetSeconds) state.onTimeDeliveries += 1;
}

function chooseCourier(state, request, available) {
  const score = (courier) => {
    if (state.algorithm === 'first_available') return courier.id;
    if (
      (state.algorithm === 'self_selection' || state.algorithm === 'traffic') &&
      courier.id === request.selectedCourierId
    ) return -1;
    if (state.algorithm === 'traffic') return travelTime(state.graph, courier, request.pickup);
    return streetDistance(state.graph, courier, request.pickup);
  };

  return [...available].sort((a, b) => score(a) - score(b) || a.id - b.id)[0];
}

function trafficAssignmentUtility(state, courier, request) {
  const pickupEta = travelTime(state.graph, courier, request.pickup);
  const deliveryEta = travelTime(state.graph, request.pickup, request.destination);
  const completionEta = pickupEta + request.pickupWaitSeconds +
    deliveryEta + request.dropoffServiceSeconds;
  const ageBonus = Math.min(state.elapsed - request.createdAt, state.serviceTargetSeconds) * 0.2;
  const priorityBonus = (request.priority - 1) * 120;
  return ageBonus + priorityBonus - completionEta;
}

function assignRequests(state) {
  const available = state.couriers.filter(courier => courier.status === 'idle');
  let queued = orderRequests(
    state.requests.filter(request => request.assigned == null),
    state.algorithm
  );
  if (state.algorithm === 'self_selection' || state.algorithm === 'traffic') {
    const matches = [];
    const candidates = [...available];
    while (candidates.length > 0 && queued.length > 0) {
      let bestChoice;
      candidates.forEach(courier => queued.forEach(request => {
        const utility = state.algorithm === 'traffic'
          ? trafficAssignmentUtility(state, courier, request)
          : (request.priority * state.selfSelectionBonus) -
            selfSelectionCost(state, courier, request);
        if (!bestChoice || utility > bestChoice.utility ||
          (utility === bestChoice.utility && request.createdAt < bestChoice.request.createdAt)) {
          bestChoice = { courier, request, utility };
        }
      }));
      matches.push(bestChoice);
      bestChoice.request.selectedCourierId = bestChoice.courier.id;
      candidates.splice(candidates.indexOf(bestChoice.courier), 1);
      queued = queued.filter(request => request !== bestChoice.request);
    }
    queued = matches.map(match => match.request);
  }

  queued.forEach(request => {
    const courier = chooseCourier(state, request, available);
    if (!courier) return;

    request.assigned = courier.id;
    request.assignedAt = state.elapsed;
    const plannedRoute = state.algorithm === 'first_available' || state.algorithm === 'traffic';
    const pickupRoute = plannedRoute
      ? courierRoute(state, courier, request.pickup)
      : null;
    const deliveryRoute = plannedRoute
      ? courierRoute(state, request.pickup, request.destination)
      : null;
    request.plannedDistanceKm = plannedRoute
      ? routeDistance(pickupRoute) + routeDistance(deliveryRoute)
      : roadDistance(state.graph, courier, request.pickup) +
        roadDistance(state.graph, request.pickup, request.destination);
    request.actualDistance = 0;
    state.totalAssignedDistance += request.plannedDistanceKm;
    const delayedAcceptance = state.algorithm === 'independent' || state.algorithm === 'self_selection';
    courier.status = delayedAcceptance ? 'accepting' : 'to-pickup';
    courier.acceptanceRemaining = delayedAcceptance
      ? state.algorithm === 'self_selection'
        ? state.selfSelectionAcceptanceDelaySeconds
        : state.acceptanceDelaySeconds
      : 0;
    courier.request = request;
    courier.route = pickupRoute ? pickupRoute.slice(1) : [];
    courier.deliveryRoute = deliveryRoute ? deliveryRoute.slice(1) : null;
    available.splice(available.indexOf(courier), 1);
  });
}

function setCourierRoute(state, courier, target) {
  const start = { x: Math.round(courier.x), y: Math.round(courier.y) };
  const route = courierRoute(state, start, target);
  courier.route = route.length > 1 ? route.slice(1) : [];
}

function completeCourierPhase(state, courier, phaseElapsed = state.elapsed) {
  if (courier.status === 'to-pickup') {
    courier.status = 'at-pickup';
    courier.serviceRemaining = courier.request.pickupWaitSeconds;
    return;
  }
  if (courier.status === 'delivering') {
    courier.status = 'at-dropoff';
    courier.serviceRemaining = courier.request.dropoffServiceSeconds;
    return;
  }

  courier.request.deliveredAt = phaseElapsed;
  updateCourierRating(state, courier, courier.request);
  state.delivered += 1;
  state.completedRequests.push(courier.request);
  state.requests = state.requests.filter(request => request !== courier.request);
  courier.request = null;
  courier.status = 'idle';
  courier.route = [];
  courier.deliveryRoute = null;
  courier.routeNeedsReplan = false;
  courier.serviceRemaining = 0;
}

function beginDeliveryPhase(state, courier, phaseElapsed) {
  courier.request.pickedUpAt = phaseElapsed;
  courier.status = 'delivering';
  if (state.algorithm === 'traffic') {
    setCourierRoute(state, courier, courier.request.destination);
    courier.deliveryRoute = null;
  } else if (courier.deliveryRoute !== null) {
    courier.route = courier.deliveryRoute;
    courier.deliveryRoute = null;
  } else {
    setCourierRoute(state, courier, courier.request.destination);
  }
}

function moveCourier(state, courier, deltaSeconds) {
  if (!courier.request) return;
  let remainingSeconds = deltaSeconds;
  if (courier.status === 'accepting') {
    if (courier.acceptanceRemaining >= remainingSeconds) {
      courier.acceptanceRemaining -= remainingSeconds;
      return;
    }
    remainingSeconds -= courier.acceptanceRemaining;
    courier.acceptanceRemaining = 0;
    courier.status = 'to-pickup';
    setCourierRoute(state, courier, courier.request.pickup);
  }

  while (remainingSeconds > 0 && courier.request) {
    if (courier.status === 'at-pickup' || courier.status === 'at-dropoff') {
      const serviceElapsed = Math.min(remainingSeconds, courier.serviceRemaining);
      courier.serviceRemaining -= serviceElapsed;
      remainingSeconds -= serviceElapsed;
      if (courier.serviceRemaining > 0) return;

      const phaseElapsed = state.elapsed - remainingSeconds;
      if (courier.status === 'at-pickup') {
        beginDeliveryPhase(state, courier, phaseElapsed);
      } else {
        completeCourierPhase(state, courier, phaseElapsed);
      }
      continue;
    }

    const target = courier.status === 'to-pickup'
      ? courier.request.pickup
      : courier.request.destination;

    if (courier.route.length === 0) setCourierRoute(state, courier, target);
    if (courier.route.length === 0) {
      completeCourierPhase(state, courier, state.elapsed - remainingSeconds);
      continue;
    }

    const next = courier.route[0];
    const dx = next.x - courier.x;
    const dy = next.y - courier.y;
    const segmentLength = Math.hypot(dx, dy);
    const edgeStart = {
      x: next.x - Math.sign(dx),
      y: next.y - Math.sign(dy)
    };
    const edge = getEdge(state.graph, edgeStart, next);
    const secondsPerEdge = edgeTravelTimeSeconds(edge);
    const edgeLength = Math.hypot(next.x - edgeStart.x, next.y - edgeStart.y);
    const speed = edgeLength / secondsPerEdge;
    const secondsToNext = segmentLength / speed;

    if (secondsToNext > remainingSeconds) {
      const distance = speed * remainingSeconds;
      courier.x += (dx / segmentLength) * distance;
      courier.y += (dy / segmentLength) * distance;
      courier.request.actualDistance += distance * GRID_EDGE_DISTANCE_KM;
      return;
    }

    courier.x = next.x;
    courier.y = next.y;
    courier.request.actualDistance += segmentLength * GRID_EDGE_DISTANCE_KM;
    courier.route.shift();
    remainingSeconds -= secondsToNext;
    if (courier.route.length === 0) {
      completeCourierPhase(state, courier, state.elapsed - remainingSeconds);
    } else if (courier.routeNeedsReplan) {
      courier.routeNeedsReplan = false;
      setCourierRoute(state, courier, target);
    }
  }
}

function updateTraffic(state, deltaSeconds) {
  const segment = Math.floor(state.elapsed / TRAFFIC_CHANGE_INTERVAL_SECONDS);
  const changed = segment !== state.trafficSegment;
  if (changed) {
    const targets = new Map();
    const hotspots = [
      randomCentralStation(state.trafficRandom, state.grid),
      randomCentralStation(state.trafficRandom, state.grid),
      randomCentralStation(state.trafficRandom, state.grid),
      randomStation(state.trafficRandom, state.grid)
    ];
    state.graph.nodes.forEach(node => {
      (state.graph.adjacency.get(node.key) ?? []).forEach(edge => {
        const from = node.key;
        const to = `${edge.x},${edge.y}`;
        const key = [from, to].sort().join('|');
        if (targets.has(key)) return;
        const midpoint = { x: (node.x + edge.x) / 2, y: (node.y + edge.y) / 2 };
        const hotspotDistance = Math.min(...hotspots.map(hotspot =>
          Math.abs(midpoint.x - hotspot.x) + Math.abs(midpoint.y - hotspot.y)
        ));
        const targetTraffic = hotspotDistance <= 1.5
          ? 0.68 + state.trafficRandom() * 0.4 + (edge.congestion >= 1 ? 0.25 : 0)
          : hotspotDistance <= 3
            ? 0.34 + state.trafficRandom() * 0.25
            : 0;
        targets.set(key, targetTraffic);
      });
    });
    state.trafficTargets = targets;
    state.trafficSegment = segment;
  }

  const response = 1 - Math.exp(-deltaSeconds / TRAFFIC_RESPONSE_SECONDS);
  state.graph.nodes.forEach(node => {
    const neighbors = state.graph.adjacency.get(node.key) ?? [];
    neighbors.forEach(edge => {
      const from = node.key;
      const to = `${edge.x},${edge.y}`;
      const key = [from, to].sort().join('|');
      const targetTraffic = state.trafficTargets.get(key) ?? 0;
      edge.traffic += (targetTraffic - edge.traffic) * response;
    });
  });
  recomputeEdgeWeights(state.graph);
  return changed;
}

export function createSimulationState(options = {}) {
  const grid = options.grid ?? { columns: 15, rows: 6 };
  const layout = options.layout ?? 'grid';
  const depots = options.depots ?? [{ x: 1, y: 1 }, { x: 13, y: 1 }, { x: 2, y: 4 }, { x: 12, y: 4 }];
  const courierCount = Math.max(0, Number(options.courierCount ?? 6));
  const seed = options.seed === undefined || options.seed === null || options.seed === ''
    ? 90210
    : options.seed;
  const normalizedSeed = typeof seed === 'bigint'
    ? seed
    : typeof seed === 'string' && /^-?\d+$/.test(seed)
      ? BigInt(seed)
      : BigInt(Math.trunc(Number(seed)));

  return {
    running: false,
    elapsed: 0,
    delivered: 0,
    totalAssignedDistance: 0,
    totalCompletedDistance: 0,
    totalRating: 0,
    onTimeDeliveries: 0,
    deliveryTimes: [],
    completedRequests: [],
    seed,
    random: createRandom(seed),
    trafficRandom: createRandom(normalizedSeed ^ 0x9e3779b97f4a7c15n),
    trafficSegment: -1,
    trafficTargets: new Map(),
    graph: buildGridGraph({ ...grid, layout }),
    requests: [],
    nextRequestId: 0,
    algorithm: options.algorithm ?? 'nearest',
    demandDelay: options.demandDelay ?? DEFAULT_DEMAND_DELAY_SECONDS,
    acceptanceDelaySeconds: options.acceptanceDelaySeconds ?? 20,
    selfSelectionBonus: options.selfSelectionBonus ?? 6,
    selfSelectionTrafficWeight: options.selfSelectionTrafficWeight ?? 2,
    selfSelectionAcceptanceDelaySeconds: options.selfSelectionAcceptanceDelaySeconds ?? 10,
    serviceTargetSeconds: options.serviceTargetSeconds ?? DEFAULT_SERVICE_TARGET_SECONDS,
    scenarioEvents: options.scenarioEvents ?? null,
    eventIndex: 0,
    depots,
    grid,
    layout,
    requestColors: options.requestColors ?? DEFAULT_COLORS,
    couriers: Array.from({ length: courierCount }, (_, index) => ({
      id: index,
      x: depots[index % depots.length]?.x ?? 0,
      y: depots[index % depots.length]?.y ?? 0,
      home: { ...(depots[index % depots.length] ?? { x: 0, y: 0 }) },
      status: 'idle',
      acceptanceRemaining: 0,
      serviceRemaining: 0,
      request: null,
      route: [],
      deliveryRoute: null,
      routeNeedsReplan: false,
      profile: {
        name: options.courierNames?.[index % options.courierNames.length] ??
          DEFAULT_NAMES[index % DEFAULT_NAMES.length],
        completedOrders: 0,
        totalPickupTime: 0,
        totalDeliveryTime: 0,
        completedDistance: 0,
        busyTime: 0,
        rating: 5.0
      }
    }))
  };
}

export function addSimulationRequest(state, pickup, destination) {
  const target = destination ?? randomStation(state.random, state.grid, pickup);
  const request = createRequest(state.random, state, pickup, target, state.requestColors);
  state.requests.push(request);
  assignRequests(state);
  return request;
}

function spawnScheduledRequests(state, previousElapsed) {
  if (state.scenarioEvents) {
    while (
      state.eventIndex < state.scenarioEvents.length &&
      state.scenarioEvents[state.eventIndex].at <= state.elapsed
    ) {
      const event = state.scenarioEvents[state.eventIndex++];
      state.requests.push(createRequest(
        state.random,
        state,
        event.pickup,
        event.destination,
        state.requestColors,
        event.priority,
        event.pickupWaitSeconds,
        event.dropoffServiceSeconds,
        event.at
      ));
    }
    return;
  }

  const previousBucket = Math.floor(previousElapsed / state.demandDelay);
  const currentBucket = Math.floor(state.elapsed / state.demandDelay);
  for (let bucket = previousBucket + 1; bucket <= currentBucket; bucket += 1) {
    if (state.requests.length <= 10) addSimulationRequest(
      state,
      randomStation(state.random, state.grid)
    );
  }
}

export function advanceSimulation(state, deltaMilliseconds) {
  const deltaSeconds = Math.max(0, Number(deltaMilliseconds) / 1000);
  const previousElapsed = state.elapsed;
  state.elapsed += deltaSeconds;
  const trafficChanged = updateTraffic(state, deltaSeconds);
  if (trafficChanged && state.algorithm === 'traffic') {
    state.couriers.forEach(courier => {
      if (courier.request) courier.routeNeedsReplan = true;
    });
  }
  spawnScheduledRequests(state, previousElapsed);
  state.requests.forEach(request => { request.age += deltaSeconds; });

  state.couriers.forEach(courier => {
    if (courier.status === 'idle') return;
    courier.profile.busyTime += deltaSeconds;
    moveCourier(state, courier, deltaSeconds);
  });
  assignRequests(state);
  return state;
}

export function generateScenarioEvents(options = {}) {
  const random = createRandom(options.seed ?? 90210);
  const grid = options.grid ?? { columns: 15, rows: 6 };
  const durationSeconds = options.durationSeconds ?? 180;
  const demandDelay = options.demandDelay ?? DEFAULT_DEMAND_DELAY_SECONDS;
  const events = [];

  const intervalCount = Math.floor(durationSeconds / demandDelay);
  for (let index = 0; index < intervalCount; index += 1) {
    const at = (index + random()) * demandDelay;
    const pickup = randomStation(random, grid);
    const serviceTimes = randomServiceTimes(random);
    events.push({
      at: Number(at.toFixed(6)),
      pickup,
      destination: randomStation(random, grid, pickup),
      priority: 1 + Math.floor(random() * 3),
      ...serviceTimes
    });
  }
  return events;
}

export function runExperiment(options = {}) {
  const durationSeconds = options.durationSeconds ?? 180;
  const stepMilliseconds = options.stepMilliseconds ?? 100;
  const events = options.scenarioEvents ?? generateScenarioEvents(options);
  const algorithms = options.algorithms ?? ['first_available', 'independent', 'self_selection', 'traffic'];

  return algorithms.map(algorithm => {
    const state = createSimulationState({
      ...options,
      algorithm,
      scenarioEvents: events,
      demandDelay: options.demandDelay ?? DEFAULT_DEMAND_DELAY_SECONDS
    });
    for (let elapsed = 0; elapsed < durationSeconds * 1000; elapsed += stepMilliseconds) {
      advanceSimulation(state, stepMilliseconds);
    }
    return state;
  });
}

export function runMultiSeedExperiment(options = {}) {
  const seeds = options.seeds ?? [options.seed ?? 90210];
  if (!Array.isArray(seeds) || seeds.length === 0) {
    throw new Error('At least one experiment seed is required');
  }

  return seeds.map(seed => ({
    seed,
    engineVersion: SIMULATION_ENGINE_VERSION,
    states: runExperiment({
      ...options,
      seed,
      scenarioEvents: null
    })
  }));
}
