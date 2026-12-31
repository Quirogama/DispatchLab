const metricKeys = [
    'delivered',
    'waiting',
    'pending',
    'assigned',
    'averageDistance',
    'plannedAverageDistance',
    'averagePickupTime',
    'p95DeliveryTime',
    'serviceLevel',
    'missedSla',
    'slaEligibleOrders',
    'utilization',
    'rating'
];

function numberOr(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

function isComparable(results, snapshot) {
    if (results.length < 2) return false;
    const first = results[0];
    return results.every(result =>
        result.seed === first.seed &&
        result.couriers === first.couriers &&
        (snapshot.seed == null || result.seed === snapshot.seed) &&
        (snapshot.courierCount == null || result.couriers === snapshot.courierCount)
    );
}

export function normalizeDashboardSnapshot(value) {
    const source = value && typeof value === 'object' ? value : {};
    const seed = numberOr(source.seed);
    const courierCount = numberOr(source.courierCount);
    const durationSeconds = numberOr(source.durationSeconds);
    const sourceResults = Array.isArray(source.results) ? source.results : [];
    const results = sourceResults.map(result => {
        const normalized = {
            ...result,
            algorithm: String(result?.algorithm ?? 'unknown'),
            seed: numberOr(result?.seed, seed),
            couriers: numberOr(result?.couriers, courierCount)
        };
        metricKeys.forEach(key => {
            normalized[key] = numberOr(result?.[key]);
        });
        const courierHours = normalized.couriers * durationSeconds / 3600;
        normalized.fleetThroughput = numberOr(
            result?.fleetThroughput,
            courierHours > 0 ? normalized.delivered / courierHours : 0
        );
        return normalized;
    });

    const collective = source.mode === 'collective' && isComparable(results, {
        ...source,
        seed: source.seed == null ? null : seed,
        courierCount: source.courierCount == null ? null : courierCount
    });
    const normalizedResults = collective ? results : results.slice(-1);

    return {
        ...source,
        mode: collective ? 'collective' : 'individual',
        seed,
        courierCount,
        durationSeconds,
        results: normalizedResults
    };
}

export function availableDashboardViews(snapshot) {
    const hasResults = Boolean(snapshot?.results?.length);
    return {
        individual: hasResults,
        collective: hasResults && snapshot.mode === 'collective' && snapshot.results.length > 1
    };
}

export function findDashboardResult(snapshot, algorithm) {
    return snapshot?.results?.find(result => result.algorithm === algorithm)
        ?? snapshot?.results?.[0]
        ?? null;
}
