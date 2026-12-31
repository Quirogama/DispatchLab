# DispatchLab — Next Improvement Plan

**Date:** 2026-12-30  
**Source specification:** `../dispatchlab-10x/spec.md`  
**Scope:** Remaining work after the December 30 reliability fixes and Docker smoke test.

## Summary

DispatchLab already has a deterministic JavaScript engine, a Spring Boot API,
PostgreSQL persistence, RabbitMQ workers, a transactional outbox, idempotency,
leases, fencing, a dashboard, and a useful test suite. The next work should turn
those mechanisms into evidence that can be demonstrated and defended:

1. Exercise the distributed lifecycle against real PostgreSQL and RabbitMQ,
   including failure and recovery boundaries.
2. Complete multi-seed experiments end to end, retaining per-seed results and
   engine/configuration provenance, then report paired statistical comparisons.
3. Make operational signals and security boundaries explicit.
4. Measure performance before optimizing and publish only reproducible results.

Do not add infrastructure or claim production readiness as a substitute for
behavioral evidence. Keep the current anonymous portfolio-demo model unless the
owner explicitly chooses a multi-user product direction.

## Current Evidence and Starting Point

- JavaScript tests and syntax checks passed after the latest changes.
- Maven unit/application tests passed; the Testcontainers class was skipped
  because Testcontainers could not connect to a valid Docker environment.
- The Docker image built successfully.
- `docker compose up --build -d` subsequently started PostgreSQL, RabbitMQ, the
  API and two workers; liveness and readiness returned `UP`/`READY`.
- Lease reclamation now respects the configured maximum attempt count, and
  focused H2 tests cover requeue and terminal failure.
- The anonymous submission concurrency counter now reserves capacity atomically.
- RabbitMQ host ports are loopback-bound and credentials are environment-driven.
- A multi-seed engine helper and engine-version constant exist, but there is no
  persisted multi-seed experiment contract, statistical result model, or
  multi-seed dashboard flow yet.
- A correlation ID filter returns an ID and places it in MDC; log formatting
  and cross-job operational correlation still need verification.

These are repository/runtime observations, not claims that every distributed
failure mode has been proven.

**Owner decisions recorded 2026-12-30:** retain the anonymous public demo and
present the project with a balanced backend/distributed-systems emphasis.

## Technical Context

**Language/runtime:** Java 25, Spring Boot 3.5.5, Node.js 22  
**Existing dependencies:** Spring MVC, JDBC, AMQP, Actuator, Micrometer,
PostgreSQL, Flyway, RabbitMQ  
**Persistence:** PostgreSQL for experiments, jobs, and outbox; result payloads
currently include JSON  
**Validation:** JUnit/MockMvc/H2, Testcontainers, Node test runner, Docker Compose  
**Deployment:** Local Compose and public Render/Neon demo  
**Constraints:** Preserve routes and single-seed behavior; avoid new services;
do not add authentication unless the product direction requires it; base
performance changes on measurements.

## Constitution Check

No standalone `constitution.md` was found. Apply the constraints in the source
specification and existing ADRs:

- Preserve working behavior and current routes.
- Use PostgreSQL as the source of truth and retain at-least-once semantics.
- Avoid unnecessary technologies and microservices.
- Add tests for introduced behavior and verify failure boundaries.
- Do not invent performance or statistical conclusions.
- Keep known limitations explicit.

**Status:** Pass. Plan Item 3.2 reflects the owner's decision to retain the
anonymous public demo; authentication and ownership are out of this plan's scope.

## Applied Guidelines

No framework migration is planned. Continue using existing Spring/JDBC,
Flyway, Node ES module, and JUnit conventions.

## Priorities

### P1 — Prove distributed correctness

#### Plan Item 1.1 — Run real integration coverage

Run the Testcontainers suite now that Compose has started successfully. Fix
environment wiring only if it remains unable to reach Docker. The gate is that
the PostgreSQL/RabbitMQ integration test actually executes, not merely that
Maven exits successfully with a skipped test.

#### Plan Item 1.2 — Test worker crash and redelivery boundaries

Add deterministic integration coverage for duplicate delivery, a worker that
fails before result persistence, a failure after transaction completion but
before acknowledgement, timeout/retry, and terminal failure. Verify job state,
experiment count, outbox state, broker acknowledgement, and dead-letter
behavior. Use injected test seams rather than timing-dependent sleeps where
possible.

#### Plan Item 1.3 — Verify outbox and lease races on PostgreSQL

Test concurrent publisher claims and worker claims against PostgreSQL, stale
claim recovery, maximum-attempt terminal behavior, and publication confirmation
failure. Inspect resulting rows, not only return values. Make further SQL
changes only for reproduced failures.

