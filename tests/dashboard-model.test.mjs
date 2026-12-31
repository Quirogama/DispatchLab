import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeDashboardSnapshot,
  availableDashboardViews,
  findDashboardResult
} from '../src/main/resources/static/dashboard-model.js';

const result = (algorithm, overrides = {}) => ({
  algorithm,
  seed: 90210,
  couriers: 6,
  delivered: 12,
  waiting: 2,
  pending: 4,
  assigned: 14,
  averageDistance: 8.5,
  plannedAverageDistance: 8.9,
  averagePickupTime: 12.2,
  p95DeliveryTime: 75,
  serviceLevel: 91,
  utilization: 64,
  rating: 4.7,
  ...overrides
});

test('only explicitly grouped same-scenario results enable collective view', () => {
  const snapshot = normalizeDashboardSnapshot({
    mode: 'collective',
    seed: 90210,
    courierCount: 6,
    durationSeconds: 3600,
    results: [result('nearest'), result('traffic')]
  });

  assert.deepEqual(availableDashboardViews(snapshot), {
    individual: true,
    collective: true
  });
});

test('per-result scenario metadata can establish a collective comparison', () => {
  const snapshot = normalizeDashboardSnapshot({
    mode: 'collective',
    results: [
      result('nearest', { cityLayout: 'radial' }),
      result('traffic', { cityLayout: 'radial' })
    ]
  });

  assert.deepEqual(availableDashboardViews(snapshot), {
    individual: true,
    collective: true
  });
  assert.equal(snapshot.cityLayout, 'radial');
});

test('legacy snapshots are treated as individual, not assumed to be comparable', () => {
  const snapshot = normalizeDashboardSnapshot({
    seed: 90210,
    courierCount: 6,
    results: [result('nearest'), result('traffic')]
  });

  assert.equal(snapshot.mode, 'individual');
  assert.deepEqual(availableDashboardViews(snapshot), {
    individual: true,
    collective: false
  });
  assert.equal(snapshot.results.length, 1);
  assert.equal(snapshot.results[0].algorithm, 'traffic');
});

test('collective snapshots with different seeds are downgraded to the latest individual result', () => {
  const snapshot = normalizeDashboardSnapshot({
    mode: 'collective',
    seed: 90210,
    courierCount: 6,
    durationSeconds: 3600,
    results: [
      result('nearest'),
      result('traffic', { seed: 90211 })
    ]
  });

  assert.equal(snapshot.mode, 'individual');
  assert.deepEqual(availableDashboardViews(snapshot), {
    individual: true,
    collective: false
  });
  assert.equal(snapshot.results.length, 1);
  assert.equal(snapshot.results[0].algorithm, 'traffic');
});

test('collective snapshots with different city layouts are downgraded to the latest result', () => {
  const snapshot = normalizeDashboardSnapshot({
    mode: 'collective',
    seed: 90210,
    courierCount: 6,
    durationSeconds: 7200,
    cityLayout: 'grid',
    results: [
      result('nearest'),
      result('traffic', { cityLayout: 'river' })
    ]
  });

  assert.equal(snapshot.mode, 'individual');
  assert.equal(snapshot.cityLayout, 'river');
  assert.equal(snapshot.results.length, 1);
  assert.equal(snapshot.results[0].algorithm, 'traffic');
});

test('individual result metrics are normalized and strategy selection is stable', () => {
  const snapshot = normalizeDashboardSnapshot({
    mode: 'collective',
    seed: 42,
    courierCount: 3,
    durationSeconds: 60,
    results: [
      result('nearest', { seed: 42, couriers: 3, delivered: '10' }),
      result('traffic', { seed: 42, couriers: 3, delivered: Number.NaN })
    ]
  });

  assert.equal(snapshot.results[0].delivered, 10);
  assert.equal(snapshot.results[1].delivered, 0);
  assert.equal(snapshot.results[1].fleetThroughput, 0);
  assert.equal(findDashboardResult(snapshot, 'traffic').algorithm, 'traffic');
  assert.equal(findDashboardResult(snapshot, 'missing').algorithm, 'nearest');
});
