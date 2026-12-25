package com.dispatchlab.api.simulation;

import java.time.Instant;
import java.util.UUID;

public record SimulationOutbox(
    UUID id,
    UUID jobId,
    String routingKey,
    String payload,
    String status,
    int attemptCount,
    Instant availableAt,
    String lastError,
    Instant createdAt,
    Instant publishedAt
) {
}
