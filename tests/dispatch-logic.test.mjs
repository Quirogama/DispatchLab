import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGridGraph,
  buildRoadNetworkGraph,
  getEdge,
  shortestPath,
  nodeDistance,
  nearestNode,
  orderRequests
} from '../src/main/resources/static/dispatch-logic.js';

test('buildGridGraph creates street intersections and adjacency', () => {
  const graph = buildGridGraph({ columns: 3, rows: 2 });
  assert.equal(graph.nodes.length, 6);
  assert.ok(graph.adjacency.has('0,0'));
  assert.equal(graph.adjacency.get('0,0').length, 2);
});

test('radial layout adds measured diagonal spokes and a ring road', () => {
  const graph = buildGridGraph({ columns: 15, rows: 6, layout: 'radial' });
  const spoke = getEdge(graph, { x: 6, y: 2 }, { x: 7, y: 3 });
  const ring = getEdge(graph, { x: 4, y: 1 }, { x: 5, y: 1 });

  assert.equal(graph.layout, 'radial');
  assert.equal(getEdge(buildGridGraph({ columns: 15, rows: 6 }), { x: 6, y: 2 }, { x: 7, y: 3 }), null);
  assert.equal(spoke.spoke, true);
  assert.ok(Math.abs(spoke.distanceKm - (Math.SQRT2 * 0.5)) < 1e-10);
  assert.equal(ring.ring, true);
  assert.ok(Math.abs(nodeDistance(graph, { x: 6, y: 2 }, { x: 7, y: 3 }) - spoke.distanceKm) < 1e-10);
});

test('river layout leaves only connected marked bridge crossings', () => {
  const graph = buildGridGraph({ columns: 15, rows: 6, layout: 'river' });
  const bridges = new Set([3, 7, 11]);
  const route = shortestPath(
    graph,
    { x: 0, y: 2 },
    { x: 14, y: 3 },
    edge => edge.distanceKm
  );
  const crossing = route.slice(1).find((node, index) =>
    (route[index].y === 2 && node.y === 3) ||
    (route[index].y === 3 && node.y === 2)
  );

  assert.equal(getEdge(graph, { x: 0, y: 2 }, { x: 0, y: 3 }), null);
  bridges.forEach(x => {
    assert.equal(getEdge(graph, { x, y: 2 }, { x, y: 3 }).bridge, true);
  });
  assert.ok(crossing);
  assert.ok(bridges.has(crossing.x));
});

test('buildGridGraph rejects unknown city layouts', () => {
  assert.throws(() => buildGridGraph({ layout: 'coastal' }), /Unsupported city layout/);
});

test('road network graphs preserve directed bicycle edges and physical distances', () => {
  const graph = buildRoadNetworkGraph({
    layout: 'manhattan_midtown_bicycle',
    bounds: { minX: 0, maxX: 0.3, minY: 0, maxY: 0.1 },
    nodes: [
      { key: 'a', x: 0, y: 0 },
      { key: 'b', x: 0.1, y: 0 },
      { key: 'c', x: 0.3, y: 0 }
    ],
    edges: [
      { from: 'a', to: 'b', distanceKm: 0.12, highway: 'secondary' },
      { from: 'b', to: 'c', distanceKm: 0.24, highway: 'cycleway' }
    ],
    depotNodeKeys: ['a'],
    requestLocations: [{ key: 'b', kind: 'restaurant', weight: 1 }]
  });

  assert.equal(graph.kind, 'osm-bike');
  assert.equal(getEdge(graph, { key: 'a' }, { key: 'b' }).distanceKm, 0.12);
  assert.equal(getEdge(graph, { key: 'b' }, { key: 'a' }), null);
  assert.deepEqual(shortestPath(graph, { key: 'a' }, { key: 'c' }).map(node => node.key), ['a', 'b', 'c']);
  assert.equal(nodeDistance(graph, { key: 'a' }, { key: 'c' }), 0.36);
  assert.equal(nearestNode(graph, { x: 0.11, y: 0 }).key, 'b');
  assert.equal(graph.depotNodes[0].key, 'a');
  assert.equal(graph.requestLocations[0].node.key, 'b');
});

test('road network graph rejects malformed directed edges', () => {
  assert.throws(() => buildRoadNetworkGraph({
    layout: 'test-road',
    bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1 },
    nodes: [{ key: 'a', x: 0, y: 0 }],
    edges: [{ from: 'a', to: 'missing', distanceKm: 1 }],
    depotNodeKeys: ['a']
  }), /known nodes with positive distances/);
});

test('city-center roads have heavier base congestion than outlying roads', () => {
  const graph = buildGridGraph({ columns: 15, rows: 6 });
  const center = getEdge(graph, { x: 7, y: 2 }, { x: 7, y: 3 });
  const innerRing = getEdge(graph, { x: 4, y: 2 }, { x: 5, y: 2 });
  const outskirts = getEdge(graph, { x: 0, y: 0 }, { x: 1, y: 0 });

  assert.ok(center.congestion > innerRing.congestion);
  assert.ok(innerRing.congestion > outskirts.congestion);
  assert.ok(center.congestion > 1);
  assert.ok(outskirts.congestion < 0.3);
});

test('shortestPath finds the route through street edges', () => {
  const graph = buildGridGraph({ columns: 3, rows: 2 });
  const route = shortestPath(graph, { x: 0, y: 0 }, { x: 2, y: 1 });
  assert.deepEqual(route.map(node => `${node.x},${node.y}`), ['0,0', '0,1', '1,1', '2,1']);
});

test('nodeDistance returns physical shortest-path distance in kilometers', () => {
  const graph = buildGridGraph({ columns: 3, rows: 2 });
  assert.equal(nodeDistance(graph, { x: 0, y: 0 }, { x: 2, y: 0 }), 1);
  assert.equal(nodeDistance(graph, { x: 0, y: 0 }, { x: 2, y: 1 }), 1.5);
});

test('request ordering keeps FIFO policies fair and prioritizes urgent work', () => {
  const requests = [
    { id: 'first', createdAt: 1, priority: 1 },
    { id: 'second', createdAt: 2, priority: 3 },
    { id: 'third', createdAt: 3, priority: 2 }
  ];

  assert.deepEqual(orderRequests(requests, 'nearest').map(request => request.id), ['first', 'second', 'third']);
  assert.deepEqual(orderRequests(requests, 'traffic').map(request => request.id), ['first', 'second', 'third']);
  assert.deepEqual(orderRequests(requests, 'priority').map(request => request.id), ['second', 'third', 'first']);
  assert.deepEqual(requests.map(request => request.id), ['first', 'second', 'third']);
});
