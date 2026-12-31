export function percentile(values, percentileRank) {
    if (values.length === 0) return 0;

    const sorted = [...values].sort((a, b) => a - b);
    const index = (sorted.length - 1) * percentileRank;
    const lower = Math.floor(index);
    const upper = Math.ceil(index);
    if (lower === upper) return sorted[lower];

    return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

export function calculateMetrics(state, activeEtas = []) {
    const waitingRequests = state.requests.filter(request =>
        request.assigned == null || request.assigned === false
    );
    const completed = state.delivered;
    const totalCourierTime = state.elapsed * state.couriers.length;
    const busyTime = state.couriers.reduce((total, courier) => total + courier.profile.busyTime, 0);
    const totalPickupTime = state.couriers.reduce((total, courier) => total + courier.profile.totalPickupTime, 0);
    const completedRequests = state.completedRequests ?? [];
    const onTimeDeliveries = state.onTimeDeliveries ?? 0;
    const serviceTargetSeconds = Math.max(1, Number(state.serviceTargetSeconds ?? 1800));
    const overduePendingOrders = state.requests.filter(request =>
        request.createdAt + serviceTargetSeconds <= state.elapsed
    ).length;
    const slaEligibleOrders = completed + overduePendingOrders;
    const missedSla = Math.max(0, completed - onTimeDeliveries) + overduePendingOrders;
    const assignedDistance = state.totalAssignedDistance ?? state.totalDistance ?? 0;
    const completedDistance = state.totalCompletedDistance ?? state.totalDistance ?? 0;
    const assigned = state.requests.filter(request =>
        request.assigned != null && request.assigned !== false
    ).length + completedRequests.length;

    return {
        delivered: completed,
        waiting: waitingRequests.length,
        assigned,
        pending: state.requests.length,
        averageDistance: completed > 0 ? completedDistance / completed : 0,
        plannedAverageDistance: assigned > 0 ? assignedDistance / assigned : 0,
        averageWaitTime: waitingRequests.length > 0
            ? waitingRequests.reduce((total, request) => total + request.age, 0) / waitingRequests.length
            : 0,
        averageEta: activeEtas.length > 0
            ? activeEtas.reduce((total, eta) => total + eta, 0) / activeEtas.length
            : 0,
        averagePickupTime: completed > 0 ? totalPickupTime / completed : 0,
        p95DeliveryTime: percentile(state.deliveryTimes, 0.95),
        serviceLevel: slaEligibleOrders > 0 ? (onTimeDeliveries / slaEligibleOrders) * 100 : 0,
        missedSla,
        slaEligibleOrders,
        utilization: totalCourierTime > 0 ? Math.min(100, (busyTime / totalCourierTime) * 100) : 0,
        fleetThroughput: totalCourierTime > 0 ? (completed * 3600) / totalCourierTime : 0,
        averageRating: completed > 0 ? state.totalRating / completed : 0
    };
}

export function summarizeRun(state, algorithm) {
    const metrics = calculateMetrics(state);
    return {
        algorithm,
        seed: state.seed,
        couriers: state.couriers.length,
        delivered: metrics.delivered,
        waiting: metrics.waiting,
        pending: metrics.pending,
        assigned: metrics.assigned,
        averageDistance: metrics.averageDistance,
        plannedAverageDistance: metrics.plannedAverageDistance,
        averagePickupTime: metrics.averagePickupTime,
        p95DeliveryTime: metrics.p95DeliveryTime,
        serviceLevel: metrics.serviceLevel,
        missedSla: metrics.missedSla,
        slaEligibleOrders: metrics.slaEligibleOrders,
        utilization: metrics.utilization,
        rating: metrics.averageRating
    };
}

export function aggregateMetrics(results) {
    if (results.length === 0) return {};
    const numericKeys = [
        'delivered', 'waiting', 'pending', 'assigned',
        'averageDistance', 'plannedAverageDistance', 'averagePickupTime',
        'p95DeliveryTime', 'serviceLevel', 'missedSla', 'slaEligibleOrders',
        'utilization', 'rating'
    ];
    const summary = {};
    numericKeys.forEach(key => {
        const values = results.map(result => Number(result[key] ?? 0));
        values.sort((left, right) => left - right);
        const mean = values.reduce((total, value) => total + value, 0) / values.length;
        const variance = values.length > 1
            ? values.reduce((total, value) => total + Math.pow(value - mean, 2), 0) / (values.length - 1)
            : 0;
        const middle = Math.floor(values.length / 2);
        const median = values.length % 2 === 0
            ? (values[middle - 1] + values[middle]) / 2
            : values[middle];
        const standardDeviation = Math.sqrt(variance);
        const confidenceMargin = values.length > 1
            ? 1.96 * standardDeviation / Math.sqrt(values.length)
            : 0;
        summary[key] = {
            mean,
            median,
            standardDeviation,
            confidence95: [mean - confidenceMargin, mean + confidenceMargin]
        };
    });
    return summary;
}