### P1 — Complete reproducible multi-seed experiments

#### Plan Item 2.1 — Define a backward-compatible experiment contract

Extend the asynchronous simulation-job path to accept a configurable seed set
while preserving existing one-seed requests. Bound workload size based on
measured runtime/resource limits. Persist the exact seeds, scenario parameters,
engine version, individual per-seed/per-policy metrics, and aggregate output.
Prefer the existing JSON persistence until query or retention requirements
justify a schema redesign.

#### Plan Item 2.2 — Reuse paired scenarios and calculate transparent statistics

For each seed, generate a scenario once and replay it across all selected
policies. Report sample count and per-seed observations. Add paired differences
between policies and uncertainty intervals using a method appropriate for
paired, potentially non-normal observations; do not treat the existing
single-seed comparison or a normal approximation as sufficient evidence.
State when sample size is too small for a useful conclusion.

#### Plan Item 2.3 — Test determinism and statistical calculations

Test identical inputs for identical per-seed outputs, shared scenario events
between policies, engine-version recording, pair matching, interval edge cases,
and empty/one-observation input. Tests should use known small datasets for
statistical correctness and fixed seeds for engine behavior.

#### Plan Item 2.4 — Simplify results into individual and collective views

Make the results area a concise dashboard with two clearly named modes:

- **Individual:** inspect one execution/strategy, its scenario and selected
  metrics.
- **Collective:** compare multiple strategies evaluated with the same generated
  workload and seed; selecting a strategy opens its specific result details.

Use summary cards, charts and a compact comparison table as the primary
content. Move long explanations into tooltips or expandable detail. Keep a
single-seed strategy comparison clearly labeled as a scenario comparison, not
statistical proof. Multi-seed uncertainty is a distinct advanced result type
and must not be confused with the same-scenario Collective comparison.

### P2 — Operations and security boundaries

#### Plan Item 3.1 — Make operational signals actionable

Ensure correlation IDs appear in logs, preserve job/worker identity across
worker logs, and add bounded-cardinality metrics for outbox backlog,
publication failures, lease reclamations, retries and job execution duration.
Keep health/readiness responses useful without exposing internal exception
details.

#### Plan Item 3.2 — Choose the deployment access model

Decision recorded: keep the public anonymous portfolio demo and use a balanced
backend/distributed-systems presentation. Therefore:

- Keep current API behavior without adding authentication or ownership in this
  plan.
- Document that limits are process-local, retain loopback-only broker ports,
  require real deployment secrets, and verify resource caps.
- If a multi-user/private product is wanted later, scope authentication,
  authorization, data ownership, and distributed abuse controls separately.

Do not add full authentication or a new shared datastore before this choice.
Regardless of choice, verify the anonymous rate limiter's concurrent ceiling
and request limits under load.

### P2 — Measure performance and improve the portfolio evidence

#### Plan Item 4.1 — Establish reproducible performance baselines

Add a small repeatable benchmark for graph construction, route calculation and
multi-seed execution. Record machine/runtime, scenario, seed set, warm-up and
sample count. Establish baseline before optimizing; state measured results and
variability rather than promising a target without evidence.

#### Plan Item 4.2 — Improve only measured bottlenecks

Profile the baseline, optimize only confirmed hot paths, and rerun the same
benchmark. Preserve determinism and verify behavior with existing engine tests.
If the measured benefit is insignificant or unstable, keep the simpler
implementation.

#### Plan Item 4.3 — Publish verifiable project evidence

Update README, architecture/reliability documentation, and troubleshooting
instructions to match actual behavior. Include exact local commands, test
results, reproducibility protocol, delivery guarantees, deployment limits, and
measured benchmark/statistical outputs only after they exist. Add a short
interview guide explaining the outbox, leases, fencing, and at-least-once
boundary.

### Final gate — Regression and acceptance

#### Plan Item 5.1 — Validate the complete user and operator journeys

Run Node tests/build, Maven tests with Testcontainers active, Docker build,
Compose configuration, API health/readiness, one experiment submission, a
multi-seed comparison, and a worker recovery scenario. Verify existing pages
and public routes remain functional. Record unavailable checks as blocked,
never as passed.

## Task Breakdown

### Phase 1 — P1: Distributed correctness

