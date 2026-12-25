# ADR-002: Transactional outbox and worker recovery

## Status

Accepted

## Context

Job acceptance previously persisted database state and published RabbitMQ
messages separately. Worker completion also persisted experiment data and job
status separately. These boundaries could lose or expose inconsistent state
during broker or database failures.

## Decision

DispatchLab now treats PostgreSQL as the source of truth and uses a transactional
outbox for RabbitMQ publication. Worker jobs use database claims and leases,
manual acknowledgment, bounded retries, and a dead-letter queue.

## Guarantees

- Job and outbox creation are atomic.
- Broker publishing is confirmed before the outbox is marked published.
- Duplicate deliveries are safe through job-state claims.
- Stale running jobs can be reclaimed and re-published.
- Worker result persistence and job completion share a transaction.
- Transient failures are retried three times by default.

## Alternatives Considered

- Direct broker publication was simpler but could lose messages after database
  commits.
- Exactly-once processing was rejected because broker acknowledgement and database
  transaction boundaries cannot provide it without coordinated distributed state.
- Distributed rate limiting was rejected for the initial deployment because the
  project does not yet provide a shared Redis or equivalent data store.

## Consequences

The architecture requires an outbox publisher, scheduled lease reclamation,
retry and dead-letter infrastructure, and operational inspection. The
implementation is at-least-once and may execute a simulation more than once
after a crash at an acknowledgement boundary.
