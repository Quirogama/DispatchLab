# Implementation Plan: DispatchLab 10/10 Hardening

**Date**: 2026-12-29 | **Spec**: `.github/modernize/dispatchlab-10x/spec.md`

## Summary

Harden the existing single deployment, PostgreSQL, RabbitMQ and JavaScript engine
architecture. The work strengthens deterministic simulation, statistical
comparison, distributed consistency, data integrity, observability and portfolio
presentation while preserving all public HTTP and browser routes.

## Technical Context

- **Language/Version:** Java 25, JavaScript ES modules, Node 22, Spring Boot 3.5.5
- **Primary Dependencies:** Spring MVC, JDBC, Flyway, PostgreSQL, RabbitMQ, Testcontainers
- **Storage:** PostgreSQL for experiments, jobs, leases and transactional outbox
- **Testing:** JUnit 5, MockMvc, H2, Testcontainers, Node test runner
- **Target Platform:** Docker Compose and public Render-style demo
- **Performance Goals:** Fixed-step simulation, bounded worker processing, bounded retry, horizontally separable workers
- **Constraints:** No microservices, no framework replacement, no public route removal, no secrets in source

## Constitution Check

- Preserve behavior: PASS
- Prefer least-complex implementation: PASS
- Source-anchored changes: PASS
- Verify with focused tests: PASS
- Keep distributed guarantees explicit: PASS
- No technology-for-resume additions: PASS
- Document trade-offs and remaining limits: PASS

## Applied Guidelines

- No migration guideline applies because this is not a framework migration.
- Java transformation follows the repository's Spring/JDBC patterns.
- Browser and worker behavior stays aligned to the existing JavaScript engine.

## Implementation Steps

### Step 1: Cross-cutting — Baseline and Reproducibility
- **Requirements:** REQ-001, REQ-002, REQ-003, REQ-020
- **Design inputs:** `simulation-engine.js`, `dispatch-logic.js`, `app.js`, `scripts/run-simulation.mjs`
- **Description:** Install or verify Node locally, add fixed engine configuration, replace 32-bit seed truncation with a deterministic 64-bit-safe seed scheme, and guarantee the browser and worker advance at identical fixed steps.

### Step 2: Cross-cutting — Engine Correctness
- **Requirements:** REQ-004, REQ-005
- **Description:** Separate strategy decisions from route movement without changing public behavior, improve deterministic edge and request ordering, and add explicit handling for no-courier and exhausted-demand states.

### Step 3: Cross-cutting — Statistical Experiments
- **Requirements:** REQ-006, REQ-007, REQ-015
- **Description:** Add multi-seed experiment execution and aggregate metrics, preserving the existing single-seed API and browser export format.

### Step 4: [G1] Distributed Reliability
- **Group:** G1 — Simulation API and workers
- **Requirements:** REQ-008, REQ-009, REQ-012
- **Description:** Add lease epochs/fencing tokens, explicit transaction boundaries, stale-worker protection and deterministic worker retry transitions.

### Step 5: [G2] Data and Outbox Integrity
- **Group:** G2 — PostgreSQL and outbox
- **Requirements:** REQ-010, REQ-011, REQ-014
- **Description:** Claim outbox rows safely, add state/check constraints, foreign keys and result uniqueness, and make duplicate publishing harmless.

### Step 6: Cross-cutting — Quality and Evidence
- **Requirements:** REQ-012, REQ-013, REQ-018
- **Description:** Expand Node, JUnit and integration tests, including equivalence, stale lease, duplicate delivery and worker crash scenarios.

### Step 7: Cross-cutting — Presentation and Operations
- **Requirements:** REQ-015, REQ-016, REQ-017
- **Description:** Improve the dashboard with confidence and distribution data, add JSON logs and operational context, and document guarantees and known limits accurately.

### Step 8: Cross-cutting — Final Validation
- **Requirements:** REQ-018, REQ-019, REQ-020
- **Description:** Run JavaScript tests, Java tests, Docker build, endpoint smoke checks and a final traceability review.

## Project Structure

```text
.github/modernize/dispatchlab-10x/
  spec.md
  plan.md
  checklists/
  checkpoints/
src/main/java/com/dispatchlab/api/simulation/
src/main/java/com/dispatchlab/api/experiment/
src/main/resources/db/migration/
src/main/resources/static/
scripts/
tests/
```

## Testing Strategy

