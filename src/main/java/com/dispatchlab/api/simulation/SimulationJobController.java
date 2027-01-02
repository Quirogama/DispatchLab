package com.dispatchlab.api.simulation;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.net.URI;
import java.util.Objects;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/simulation-jobs")
public class SimulationJobController {
    private final SimulationJobService service;

    public SimulationJobController(SimulationJobService service) {
        this.service = service;
    }

    @PostMapping
    public ResponseEntity<SimulationJobResponse> submit(
        @Valid @RequestBody SimulationJobRequest request,
        @RequestHeader(value = "Idempotency-Key", required = false)
        @Size(max = 128) String idempotencyKey
    ) {
        var job = service.submit(request, idempotencyKey);
        URI location = Objects.requireNonNull(
            URI.create("/api/v1/simulation-jobs/" + job.id()),
            "Simulation job location must not be null"
        );
        return ResponseEntity.accepted()
            .location(location)
            .body(job);
    }

    @GetMapping("/{id}")
    public SimulationJobResponse get(@PathVariable UUID id) {
        return service.get(id);
    }
}
