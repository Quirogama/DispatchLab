# DispatchLab 10/10 Improvement Specification

## Purpose

Convert DispatchLab into a technically defensible, reproducible and impressive
engineering portfolio project without introducing unnecessary infrastructure
or changing the core product scope.

## Requirements

- REQ-001: Simulation seeds must be reproducible, non-truncated and valid for zero and 64-bit values.
- REQ-002: Browser, unit-test and worker executions must use the same fixed simulation step and produce equivalent results for identical inputs.
- REQ-003: Every policy comparison must share the same scenario workload.
- REQ-004: The simulation engine must expose behaviorally distinct dispatch strategies with documented criteria and complexity.
- REQ-005: The engine must handle zero couriers, all couriers occupied, short runs, long runs and invalid state deterministically.
- REQ-006: Metrics must remain internally consistent and pending work must not be omitted from experiment interpretation.
- REQ-007: A single experiment must support multiple seeds and report aggregate means, medians, deviations and confidence intervals.
- REQ-008: Job claims and stale-job recovery must use database-protected leases with fencing tokens.
- REQ-009: Simulation completion and RabbitMQ acknowledgement must preserve at-least-once semantics and prevent stale workers from committing results.
- REQ-010: Outbox publication must use bounded, duplicate-safe processing and prevent two publishers from concurrently claiming the same event.
- REQ-011: Database state transitions and result references must be protected by constraints and foreign keys.
- REQ-012: Worker retries, dead-letter handling and stale-lease recovery must be covered by integration tests.
- REQ-013: Browser and worker execution must be covered by a byte-level or normalized-result equivalence test.
- REQ-014: API contracts must reject invalid requests with stable structured errors and preserve idempotency.
- REQ-015: The dashboard must present statistical evidence rather than conclusions from a single seed.
- REQ-016: Operations must expose structured logs, job metrics, broker/database health and useful Docker diagnostics.
- REQ-017: The repository must include concise architecture, reliability, testing and reproducibility documentation.
- REQ-018: The project must run through documented one-command setup and pass all available Java and JavaScript test suites.
- REQ-019: The implementation must not add speculative services, microservices or technologies outside the existing architecture.
- REQ-020: Every improvement must preserve existing public routes and browser behavior.