- **appType:** Mixed server-rendered and JavaScript SPA plus REST and messaging
- **Critical journeys:**
  1. Run one policy in-browser and save one experiment.
  2. Compare four policies with the same scenario events and seed.
  3. Submit an identical job twice and verify idempotency.
  4. Claim, execute, complete and acknowledge a simulation job.
  5. Reclaim a stale running job and publish it again.
- **primaryValidationStack:** JUnit, Testcontainers, Node test runner and Docker
- **fallbackMatrix:**
  - infra-tier: Docker/Testcontainers -> H2 for API unit tests
  - browser-tier: Playwright when available -> Node/browser-equivalence tests
- **Environment requirements:** Java 25, Node 22+, Docker Desktop, Maven wrapper
- **knownGaps:** Live Docker unavailable will skip container tests; browser screenshots require an installed browser.
- **Test data strategy:** fixed seeds, UUID job keys and isolated H2/PostgreSQL databases
- **Acceptance criteria:** All non-Docker tests pass; Docker tests pass where Docker is available; public routes remain wired; no stale worker can complete a job.
- **Validation review expectations:** final review compares requirements, plan items, tasks and test evidence.

## Tasks

### Phase 1: Setup and Baseline
- [ ] T001 [Plan:1.1] Create `.github/modernize/dispatchlab-10x/checkpoints/` and baseline test evidence.
- [ ] T002 [P] [Plan:1.1] Install or document Node 22 availability for `scripts/run-simulation.mjs`.
- [ ] T003 [P] [Plan:1.1] Add npm scripts for build and test in `package.json`.

### Phase 2: Deterministic Simulation
- [ ] T004 [US1] [Plan:1.1,2.1] Replace seed truncation in `src/main/resources/static/simulation-engine.js` with a stable 64-bit-safe PRNG and preserve seed zero.
- [ ] T005 [P] [US1] [Plan:1.1] Extract fixed step constants and use them in `src/main/resources/static/app.js` and `scripts/run-simulation.mjs`.
- [ ] T006 [US1] [Plan:1.1,2.2] Add explicit scenario validation and no-courier behavior to `src/main/resources/static/simulation-engine.js`.
- [ ] T007 [P] [US1] [Plan:2.1] Add focused Node tests in `tests/simulation-engine.test.mjs` for seed 0, 64-bit seeds and fixed-step equivalence.

### Phase 3: Strategy and Metrics Quality
- [ ] T008 [US2] [Plan:2.1] Clarify and isolate strategy selection logic in `src/main/resources/static/simulation-engine.js`.
- [ ] T009 [P] [US2] [Plan:2.1] Add algorithm-specific tests covering extreme courier and demand states in `tests/simulation-engine.test.mjs`.
- [ ] T010 [US2] [Plan:3.1] Correct metric denominators and add explicit pending/backlog fields in `src/main/resources/static/metrics.js`.
- [ ] T011 [P] [US2] [Plan:3.1] Add metric edge-case tests in `tests/metrics.test.mjs`.
- [ ] T012 [US2] [Plan:3.1] Add multi-seed result aggregation in `src/main/resources/static/` and its Node worker entry point.

### Phase 4: Distributed Reliability
- [ ] T013 [US3] [Plan:4.1] Add `lease_epoch` and result uniqueness migration in `src/main/resources/db/migration/V3__distributed_reliability.sql`.
- [ ] T014 [US3] [Plan:4.1] Update `SimulationJob`, repository methods and `JdbcSimulationJobRepository` for fencing tokens.
- [ ] T015 [US3] [Plan:4.1] Update stale-job reclaim and retry SQL to honor lease epochs.
- [ ] T016 [US3] [Plan:4.1] Add explicit transaction behavior around worker execution and acknowledgement in `SimulationWorker.java`.
- [ ] T017 [P] [US3] [Plan:4.1] Add JUnit repository tests for stale lease and fencing.
- [ ] T018 [P] [US3] [Plan:4.1] Add integration tests for duplicate worker deliveries and stale completion.

### Phase 5: Outbox and Data Integrity
- [ ] T019 [US4] [Plan:5.1] Implement safe outbox claim and publication in `JdbcSimulationJobRepository.java` and `SimulationOutboxPublisher.java`.
- [ ] T020 [US4] [Plan:5.1] Add state and count CHECK constraints in `V3__distributed_reliability.sql`.
- [ ] T021 [US4] [Plan:5.1] Add experiment/job/result foreign-key and uniqueness constraints.
- [ ] T022 [P] [US4] [Plan:5.1] Add SQL and service tests for duplicate publication and invalid transitions.
- [ ] T023 [US4] [Plan:5.1] Improve `ApiExceptionHandler` and idempotency response contracts.

