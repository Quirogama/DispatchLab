# DispatchLab Architecture

## System Context

DispatchLab separates interactive simulation from asynchronous experiment
execution. The browser remains responsible for live visualization and
deterministic local scenarios. Spring Boot provides the API boundary and
PostgreSQL persists both completed experiments and distributed job state.

```mermaid
flowchart LR
    Browser[Browser UI] -->|REST| API[Spring Boot API]
    Browser -->|Live simulation| Engine[Deterministic JS Engine]
    API -->|Transactional state| PostgreSQL[(PostgreSQL)]
    API -->|Job ID| RabbitMQ[(RabbitMQ)]
    RabbitMQ --> Worker1[Simulation Worker 1]
    RabbitMQ --> Worker2[Simulation Worker 2]
    Worker1 --> Engine
    Worker2 --> Engine
    Worker1 -->|Save result| PostgreSQL
    Worker2 -->|Save result| PostgreSQL
    API -->|Health and metrics| Prometheus[Prometheus]
```

## Runtime Units

### API

- validates HTTP requests;
- creates simulation jobs;
- enforces idempotency through `Idempotency-Key`;
- publishes work to RabbitMQ;
- exposes job status and experiment history.

### Simulation workers

- consume simulation job IDs;
- atomically claim one queued job;
- execute the same deterministic JavaScript engine used by the browser;
- persist the result and update the job state.
- remain horizontally scalable behind the same durable queue.

### PostgreSQL

PostgreSQL is the system of record for:

- experiments;
- job state;
- idempotency keys;
- worker ownership;
- attempt count;
- result linkage;
- failure details.

### RabbitMQ

RabbitMQ decouples request acceptance from CPU-intensive simulation execution.
The broker provides durable work delivery and a natural fan-out point for
multiple worker replicas.

## Job Lifecycle

```mermaid
stateDiagram-v2
    [*] --> QUEUED
    QUEUED --> RUNNING: worker claims job
    RUNNING --> COMPLETED: simulation and persistence succeed
    RUNNING --> FAILED: execution or persistence fails
    COMPLETED --> [*]
    FAILED --> [*]
```

Jobs are not rerun automatically after failure. This prevents silent duplicate
experiments while leaving an explicit retry policy to a future orchestrator.

## Consistency and Concurrency

- Job creation and outbox event creation occur in one database transaction.
- RabbitMQ publication is deferred to a scheduled outbox publisher.
- Publisher-confirmed publication is followed by an atomic outbox `PUBLISHED` update.
- If publication fails, the outbox remains pending and is retried with bounded backoff.
- After ten publication failures, the outbox entry and job become terminally `FAILED`.
- Simulation submissions validate supported algorithms and depot coordinates before persistence.
- `Idempotency-Key` values are limited to 128 characters and repeated keys must contain the same serialized request.
- Reusing an idempotency key with a different payload returns `409 Conflict`.
- Worker claims use a conditional PostgreSQL update.
- A worker claim moves `QUEUED -> RUNNING` and increments the attempt count.
- A `lease_epoch` prevents an expired worker from completing or retrying a reclaimed job.
- The outbox publisher claims events before publication to prevent concurrent replicas
  from publishing the same event.
- Stale `RUNNING` jobs are reclaimed after their lease and re-published through the outbox.
- Only one worker can transition `QUEUED -> RUNNING`.
- Idempotency keys are unique in PostgreSQL.
- Repeated submissions return the original job.
- Completed experiments and the job result reference are persisted separately;
  recovery behavior is observable through explicit job status.

## Reliability Boundaries

DispatchLab intentionally keeps the first distributed version small:

- PostgreSQL remains the single source of truth.
- RabbitMQ is a durable task channel, not a second database.
- Simulation workers are stateless.
- Browser and worker executions use the same simulation engine.
- Kubernetes is a deployment phase, not a local architecture requirement.

## Observability

Spring Boot Actuator exposes health and Prometheus metrics. Simulation jobs
increment completion and failure counters. Docker Compose exposes PostgreSQL,
RabbitMQ management, API, and worker processes for local diagnosis.

## Delivery Guarantees

The system provides at-least-once message delivery, not exactly-once delivery.
Consumers claim jobs in PostgreSQL before execution, so concurrent workers
cannot both execute a currently claimed job. Duplicate deliveries are safe
because only `QUEUED` or expired-lease `RUNNING` jobs can be claimed.

Worker processing uses manual acknowledgment:

- successful experiment persistence and job completion occur in one transaction;
- the RabbitMQ message is acknowledged only after that transaction completes;
- transient worker failures return the message through a 5-second retry queue;
- three attempts are the default maximum before terminal `FAILED`;
- terminal messages are acknowledged and copied to the dead-letter queue.

The system does not guarantee exactly-once processing if a broker or database
failure occurs at the acknowledgement boundary. Experiment data uses
idempotent job/result references, and operator investigation remains available
through failed jobs and the dead-letter queue.

## Anonymous Access Security

The public API is not an identity service. It therefore uses:

- a 1 MiB HTTP request limit;
- request-level algorithm and grid validation;
- 10 submissions per 60 seconds per direct peer by default;
- a 20-submission per-process concurrency ceiling;
- a 300-second simulation timeout;
- a 600-second worker lease;
- a three-attempt worker retry policy.

The IP limiter intentionally uses `HttpServletRequest.getRemoteAddr()`. It does
not trust `X-Forwarded-For` or other forwarding headers. A reverse proxy should
configure a trusted forwarding mechanism before deployment and the configured
limits should be treated as process-local, not a cluster-wide quota.
