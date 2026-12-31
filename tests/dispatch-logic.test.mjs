import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGridGraph, getEdge, shortestPath, nodeDistance, orderRequests } from '../src/main/resources/static/dispatch-logic.js';

test('buildGridGraph creates street intersections and adjacency', () => {
  const graph = buildGridGraph({ columns: 3, rows: 2 });
  assert.equal(graph.nodes.length, 6);
  assert.ok(graph.adjacency.has('0,0'));
  assert.equal(graph.adjacency.get('0,0').length, 2);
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