- [ ] T001 [Plan:1.1] Run `cmd.exe /d /c "mvnw.cmd test"` with Docker available; confirm the Testcontainers suite executes rather than skips and record the exact result.
- [ ] T002 [Plan:1.2] Add PostgreSQL/RabbitMQ integration tests for duplicate delivery, worker failure before persistence, and transaction success followed by acknowledgement failure in `src/test/java/com/dispatchlab/DistributedSystemIntegrationTests.java`.
- [ ] T003 [Plan:1.2] Verify retry-to-terminal and dead-letter behavior using a deterministic worker test seam in `src/test/java/com/dispatchlab/DistributedSystemIntegrationTests.java`.
- [ ] T004 [Plan:1.3] Add PostgreSQL concurrency/recovery tests for publisher claims, stale claims, lease expiry and maximum attempts in `src/test/java/com/dispatchlab/DistributedSystemIntegrationTests.java`.
- [ ] T005 [Plan:1.3] Change repository SQL only where the new PostgreSQL tests reproduce an invariant violation in `src/main/java/com/dispatchlab/api/simulation/JdbcSimulationJobRepository.java`.

### Phase 2 — P1: Reproducible multi-seed experiments

- [ ] T006 [Plan:2.1] Extend `SimulationJobRequest` compatibly with validated seed-set input and a resource-based upper bound in `src/main/java/com/dispatchlab/api/simulation/SimulationJobRequest.java`.
- [ ] T007 [Plan:2.1] Execute each seed against one generated shared scenario per policy set in `scripts/run-simulation.mjs` and `src/main/resources/static/simulation-engine.js`.
- [ ] T008 [Plan:2.1] Persist engine version, full experiment configuration, individual runs and aggregate results without removing existing single-seed experiment fields in `src/main/java/com/dispatchlab/api/experiment/ExperimentResponse.java` and the relevant repository/migration files.
- [ ] T009 [Plan:2.2,2.3] Implement paired differences and uncertainty intervals for multi-seed results in `src/main/resources/static/metrics.js`; document the chosen method and low-sample caveat in code-adjacent documentation.
- [ ] T010 [P] [Plan:2.3] Add fixed-seed and known-sample tests for shared scenarios, reproducibility, paired matching and interval edge cases in `tests/simulation-engine.test.mjs` and `tests/metrics.test.mjs`.
- [ ] T011 [Plan:2.4] Add a clearly labeled advanced multi-seed submission path to `src/main/resources/static/app.js` without adding statistical controls to the simple individual-run flow.
- [ ] T012 [Plan:2.4] Add Individual and Collective modes to `src/main/resources/static/dashboard.html` and `src/main/resources/static/dashboard.js`; show one execution in Individual and same-scenario strategy comparison with drill-down in Collective, moving explanatory prose to tooltips/details and keeping multi-seed analysis distinct.

### Phase 3 — P2: Operations and security

- [ ] T013 [Plan:3.1] Configure the application logging pattern to include correlation ID, job ID and worker ID in `src/main/resources/application.yml` and verify a request-to-worker log trail.
- [ ] T014 [Plan:3.1] Add bounded-cardinality Micrometer measurements for outbox backlog, retries, stale leases and execution duration in `src/main/java/com/dispatchlab/api/simulation/SimulationJobMetrics.java` and related publisher/reclaimer classes.
- [ ] T015 [Plan:3.2] Test the selected anonymous-demo concurrency and rate limits without adding authentication in `src/test/java/com/dispatchlab/DispatchLabApplicationTests.java`.
- [ ] T016 [Plan:3.2] Document deployment secrets, broker port exposure, process-local rate limits and the selected access model in `README.md` and `docs/ARCHITECTURE.md`.

### Phase 4 — P2: Performance and portfolio

- [ ] T017 [Plan:4.1] Add a repeatable Node benchmark entry point under `scripts/` for graph construction, route calculations and multi-seed runs; emit raw run metadata and timings.
- [ ] T018 [Plan:4.2] Profile the benchmark, optimize only a demonstrated hot path in `src/main/resources/static/dispatch-logic.js` or `src/main/resources/static/simulation-engine.js`, and report before/after results.
- [ ] T019 [Plan:4.3] Update `README.md`, `docs/ARCHITECTURE.md` and a concise troubleshooting/interview guide with verified guarantees, commands, evidence and limitations.

### Phase 5 — Final validation

- [ ] T020 [Plan:5.1] Run `cmd.exe /d /c "npm test && npm run build"` and `cmd.exe /d /c "mvnw.cmd test"` with Testcontainers active; record skips and failures precisely.
- [ ] T021 [Plan:5.1] Build the production JAR and Docker image, validate `docker compose --env-file .env.example config`, then smoke-test health, readiness, existing pages, job submission and one recovery path.
- [ ] T022 [Plan:5.1] Complete a requirement/evidence review and update the execution checkpoint with verified pass, fail, skipped and blocked states.

## Project Structure

