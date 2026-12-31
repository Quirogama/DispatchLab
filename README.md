# DispatchLab

A lightweight urban dispatch simulation for testing routing, congestion, and real-time fleet behavior.

## Stack

- Java 25
- Spring Boot 3.5.5
- Maven
- Docker

## Simulation assumptions

The default map represents a generic 7.5 km by 3 km urban delivery district:
15 by 6 intersections with 500 m between adjacent intersections. Couriers travel
at up to 25 km/h in free-flow conditions. For an effective traffic index `t`,
speed is `25 / (1 + 0.45 * max(t - 0.2, 0))` km/h. The model includes a
randomized 2-5 minute restaurant pickup wait, a 45-120 second delivery handoff,
and a 30-minute customer-facing SLA measured from order creation. Completed
late deliveries and outstanding orders past their SLA count as misses.

Low, medium, and high demand generate 10, 20, and 30 orders per simulated hour.
The default two-hour scenario therefore creates 20, 40, or 60 orders,
respectively. Arrival times vary within each demand interval while preserving
its order count. Pickup and destination stations are sampled uniformly.
Traffic, demand, and service times are seeded and replayed unchanged across
strategies. These are explicit generic assumptions, not measurements calibrated
from a real city; results should be interpreted as controlled comparisons, not
field forecasts. Distance-based policies use shortest-distance routes;
Traffic-aware dispatch matches by estimated end-to-end travel time, request
age, and priority.

The simulator offers three synthetic street layouts on the same 15-by-6,
500-meter intersection grid: **Grid** is the baseline; **Radial + rings** adds
diagonal spokes and marked ring roads; and **River crossings** blocks crossings
of a central river except at three bridges. Since these layouts have different
road connectivity and total road length, compare dispatch strategies within
the same layout rather than treating results across layouts as equivalent.
They are illustrative archetypes, not mapped or calibrated real cities.

Individual runs play back two simulated hours in about 60 seconds. This display
speed does not change simulated travel speeds, service times, or SLA metrics.
Couriers are assumed to remain on duty for the full two-hour scenario; breaks,
shift changes, and fatigue are not modeled.

## Project structure

```text
src/
  main/
    java/com/dispatchlab/
      DispatchLabApplication.java
      api/
        HealthController.java
    resources/
      application.yml
      static/
        app.js
        metrics.js
        dispatch-logic.js
        index.html
        simulator.html
        styles.css
  test/
    java/com/dispatchlab/
      DispatchLabApplicationTests.java
tests/
  dispatch-logic.test.mjs
  metrics.test.mjs
```

The repository root intentionally contains only project-level files: build
configuration, container setup, the Maven wrapper, and the JavaScript test
entry points. Application code remains under `src/`, while project
documentation lives under `docs/`.

## Run with Docker (recommended)

From the project root:

```bash
copy .env.example .env
# Replace the local database password in .env if desired
# Replace the local RabbitMQ credentials in .env as well
docker compose up --build
```

Compose reads database credentials from `.env`; credentials are intentionally
not stored in the repository. On macOS/Linux, use `cp .env.example .env`
instead of `copy`.

Then open:

```text
http://localhost:8080
```

The application sends `Cache-Control: no-store` for its HTML, CSS, and
JavaScript resources, so a normal browser refresh requests the current files.

### Automatic updates while developing

To keep the container running and automatically sync HTML, CSS, and JavaScript
changes without rebuilding the image, use:

```bash
docker compose watch
```

On Windows, double-click `run.bat` or `watch.bat`. The first run builds the
image; later changes to Java source, application configuration, `schema.sql`,
`pom.xml`, or the Dockerfile rebuild the application container. The PostgreSQL
volume is preserved.

### Windows one-click launcher

Double-click `run.bat` in the project folder. It builds and starts the app with
Docker Compose. Keep the window open while using DispatchLab; press `Ctrl+C` to
stop it.

## Deploy the public demo with Render and Neon

The public demo uses one Docker web service on Render and a hosted PostgreSQL
database on Neon. This deployment keeps the simulation and experiment API
available without a RabbitMQ worker service or a paid database.

1. Create a free Neon project and database.
2. Copy the Neon PostgreSQL connection parameters.
3. Create a free Render account.
4. Push this repository to GitHub.
5. In Render, select **New > Blueprint** and choose the repository.
6. Render will read `render.yaml` and request the database values.
7. Set these environment variables in Render:

```text
DB_URL=jdbc:postgresql://<neon-host>/<database>?sslmode=require
DB_USERNAME=<neon-user>
DB_PASSWORD=<neon-password>
DISPATCHLAB_WORKER_ENABLED=false
```

Use the JDBC values shown in Neon rather than a plain PostgreSQL URL:

```text
jdbc:postgresql://ep-example.us-east-2.aws.neon.tech/neondb?sslmode=require
```

After deployment, verify:

```text
https://<your-render-name>.onrender.com/
https://<your-render-name>.onrender.com/simulator.html
https://<your-render-name>.onrender.com/api/health
https://<your-render-name>.onrender.com/api/health/ready
```

