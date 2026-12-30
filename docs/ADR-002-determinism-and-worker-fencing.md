# ADR-002: Deterministic Steps and Worker Fencing

## Status

Accepted

## Context

The browser and distributed worker both execute the same JavaScript engine.
Comparisons were previously vulnerable to wall-clock frame variance and stale
workers could potentially complete a reclaimed job.

## Decision

DispatchLab uses a fixed 2-second engine step for browser, worker and test
execution. Seeds are validated within the JavaScript safe-integer range.

Worker claims increment a database `lease_epoch`. Completion and retry SQL
require the original epoch. Outbox publisher replicas claim pending events before
broker publication.

## Consequences

- Browser and worker executions are comparable for identical inputs.
- Frame drops do not change the underlying simulation step.
- A stale worker cannot complete a reclaimed job.
- Concurrent outbox publishers cannot both claim the same event by the same
  database condition.
- The system remains at-least-once rather than claiming exactly-once delivery.