```text
.github/modernize/
  dispatchlab-10x/spec.md                 # Existing source requirements
  dispatchlab-next/plan.md                # This remaining-work plan
  dispatchlab-next/checkpoints/
    spec-to-plan.yaml
    plan-to-tasks.yaml
src/main/java/com/dispatchlab/api/
  CorrelationIdFilter.java
  simulation/
  experiment/
src/main/resources/
  application.yml
  db/migration/
  static/
scripts/
tests/
```

## Testing Strategy

- **appType:** Mixed static browser application, REST API, database and message workers.
- **Critical journeys:**
  1. Existing single-seed browser run and experiment save.
  2. Multi-seed asynchronous submission and result retrieval.
  3. Same seed set yields identical per-policy observations.
  4. Duplicate delivery and worker retry do not create conflicting results.
  5. Expired lease is requeued or terminally failed according to attempt policy.
- **Primary validation stack:** Node test runner, Maven/JUnit/MockMvc, Testcontainers PostgreSQL and RabbitMQ, Docker Compose.
- **Fallback matrix:**
  - `infra-tier`: Testcontainers → H2 for application tests only; H2 does not prove PostgreSQL locking or RabbitMQ delivery semantics.
  - `browser-tier`: manual browser smoke test → Node engine tests; Node tests do not prove DOM, accessibility, layout or interaction behavior.
- **Environment:** Java 25, Node 22, Maven Wrapper, Docker Desktop, Compose, browser.
- **Test data:** Fixed seed lists, unique idempotency keys, isolated test databases and bounded durations.
- **Acceptance:** No required integration test silently skipped; repeated runs produce identical observations for a fixed engine version; statistical output includes its sample count; no stale worker can commit after fencing; existing routes remain functional.
- **Validation reporting:** Include command, result, skipped tests, environment limitation and evidence location. No benchmark or production-readiness claim without measured proof.

## Requirement Mapping

| REQ ID | Description | Plan Items | Implementation Evidence |
|--------|-------------|------------|--------------------------|
| REQ-001 | Reproducible, non-truncated seeds | 2.1, 2.3 | `simulation-engine.js`, multi-seed provenance tests |
| REQ-002 | Browser/worker fixed-step equivalence | 2.1, 2.3, 5.1 | worker runner, normalized output tests |
| REQ-003 | Shared workload for policy comparisons | 2.1, 2.3 | generated scenario fixtures and replay tests |
| REQ-004 | Behaviorally distinct dispatch strategies | 2.3, 5.1 | strategy engine tests and preserved UI/API |
| REQ-005 | Deterministic edge-case handling | 2.3, 5.1 | engine boundary tests |
| REQ-006 | Internally consistent metrics | 2.2, 2.3 | paired metric calculations and known-sample tests |
| REQ-007 | Multi-seed aggregates and uncertainty | 2.1, 2.2, 2.3, 2.4 | async contract, stored observations, statistics and dashboard |
| REQ-008 | Database-protected lease fencing | 1.1, 1.3 | PostgreSQL lease and stale-worker tests |
| REQ-009 | Safe worker acknowledgement semantics | 1.2, 1.3 | broker-backed failure-boundary integration tests |
| REQ-010 | Duplicate-safe outbox publication | 1.1, 1.3 | publisher claim/confirmation integration tests |
| REQ-011 | Database state/result integrity | 1.3, 5.1 | migration constraints and PostgreSQL assertions |
| REQ-012 | Retry, dead-letter and recovery tests | 1.2, 1.3, 5.1 | Testcontainers worker recovery coverage |
| REQ-013 | Browser/worker result equivalence | 2.1, 2.3 | normalized same-input result test |
| REQ-014 | Stable errors and idempotency | 1.2, 3.2, 5.1 | API contract regression tests |
| REQ-015 | Statistical dashboard evidence | 2.2, 2.4 | distinct advanced multi-seed analysis with sample count and paired uncertainty |
| REQ-016 | Operational logs, metrics and health | 3.1, 3.2 | correlation logs, Micrometer signals, health smoke checks |
| REQ-017 | Accurate architecture/reliability documentation | 4.3 | README, architecture and troubleshooting/interview documentation |
| REQ-018 | Repeatable setup and available test suites | 1.1, 5.1 | Compose, Maven, Node and Docker validation evidence |
| REQ-019 | Minimal architecture without speculative services | 1.1-5.1 | existing stack retained; no new infrastructure by default |
| REQ-020 | Preserve routes and browser behavior | 2.4, 5.1 | existing flow regression and smoke tests |

## Owner Contribution

The product direction and career emphasis are already decided for this roadmap:
anonymous public demo and balanced backend/distributed-systems positioning.
No secrets, external accounts, or additional access are needed to start.

The most useful contribution during implementation will be to try the demo
flows and report confusing labels, missing explanations, or errors. If you later
want a multi-user/private product, say so before authentication or data ownership
work begins.
