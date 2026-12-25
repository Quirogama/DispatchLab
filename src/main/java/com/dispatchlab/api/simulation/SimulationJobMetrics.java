package com.dispatchlab.api.simulation;

import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.stereotype.Component;

@Component
public class SimulationJobMetrics {
    public SimulationJobMetrics(
        SimulationJobRepository repository,
        MeterRegistry meterRegistry
    ) {
        meterRegistry.gauge("dispatchlab.jobs.queued", repository, jobs ->
            jobs.countByStatus("QUEUED"));
        meterRegistry.gauge("dispatchlab.jobs.running", repository, jobs ->
            jobs.countByStatus("RUNNING"));
        meterRegistry.gauge("dispatchlab.jobs.status.completed", repository, jobs ->
            jobs.countByStatus("COMPLETED"));
        meterRegistry.gauge("dispatchlab.jobs.status.failed", repository, jobs ->
            jobs.countByStatus("FAILED"));
    }
}
