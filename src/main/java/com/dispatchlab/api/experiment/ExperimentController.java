package com.dispatchlab.api.experiment;

import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;
import java.util.Objects;

@RestController
@RequestMapping("/api/experiments")
public class ExperimentController {
    private final ExperimentService service;

    public ExperimentController(ExperimentService service) {
        this.service = service;
    }

    @PostMapping
    public ResponseEntity<ExperimentResponse> create(@Valid @RequestBody CreateExperimentRequest request) {
        var experiment = service.create(request);
        var location = Objects.requireNonNull(
            java.net.URI.create("/api/experiments/" + experiment.id())
        );
        return ResponseEntity.created(
            location
        ).body(experiment);
    }

    @GetMapping
    public List<ExperimentResponse> findAll(
        @RequestParam(required = false) Integer limit
    ) {
        return service.findAll(limit);
    }

    @GetMapping("/{id}")
    public ExperimentResponse findById(@PathVariable UUID id) {
        return service.findById(id);
    }
}
