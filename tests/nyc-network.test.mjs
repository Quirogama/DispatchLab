import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  buildRoadNetworkGraph,
  getEdge,
  getEffectiveTraffic,
  nodeDistance,
  shortestPath,
  toNodeKey
} from '../src/main/resources/static/dispatch-logic.js';
import {
  advanceSimulation,
  createSimulationState,
  generateScenarioEvents
} from '../src/main/resources/static/simulation-engine.js';

const network = JSON.parse(await readFile(
  new URL('../src/main/resources/static/data/manhattan-midtown-bicycle-network.json', import.meta.url),
  'utf8'
));
const speedProfile = JSON.parse(await readFile(
  new URL('../src/main/resources/static/data/manhattan-citibike-speed-profile.json', import.meta.url),
  'utf8'
));
const trafficProfile = JSON.parse(await readFile(
  new URL('../src/main/resources/static/data/manhattan-dot-traffic-profile.json', import.meta.url),
  'utf8'
));

test('the committed Midtown bike graph routes food locations from a depot', () => {
  const graph = buildRoadNetworkGraph(network, speedProfile);
  const start = graph.depotNodes[0];
  const destination = graph.requestLocations[0].node;
  const route = shortestPath(graph, start, destination, edge => edge.distanceKm);

  assert.equal(graph.kind, 'osm-bike');
  assert.equal(network.source.attribution, '© OpenStreetMap contributors');
  assert.ok(graph.nodes.length > 1000);
  assert.ok(graph.requestLocations.length > 0);
  assert.ok(graph.simulationNodes.length < graph.nodes.length);
  const expectedViewportBounds = graph.simulationNodes.reduce((bounds, node) => ({
    minX: Math.min(bounds.minX, node.x),
    maxX: Math.max(bounds.maxX, node.x),
    minY: Math.min(bounds.minY, node.y),
    maxY: Math.max(bounds.maxY, node.y)
  }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
  assert.deepEqual(graph.viewportBounds, expectedViewportBounds);
  assert.ok(
    graph.viewportBounds.maxY - graph.viewportBounds.minY <
    graph.bounds.maxY - graph.bounds.minY
  );
  assert.ok(graph.depotNodes.every(node => network.simulationNodeKeys.includes(node.key)));
  assert.ok(route.length > 1);
  assert.equal(toNodeKey(route[0]), toNodeKey(start));
  assert.equal(toNodeKey(route.at(-1)), toNodeKey(destination));
  route.slice(1).forEach((node, index) => {
    assert.ok(getEdge(graph, route[index], node));
  });
  assert.ok(nodeDistance(graph, start, destination) > 0);

  const demandEvents = generateScenarioEvents({
    graph,
    seed: 90210,
    durationSeconds: 360,
    demandDelay: 180
  });
  const foodKeys = new Set(network.requestLocations.map(location => location.key));
  const cityAreaKeys = new Set(network.simulationNodeKeys);
  assert.equal(demandEvents.length, 2);
  demandEvents.forEach(event => {
    assert.ok(foodKeys.has(event.pickup.key));
    assert.ok(cityAreaKeys.has(event.destination.key));
  });
});

test('Citi Bike profile contains ordered hourly e-bike mobility estimates', () => {
  assert.equal(speedProfile.source.window, '2026-11');
  assert.ok(speedProfile.coverage.routeableTrips > 100000);
  assert.equal(speedProfile.hourly.length, 24);
  speedProfile.hourly.forEach(hour => {
    assert.ok(hour.count > 0);
    assert.ok(hour.p10Kmh <= hour.medianKmh);
    assert.ok(hour.medianKmh <= hour.p90Kmh);
  });
});

test('NYC DOT congestion profile maps observed and prior values to every road segment', () => {
  assert.equal(trafficProfile.source.datasetId, '6a2s-2t65');
  assert.equal(trafficProfile.source.aggregationPeriodSeconds, 900);
  assert.equal(trafficProfile.coverage.totalRoadSegments, trafficProfile.segments.length);
  assert.ok(trafficProfile.coverage.matchedRoadSegments > 0);
  assert.ok(trafficProfile.coverage.unmatchedRoadSegments > 0);

  const graph = buildRoadNetworkGraph(network, speedProfile, trafficProfile);
  const graphSegments = graph.nodes.flatMap(node =>
    graph.adjacency.get(toNodeKey(node))
  );
  const profileByKey = new Map(trafficProfile.segments.map(segment => [segment.key, segment]));
  assert.equal(graphSegments.length, network.edges.length);
  graphSegments.forEach(edge => {
    const profileSegment = profileByKey.get(edge.segmentKey);
    assert.ok(profileSegment);
    assert.equal(edge.congestion, profileSegment.congestion);
    assert.equal(edge.trafficSource, profileSegment.source);
  });
  assert.ok(graphSegments.some(edge => edge.trafficSource === 'nyc_dot'));
  assert.ok(graphSegments.some(edge => edge.trafficSource === 'road_network_prior'));
  assert.ok(graphSegments.some(edge => edge.congestion >= 2));
});

test('NYC DOT congestion profile rejects incomplete or out-of-range segment data', () => {
  assert.throws(() => buildRoadNetworkGraph(network, speedProfile, {
    ...trafficProfile,
    segments: trafficProfile.segments.slice(1)
  }), /cover every physical road segment/);

  const invalidSegments = trafficProfile.segments.map(segment => ({ ...segment }));
  invalidSegments[0].congestion = 9;
  assert.throws(() => buildRoadNetworkGraph(network, speedProfile, {
    ...trafficProfile,
    segments: invalidSegments
  }), /valid sources and congestion values/);
});

test('Manhattan traffic hotspots remain localized and reproducible on the road graph', () => {
  const createState = () => createSimulationState({
    graph: buildRoadNetworkGraph(network, speedProfile, trafficProfile),
    courierCount: 0,
    seed: 412,
    scenarioEvents: []
  });
  const first = createState();
  const replay = createState();
  advanceSimulation(first, 60000);
  advanceSimulation(replay, 60000);

  const trafficBySegment = state => {
    const traffic = new Map();
    state.graph.nodes.forEach(node => {
      state.graph.adjacency.get(toNodeKey(node)).forEach(edge => {
        traffic.set(edge.segmentKey, edge.traffic);
      });
    });
    return traffic;
  };
  const firstTraffic = trafficBySegment(first);
  const replayTraffic = trafficBySegment(replay);
  const activeSegments = [...firstTraffic.values()].filter(traffic => traffic > 0.05);
  assert.ok(activeSegments.length > 0);
  assert.ok(activeSegments.length < firstTraffic.size * 0.8);
  assert.deepEqual([...firstTraffic], [...replayTraffic]);
  first.graph.nodes.forEach(node => {
    first.graph.adjacency.get(toNodeKey(node)).forEach(edge => {
      assert.equal(
        edge.weight,
        edge.distanceKm * (1 + getEffectiveTraffic(edge) * 1.8)
      );
    });
  });
});