### Phase 6: Dashboard and API Evidence
- [ ] T024 [US5] [Plan:3.1,7.1] Add multi-seed summary data to the experiment API contracts.
- [ ] T025 [US5] [Plan:7.1] Update `dashboard.js` and `dashboard.html` with distribution, standard deviation and confidence views.
- [ ] T026 [P] [US5] [Plan:7.1] Add dashboard JavaScript tests or browser smoke coverage.
- [ ] T027 [US5] [Plan:7.1] Add structured logging context for job and worker execution.

### Phase 7: Operation and Documentation
- [ ] T028 [P] [Plan:7.1] Add operational job counters and outbox gauges to the Actuator/Micrometer setup.
- [ ] T029 [P] [Plan:7.1] Improve Docker health diagnostics and environment validation.
- [ ] T030 [Plan:7.1] Correct the architecture and delivery-guarantee documentation in `docs/ARCHITECTURE.md`.
- [ ] T031 [P] [Plan:7.1] Expand `README.md` with setup, test, seed and distributed-guarantee evidence.
- [ ] T032 [Plan:7.1] Add focused ADRs for fixed-step reproducibility and fencing/outbox guarantees.

### Phase 8: Final Validation
- [ ] T033 [Plan:8.1] Run all JavaScript unit and engine tests.
- [ ] T034 [Plan:8.1] Run the complete Maven test suite and Docker build.
- [ ] T035 [Plan:8.1] Verify public endpoints and static pages after startup.
- [ ] T036 [Plan:8.1] Review all requirements and update `.github/modernize/dispatchlab-10x/checkpoints/`.
- [ ] T037 [Plan:8.1] Produce a final evidence report and residual-risk register.

## Requirement Mapping

| REQ ID | Description | Plan Items | Implementation Evidence |
|--------|-------------|------------|------------------------|
| REQ-001 | Reproducible 64-bit-safe seeds | 1.1, 2.1 | `simulation-engine.js`, `simulation-engine.test.mjs` |
| REQ-002 | Browser and worker equivalence | 1.1, 8.1 | fixed-step constants, worker script, equivalence test |
| REQ-003 | Shared workload | 1.1, 3.1 | `scenarioEvents`, worker and browser comparison logic |
| REQ-004 | Distinct strategies | 2.1 | strategy selection and engine tests |
| REQ-005 | Engine edge cases | 2.1, 2.2 | engine validation and tests |
| REQ-006 | Consistent metrics | 3.1 | `metrics.js`, metric tests |
| REQ-007 | Multi-seed aggregates | 3.1 | worker and browser aggregation |
| REQ-008 | Lease fencing | 4.1 | repository SQL and migration |
| REQ-009 | Worker acknowledgement safety | 4.1 | worker transaction and stale-worker tests |
| REQ-010 | Safe outbox publishing | 5.1 | outbox claim and publisher |
| REQ-011 | Database integrity | 5.1 | Flyway V3 constraints and foreign keys |
| REQ-012 | Worker failure tests | 4.1, 6.1 | JUnit and Testcontainers tests |
| REQ-013 | Engine equivalence test | 6.1 | normalized Node/browser test |
| REQ-014 | Stable API contracts | 5.1 | API exception handler and validation tests |
| REQ-015 | Statistical dashboard | 7.1 | dashboard templates and scripts |
| REQ-016 | Operations evidence | 7.1 | logs, metrics and health checks |
| REQ-017 | Accurate technical docs | 7.1 | README and architecture docs |
| REQ-018 | Repeatable setup and tests | 8.1 | package scripts, Maven and Docker |
| REQ-019 | Minimal architecture | 1.1-8.1 | no added services beyond existing stack |
| REQ-020 | Preserve public behavior | 1.1-8.1 | route and browser smoke tests |

## Execution Status

The implementation phase was completed in 2026-12-29.

- JavaScript: 29/29 tests passing.
- Java: 16 application tests passing; Testcontainers suite skipped by host Docker visibility.
- Docker: final image built successfully.
- Runtime: liveness, readiness, overview, simulator and dashboard returned 200.
- Distributed smoke: a simulation job reached `COMPLETED` with a persisted result experiment.

