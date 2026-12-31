import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateMetrics, calculateMetrics, percentile } from '../src/main/resources/static/metrics.js';

function createState(overrides = {}) {
    return {
        elapsed: 100,
        delivered: 4,
        totalDistance: 40,
        deliveryTimes: [10, 20, 30, 40],
        onTimeDeliveries: 3,
        totalRating: 18,
        requests: [{ assigned: false, age: 12 }],
        couriers: [
            { profile: { busyTime: 50, totalPickupTime: 20 } },
            { profile: { busyTime: 25, totalPickupTime: 20 } }
        ],
        ...overrides
    };
}

test('percentile interpolates between ordered observations', () => {
    assert.equal(percentile([10, 20, 30, 40], 0.95), 38.5);
});

test('calculateMetrics returns operational measures from simulation state', () => {
    const metrics = calculateMetrics(createState(), [10, 20]);

    assert.equal(metrics.delivered, 4);
    assert.equal(metrics.waiting, 1);
    assert.equal(metrics.averageDistance, 10);
    assert.equal(metrics.averagePickupTime, 10);
    assert.equal(metrics.p95DeliveryTime, 38.5);
    assert.equal(metrics.serviceLevel, 75);
    assert.equal(metrics.utilization, 37.5);
    assert.equal(metrics.fleetThroughput, 72);
    assert.equal(metrics.averageRating, 4.5);
    assert.equal(metrics.averageEta, 15);
});

test('fleet throughput distinguishes delivery output when utilization is unchanged', () => {
    const lowerOutput = calculateMetrics(createState({ delivered: 2 }));
    const higherOutput = calculateMetrics(createState({ delivered: 4 }));

    assert.equal(lowerOutput.utilization, higherOutput.utilization);
    assert.ok(lowerOutput.fleetThroughput < higherOutput.fleetThroughput);
});

test('zero completions return neutral service metrics', () => {
    const metrics = calculateMetrics(createState({
        delivered: 0,
        deliveryTimes: [],
        onTimeDeliveries: 0,
        totalRating: 0,
        requests: [],
        couriers: [{ profile: { busyTime: 0, totalPickupTime: 0 } }]
    }));

    assert.equal(metrics.serviceLevel, 0);
    assert.equal(metrics.p95DeliveryTime, 0);
    assert.equal(metrics.averageRating, 0);
    assert.equal(metrics.fleetThroughput, 0);
    assert.equal(metrics.utilization, 0);
});

test('service level counts completed late deliveries and pending orders past SLA', () => {
    const metrics = calculateMetrics(createState({
        elapsed: 3600,
        delivered: 2,
        completedRequests: [{}, {}],
        onTimeDeliveries: 1,
        serviceTargetSeconds: 1800,
        requests: [
            { assigned: false, createdAt: 0, age: 3600 },
            { assigned: 1, createdAt: 2000, age: 1600 },
            { assigned: false, createdAt: 3000, age: 600 }
        ]
    }));

    assert.equal(metrics.slaEligibleOrders, 3);
    assert.equal(metrics.missedSla, 2);
    assert.ok(Math.abs(metrics.serviceLevel - (100 / 3)) < 0.001);
});

test('aggregate metrics include median, deviation and 95 percent confidence bounds', () => {
    const aggregate = aggregateMetrics([
        { delivered: 10, waiting: 2, serviceLevel: 80, rating: 4 },
        { delivered: 20, waiting: 1, serviceLevel: 90, rating: 5 }
    ]);

    assert.equal(aggregate.delivered.mean, 15);
    assert.equal(aggregate.delivered.median, 15);
    assert.ok(aggregate.delivered.standardDeviation > 0);
    assert.equal(aggregate.delivered.confidence95.length, 2);
});