The free public demo does not start distributed RabbitMQ workers.
The browser simulation and synchronous experiment recording remain available.

## Alternative: local run with Maven

If you prefer to run it directly on your machine:

```bash
.\mvnw.cmd spring-boot:run
```

Then open:

```text
http://localhost:8080
```

## Verify

```bash
.\mvnw.cmd test
```

JavaScript unit and engine tests:

```powershell
$env:Path = "C:\Program Files\nodejs;" + $env:Path
npm test
npm run build
```

## Reproducibility and distributed guarantees

- Browser and worker executions use a fixed 2-second simulation step.
- Seeds are preserved exactly within the validated safe-integer API range.
- Scenario requests are pre-generated once and replayed unchanged across policies.
- Worker completion is fenced with a database lease epoch.
- The outbox is claimed before publication and retried with bounded backoff.
- The system is at-least-once, not exactly-once: duplicate broker deliveries are
  expected and protected by database state transitions.

The project targets Java 25. The Maven Wrapper downloads the pinned Maven
version so the build does not depend on a global Maven installation.

The same checks run in GitHub Actions on every push and pull request:

```bash
node --test tests/dispatch-logic.test.mjs tests/metrics.test.mjs
.\mvnw.cmd test
docker build --tag dispatchlab:ci .
```

The Docker image build skips Maven tests because CI runs them separately. It
caches Maven dependencies before copying application sources and uses the
prebuilt Node runtime rather than installing Node/npm with `apt` during every
image rebuild.

The JavaScript suite can also be run through the project scripts:

```bash
npm run build
npm test
```

The simulation engine is deterministic for a given seed and scenario. Policy
comparisons pre-generate the same request workload for every strategy, then
advance each run for the same simulated duration. This prevents a faster
policy from accidentally receiving a different demand stream.

After a comparison finishes, use **Open analysis dashboard** to open the
standalone `/dashboard.html` operations view. It presents throughput and
quality charts, a complete trade-off matrix, and automatically generated
insights. The latest comparison is kept in browser `localStorage`, so it
remains available in the same browser session, and can be exported as JSON.

## Experiment API

The simulator can save recorded runs through Spring Boot:

```text
POST /api/experiments
GET  /api/experiments?limit=25
GET  /api/experiments/{id}
```

`limit` defaults to 25 and is capped at 100. The API rejects unsupported
dispatch algorithms, inconsistent courier counts, impossible waiting/pending
relationships, and invalid metric ranges with structured `400` responses.

Experiment results are persisted in PostgreSQL when the application is run with
Docker Compose. The JDBC repository is behind an interface so the storage
boundary can evolve without changing the API or service layer. Tests use an
isolated in-memory H2 database.

Simulation jobs are cross-validated before submission: algorithms must be
supported, depot coordinates must fit the selected grid, and idempotency keys
may contain at most 128 characters. Reusing a key with a different payload
returns `409 Conflict`.

## Distributed experiment jobs

For repeatable benchmark execution outside the browser, submit a job:

```text
POST /api/v1/simulation-jobs
Idempotency-Key: benchmark-90210
```

The API validates the scenario, persists a `QUEUED` job, and publishes it to
RabbitMQ. Stateless worker replicas claim and execute the job, persist the
experiment result, and expose the final state:

```text
GET /api/v1/simulation-jobs/{id}
```

The job lifecycle is `QUEUED -> RUNNING -> COMPLETED | FAILED`. PostgreSQL
controls idempotency and worker claims, while RabbitMQ decouples submission
from CPU-intensive execution. The Docker Compose stack starts two
`simulation-worker` replicas by default.

Jobs are persisted with a transactional outbox. A scheduled publisher sends
outbox events with publisher confirmations and retries pending publication.
Workers manually acknowledge RabbitMQ deliveries only after result persistence
and job completion commit together. The system provides at-least-once delivery,
bounded retries, stale-lease recovery, and a dead-letter queue; it does not claim
exactly-once processing.

See [the architecture guide](docs/ARCHITECTURE.md) and
[ADR-001](docs/ADR-001-distributed-experiment-workers.md) for the concurrency,
consistency and trade-off decisions.

The Compose setup creates a named PostgreSQL volume, so saved experiments
survive application restarts. To remove local data intentionally, run
`docker compose down -v`.

The public demo does not require an account. Experiment submissions are
validated server-side, result history queries are capped to 100 records, and
the service exposes separate liveness and database readiness checks:

```text
GET /api/health
GET /api/health/ready
```

The demo is intentionally anonymous for fast portfolio review. A future
multi-user deployment should add identity, ownership, rate limiting, and
managed secret storage before exposing experiment history as a shared service.

For local Maven commands on Windows, Java 25 is required. The repository
includes a VS Code JDK configuration and a `.java-version` file. Verify or
repair the local Java environment with:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-java.ps1 -SetEnvironment
```

Close and reopen the terminal after changing `JAVA_HOME`. Then verify Maven:

```powershell
java -version
.\mvnw.cmd --version
.\mvnw.cmd test
```
