package com.dispatchlab.api.simulation;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class SimulationLeaseReclaimer {
    private static final Logger LOGGER = LoggerFactory.getLogger(SimulationLeaseReclaimer.class);
    private final SimulationJobRepository repository;
    private final int leaseSeconds;
    private final int maxAttempts;

    public SimulationLeaseReclaimer(
        SimulationJobRepository repository,
        @Value("${dispatchlab.simulation.lease-seconds:600}") int leaseSeconds,
        @Value("${dispatchlab.simulation.max-attempts:3}") int maxAttempts
    ) {
        this.repository = repository;
        this.leaseSeconds = leaseSeconds;
        this.maxAttempts = maxAttempts;
    }

    @Scheduled(fixedDelay = 30000)
    public void reclaimStaleJobs() {
        int reclaimed = repository.reclaimStale(leaseSeconds, maxAttempts);
        if (reclaimed > 0) {
            LOGGER.warn("Reclaimed {} stale running simulation jobs", reclaimed);
        }
    }
}
