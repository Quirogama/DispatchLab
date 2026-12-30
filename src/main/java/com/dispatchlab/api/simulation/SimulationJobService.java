package com.dispatchlab.api.simulation;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.Set;
import java.util.UUID;

@Service
public class SimulationJobService {
    private static final Set<String> SUPPORTED_ALGORITHMS = Set.of(
        "first_available",
        "independent",
        "self_selection",
        "traffic",
        "nearest"
    );

    private final SimulationJobRepository repository;
    private final ObjectMapper objectMapper;

    public SimulationJobService(
        SimulationJobRepository repository,
        ObjectMapper objectMapper
    ) {
        this.repository = repository;
        this.objectMapper = objectMapper;
    }

    @Transactional
    public SimulationJobResponse submit(SimulationJobRequest request, String idempotencyKey) {
        validateRequest(request);
        if (idempotencyKey != null) {
            if (idempotencyKey.isBlank() || idempotencyKey.length() > 128) {
                throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Idempotency-Key must contain between 1 and 128 characters"
                );
            }
        }

        String requestJson;
        try {
            requestJson = objectMapper.writeValueAsString(request);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Could not serialize simulation job", exception);
        }

        if (idempotencyKey != null) {
            var existing = repository.findByIdempotencyKey(idempotencyKey);
            if (existing.isPresent()) {
                if (!existing.get().requestJson().equals(requestJson)) {
                    throw new ResponseStatusException(
                        HttpStatus.CONFLICT,
                        "Idempotency-Key was already used with a different request"
                    );
                }
                return toResponse(existing.get());
            }
        }

        var now = Instant.now();
        var job = new SimulationJob(
            UUID.randomUUID(),
            idempotencyKey,
            request.seed(),
            request.durationSeconds(),
            request.courierCount(),
            requestJson,
            "QUEUED",
            null,
            0,
            null,
            null,
            0,
            now,
            now
        );

        try {
            repository.saveWithOutbox(job);
        } catch (DuplicateKeyException exception) {
            if (idempotencyKey == null) throw exception;
            var existing = repository.findByIdempotencyKey(idempotencyKey)
                .orElseThrow(() -> exception);
            if (!existing.requestJson().equals(requestJson)) {
                throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "Idempotency-Key was already used with a different request"
                );
            }
            return toResponse(existing);
        }

        return toResponse(job);
    }

    public SimulationJobResponse get(UUID id) {
        return repository.findById(id)
            .map(this::toResponse)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Simulation job not found"));
    }

    private SimulationJobResponse toResponse(SimulationJob job) {
        return new SimulationJobResponse(
            job.id(),
            job.status(),
            job.attemptCount(),
            job.errorMessage(),
            job.resultExperimentId(),
            job.createdAt(),
            job.updatedAt()
        );
    }

    private void validateRequest(SimulationJobRequest request) {
        if (request.algorithms().stream().anyMatch(algorithm -> !SUPPORTED_ALGORITHMS.contains(algorithm))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unsupported dispatch algorithm");
        }

        for (var depot : request.depots()) {
            if (depot.x() >= request.grid().columns() || depot.y() >= request.grid().rows()) {
                throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Depot coordinates must be inside the simulation grid"
                );
            }
        }
    }
}
