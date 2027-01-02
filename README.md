# DispatchLab

A lightweight urban dispatch simulation for testing routing, congestion, and real-time fleet behavior.

## Stack

- Java 25
- Spring Boot 3.5.16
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

Low, medium, and high demand generate 10, 15, and 30 orders per simulated hour.
The default two-hour scenario therefore creates 20, 30, or 60 orders,
respectively. Arrival times vary within each demand interval while preserving
its order count. Pickup and destination stations are sampled uniformly.
Traffic, demand, and service times are seeded and replayed unchanged across
strategies. These are explicit generic assumptions, not measurements calibrated
from a real city; results should be interpreted as controlled comparisons, not
field forecasts. Distance-based policies use shortest-distance routes;
Traffic-aware dispatch matches by estimated end-to-end travel time, request
age, and priority.

The human-response baselines model offers as fallible: independent acceptance
uses a 75% acceptance assumption and 12-28 second response time; incentive-based
self-selection uses 95% and 6-14 seconds. A declined offer is retried with a
different courier. These are scenario assumptions, not empirically calibrated
acceptance rates; self-selection still chooses offers centrally using the
priority bonus and estimated courier cost.

The simulator offers three synthetic street layouts on the same 15-by-6,
500-meter intersection grid: **Grid** is the baseline; **Radial + rings** adds
diagonal spokes and marked ring roads; and **River crossings** blocks crossings
of a central river except at three bridges. Since these layouts have different
road connectivity and total road length, compare dispatch strategies within
the same layout rather than treating results across layouts as equivalent.
They are illustrative archetypes, not mapped or calibrated real cities.

### Manhattan bicycle pilot

The optional **Manhattan · Midtown (bike network)** scenario uses a real,
bicycle-accessible OpenStreetMap street graph for the bounded Midtown area
`40.748,-74.015,40.765,-73.966`. The preprocessed graph contains 3,975
strongly connected road nodes and 5,289 directed road segments. Bicycle access
tags and one-way exceptions are applied before routing. OSM returns complete
road ways intersecting the query rectangle, so the routable graph retains some
geometry outside it; depots, food POIs and generated destinations are confined
to the rectangle. The map viewport is cropped to those simulation bounds while
the extra road geometry remains available for route continuity. OSM
restaurants, fast-food locations, food
courts and cafes provide weighted pickup-location proxies; destination nodes
and order volumes remain synthetic. These locations are not real delivery
orders or customer data.

The e-bike speed profile is derived from Citi Bike's November 2026 trip history.
It includes 127,350 routeable electric-bike trips whose start and end stations
fall inside the same Midtown bounds. For each trip, the shortest directed OSM
bicycle route between its stations is divided by the reported station-to-station
duration. The profile excludes trips outside 60–3,600 seconds, trips below
100 m, implausible speeds above 45 km/h, and stations more than 200 m from the
network. This is a conservative **effective mobility-speed proxy**, not a
measured ride trajectory or a delivery-courier speed: actual riders may take
longer routes, and bike-share trips do not represent courier behavior. The
overall proxy median is 15.34 km/h (p10 9.13, p90 23.38); the 16:00 and 17:00
hour medians are 14.72 and 14.45 km/h. The two-hour simulation starts at 16:00
using the source's hour values, without timezone conversion.

The map's spatial congestion baseline uses an NYC DOT E-ZPass Readers snapshot
aggregated over 15 minutes (`2026-12-31T23:59:29.000`). Of 87 active sensor
links, 46 are matched to 992 of 4,336 physical OSM road segments within 20 m.
Observed motor-vehicle speeds are converted to a congestion proxy relative to
road-class reference speeds; they are **not bicycle speeds** and do not
calibrate the Citi Bike e-bike profile. Unmatched segments use an explicit
prior based on OSM road class, intersection connectivity, and distance from
the simulation-area edge. Seeded local hotspots then vary the congestion
overlay during a run, identically across dispatch strategies. This combination
makes major connected corridors and measured slowdowns visible while keeping
the map's outer streets comparatively quieter. It is a spatially grounded
simulation input, not a live feed or a field forecast.

The OSM network and aggregate speed and traffic profiles are bundled under
`src/main/resources/static/data/`. Their source snapshots and processing
scripts are in `data/nyc-midtown/` and `scripts/`. To rebuild them:

```powershell
node scripts\build-nyc-bicycle-network.mjs
curl.exe -L "https://s3.amazonaws.com/tripdata/202611-citibike-tripdata.zip" -o data\nyc-midtown\202611-citibike-tripdata.zip
python scripts\derive-citibike-speed-profile.py data\nyc-midtown\202611-citibike-tripdata.zip
node scripts\derive-nyc-dot-traffic-profile.mjs
```

The traffic snapshot comes from NYC DOT's [E-ZPass Readers 2026 dataset](https://data.cityofnewyork.us/Transportation/EZ-Pass-Readers-2026/6a2s-2t65).

The Citi Bike archive is intentionally not committed; the profile script uses
Python's standard library and writes only aggregated hourly statistics. OSM
data is © OpenStreetMap contributors and is available under the
[ODbL](https://www.openstreetmap.org/copyright). Citi Bike trip data is provided
under its [Data Use Policy](https://www.citibikenyc.com/data-sharing-policy);
the project uses aggregated mobility statistics rather than redistributing
individual trip records. All city layouts should still be compared only against
strategies run on the same layout and workload.

Synthetic-layout runs play back two simulated hours in about 60 seconds.
Manhattan single-strategy runs use 500 ms steps at 240x playback; strategy
comparisons keep their existing 2-second simulation steps and group more steps
between map redraws. Playback tuning does not alter travel speeds, service
times, or SLA definitions.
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
The simulator's default seed, 58, is the closest to the four-policy Manhattan
metric average in an exploratory 20-seed sample; it is a representative example,
not a substitute for multi-seed analysis.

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
