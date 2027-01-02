package com.dispatchlab;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.jdbc.core.JdbcTemplate;
import com.dispatchlab.api.simulation.SimulationJobRepository;
import com.dispatchlab.api.simulation.SimulationJob;
import java.time.Instant;

import java.util.UUID;
import java.util.Objects;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class DispatchLabApplicationTests {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private SimulationJobRepository jobRepository;

    @MockitoBean
    private RabbitTemplate rabbitTemplate;

    @Test
    void contextLoads() {
    }

    @Test
    void healthEndpointReportsServiceStatus() throws Exception {
        mockMvc.perform(get("/api/health"))
            .andExpect(status().isOk())
            .andExpect(header().string("X-Content-Type-Options", "nosniff"))
            .andExpect(header().string("X-Frame-Options", "DENY"))
            .andExpect(header().exists("X-Correlation-ID"))
            .andExpect(content().json("{\"status\":\"UP\"}"));
    }

    @Test
    void readinessEndpointReportsDatabaseStatus() throws Exception {
        mockMvc.perform(get("/api/health/ready"))
            .andExpect(status().isOk())
            .andExpect(content().json("{\"status\":\"READY\",\"database\":\"UP\"}"));
    }

    @Test
    void experimentsCanBeCreatedAndRetrieved() throws Exception {
        var payload = """
            {
              "seed": 90210,
              "durationSeconds": 7200,
              "courierCount": 6,
              "results": [{
                "algorithm": "First available courier",
                "couriers": 6,
                "delivered": 12,
                "waiting": 2,
                "pending": 4,
                "assigned": 14,
                "averageDistance": 8.5,
                "plannedAverageDistance": 8.9,
                "averagePickupTime": 12.2,
                "p95DeliveryTime": 75.0,
                "serviceLevel": 91.0,
                "utilization": 64.0,
                "rating": 4.7
              }]
            }
            """;

        var result = mockMvc.perform(post("/api/experiments")
                .contentType("application/json")
                .content(payload))
            .andExpect(status().isCreated())
            .andExpect(header().exists("Location"))
            .andExpect(jsonPath("$.id").isNotEmpty())
            .andExpect(jsonPath("$.durationSeconds").value(7200))
            .andExpect(jsonPath("$.results.length()").value(1))
            .andReturn();

        String idValue = Objects.requireNonNull(
            com.jayway.jsonpath.JsonPath.read(
                result.getResponse().getContentAsString(),
                "$.id"
            ).toString(),
            "Experiment id must not be null"
        );
        var id = UUID.fromString(idValue);

        mockMvc.perform(get("/api/experiments/{id}", id))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.seed").value(90210))
            .andExpect(jsonPath("$.results[0].algorithm").value("First available courier"));

        mockMvc.perform(get("/api/experiments").param("limit", "1"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.length()").value(1));
    }

    @Test
    void invalidExperimentIsRejected() throws Exception {
        mockMvc.perform(post("/api/experiments")
                .contentType("application/json")
                .content("""
                    {"seed": 1, "durationSeconds": 0, "courierCount": 2, "results": []}
                    """))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("Request validation failed"))
            .andExpect(jsonPath("$.details.length()").value(2));
    }

    @Test
    void malformedJsonReturnsStructuredBadRequest() throws Exception {
        mockMvc.perform(post("/api/experiments")
                .contentType("application/json")
                .content("{"))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("Request body is missing or malformed"));
    }

    @Test
    void invalidResultRangesAreRejected() throws Exception {
        mockMvc.perform(post("/api/experiments")
                .contentType("application/json")
                .content("""
                    {
                      "seed": 1,
                      "durationSeconds": 60,
                      "courierCount": 2,
                      "results": [{
                        "algorithm": "traffic",
                        "couriers": 2,
                        "delivered": 1,
                        "waiting": 0,
                        "pending": 0,
                        "assigned": 1,
                        "averageDistance": 1.0,
                        "plannedAverageDistance": 1.0,
                        "averagePickupTime": 1.0,
                        "p95DeliveryTime": 1.0,
                        "serviceLevel": 101.0,
                        "utilization": 50.0,
                        "rating": 4.0
                      }]
                    }
                    """))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("Request validation failed"));
    }

    @Test
    void semanticallyInvalidResultsAreRejected() throws Exception {
        mockMvc.perform(post("/api/experiments")
                .contentType("application/json")
                .content("""
                    {
                      "seed": 1,
                      "durationSeconds": 60,
                      "courierCount": 2,
                      "results": [{
                        "algorithm": "traffic",
                        "couriers": 4,
                        "delivered": 3,
                        "waiting": 2,
                        "pending": 1,
                        "assigned": 2,
                        "averageDistance": 1.0,
                        "plannedAverageDistance": 1.0,
                        "averagePickupTime": 1.0,
                        "p95DeliveryTime": 1.0,
                        "serviceLevel": 50.0,
                        "utilization": 50.0,
                        "rating": 4.0
                      }]
                    }
                    """))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("Result courier count must match the experiment courier count"));
    }

    @Test
    void experimentListRejectsUnsafeLimits() throws Exception {
        mockMvc.perform(get("/api/experiments").param("limit", "101"))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("Limit must be between 1 and 100"));
    }

    @Test
    void simulationJobsRejectOutOfGridDepots() throws Exception {
        mockMvc.perform(post("/api/v1/simulation-jobs")
                .contentType("application/json")
                .content("""
                    {
                      "seed": 90210,
                      "durationSeconds": 180,
                      "courierCount": 6,
                      "grid": {"columns": 15, "rows": 6},
                      "depots": [{"x": 15, "y": 1}],
                      "demandDelay": 34,
                      "algorithms": ["independent"],
                      "stepMilliseconds": 2000
                    }
                    """))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("Depot coordinates must be inside the simulation grid"));
    }

    @Test
    void sameIdempotencyKeyRequiresTheSamePayload() throws Exception {
        var firstPayload = """
            {
              "seed": 90210,
              "durationSeconds": 180,
              "courierCount": 6,
              "grid": {"columns": 15, "rows": 6},
              "depots": [{"x": 1, "y": 1}],
              "demandDelay": 34,
              "algorithms": ["independent"],
              "stepMilliseconds": 2000
            }
            """;
        var secondPayload = Objects.requireNonNull(
            firstPayload.replace("\"courierCount\": 6", "\"courierCount\": 7"),
            "Modified test payload must not be null"
        );

        mockMvc.perform(post("/api/v1/simulation-jobs")
                .header("Idempotency-Key", "conflict-test")
                .contentType("application/json")
                .content(firstPayload))
            .andExpect(status().isAccepted());

        mockMvc.perform(post("/api/v1/simulation-jobs")
                .header("Idempotency-Key", "conflict-test")
                .contentType("application/json")
                .content(secondPayload))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.message").value("Idempotency-Key was already used with a different request"));
    }

    @Test
    void simulationJobSubmissionAlsoCreatesAnOutboxEvent() throws Exception {
        var payload = """
            {
              "seed": 90210,
              "durationSeconds": 180,
              "courierCount": 6,
              "grid": {"columns": 15, "rows": 6},
              "depots": [{"x": 1, "y": 1}],
              "demandDelay": 34,
              "algorithms": ["independent"],
              "stepMilliseconds": 2000
            }
            """;

        mockMvc.perform(post("/api/v1/simulation-jobs")
                .header("Idempotency-Key", "outbox-test")
                .contentType("application/json")
                .content(payload))
            .andExpect(status().isAccepted());

        Integer outboxCount = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM simulation_outbox WHERE status = 'PENDING'",
            Integer.class
        );
        org.junit.jupiter.api.Assertions.assertTrue(outboxCount != null && outboxCount >= 1);
    }

    @Test
    void concurrentWorkerClaimsOnlyAllowOneWorker() {
        var now = Instant.now();
        var id = UUID.randomUUID();
        jobRepository.saveWithOutbox(new SimulationJob(
            id,
            "claim-test",
            90210,
            180,
            6,
            "{}",
            "QUEUED",
            null,
            0,
            null,
            null,
            0,
            now,
            now
        ));

        assertTrue(jobRepository.claim(id, "worker-a"));
        assertFalse(jobRepository.claim(id, "worker-b"));
    }

    @Test
    void staleWorkerCannotCompleteAfterLeaseReclamation() {
        var now = Instant.now();
        var id = UUID.randomUUID();
        var experimentId = UUID.randomUUID();
        jdbcTemplate.update(
            """
            INSERT INTO experiments (id, seed, duration_seconds, courier_count, created_at, results_json)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            experimentId.toString(),
            90210,
            180,
            6,
            java.sql.Timestamp.from(now),
            "[]"
        );
        jobRepository.saveWithOutbox(new SimulationJob(
            id,
            "lease-fence-test",
            90210,
            180,
            6,
            "{}",
            "QUEUED",
            null,
            0,
            null,
            null,
            0,
            now,
            now
        ));

        assertTrue(jobRepository.claim(id, "worker-a"));
        var firstLease = jobRepository.findById(id).orElseThrow();
        jdbcTemplate.update(
            "UPDATE simulation_jobs SET updated_at = ? WHERE id = ?",
            java.sql.Timestamp.from(Instant.now().minusSeconds(3600)),
            id.toString()
        );
        assertTrue(jobRepository.claim(id, "worker-b"));
        var secondLease = jobRepository.findById(id).orElseThrow();

        assertFalse(jobRepository.completeIfLease(
            id,
            experimentId,
            firstLease.leaseEpoch()
        ));
        assertTrue(jobRepository.completeIfLease(
            id,
            experimentId,
            secondLease.leaseEpoch()
        ));
    }

    @Test
    void staleLeaseIsRequeuedUntilMaximumAttempts() {
        var now = Instant.now();
        var id = UUID.randomUUID();
        jobRepository.saveWithOutbox(new SimulationJob(
            id,
            "lease-requeue-test",
            90210,
            180,
            6,
            "{}",
            "QUEUED",
            null,
            1,
            null,
            null,
            0,
            now,
            now
        ));
        assertTrue(jobRepository.claim(id, "worker-a"));
        jdbcTemplate.update(
            "UPDATE simulation_jobs SET updated_at = ? WHERE id = ?",
            java.sql.Timestamp.from(Instant.now().minusSeconds(3600)),
            id.toString()
        );

        assertTrue(jobRepository.reclaimStale(600, 3) >= 1);
        var reclaimed = jobRepository.findById(id).orElseThrow();
        assertEquals("QUEUED", reclaimed.status());
        assertEquals(2, reclaimed.leaseEpoch());
        Integer outboxCount = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM simulation_outbox WHERE job_id = ? AND status = 'PENDING'",
            Integer.class,
            id.toString()
        );
        assertTrue(outboxCount != null && outboxCount >= 1);
    }

    @Test
    void staleLeaseBecomesFailedAfterMaximumAttempts() {
        var now = Instant.now();
        var id = UUID.randomUUID();
        jobRepository.saveWithOutbox(new SimulationJob(
            id,
            "lease-terminal-test",
            90210,
            180,
            6,
            "{}",
            "QUEUED",
            null,
            3,
            null,
            null,
            0,
            now,
            now
        ));
        assertTrue(jobRepository.claim(id, "worker-a"));
        jdbcTemplate.update(
            "UPDATE simulation_jobs SET updated_at = ? WHERE id = ?",
            java.sql.Timestamp.from(Instant.now().minusSeconds(3600)),
            id.toString()
        );

        assertTrue(jobRepository.reclaimStale(600, 3) >= 1);
        var reclaimed = jobRepository.findById(id).orElseThrow();
        assertEquals("FAILED", reclaimed.status());
        assertEquals("Worker lease expired after maximum attempts", reclaimed.errorMessage());
    }

    @Test
    void outboxClaimOnlyAllowsOnePublisher() {
        var now = Instant.now();
        var id = UUID.randomUUID();
        jobRepository.saveWithOutbox(new SimulationJob(
            id,
            "outbox-claim-test",
            90210,
            180,
            6,
            "{}",
            "QUEUED",
            null,
            0,
            null,
            null,
            0,
            now,
            now
        ));

        var eventId = jdbcTemplate.queryForObject(
            "SELECT id FROM simulation_outbox WHERE job_id = ?",
            String.class,
            id.toString()
        );
        var outboxId = UUID.fromString(eventId);

        assertTrue(jobRepository.claimOutbox(outboxId, "publisher-a"));
        assertFalse(jobRepository.claimOutbox(outboxId, "publisher-b"));
    }

    @Test
    void simulationJobsAreAcceptedIdempotently() throws Exception {
        var payload = """
            {
              "seed": 90210,
              "durationSeconds": 180,
              "courierCount": 6,
              "grid": {"columns": 15, "rows": 6},
              "depots": [
                {"x": 1, "y": 1},
                {"x": 13, "y": 1},
                {"x": 2, "y": 4},
                {"x": 12, "y": 4}
              ],
              "demandDelay": 34,
              "algorithms": ["independent", "traffic", "self_selection"],
              "stepMilliseconds": 2000
            }
            """;

        var result = mockMvc.perform(post("/api/v1/simulation-jobs")
                .header("Idempotency-Key", "portfolio-test-1")
                .contentType("application/json")
                .content(payload))
            .andExpect(status().isAccepted())
            .andExpect(header().exists("Location"))
            .andExpect(jsonPath("$.status").value("QUEUED"))
            .andReturn();

        var id = com.jayway.jsonpath.JsonPath.read(
            result.getResponse().getContentAsString(),
            "$.id"
        ).toString();

        mockMvc.perform(post("/api/v1/simulation-jobs")
                .header("Idempotency-Key", "portfolio-test-1")
                .contentType("application/json")
                .content(payload))
            .andExpect(status().isAccepted())
            .andExpect(jsonPath("$.id").value(id));

        mockMvc.perform(get("/api/v1/simulation-jobs/{id}", UUID.fromString(id)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("QUEUED"));
    }

    @Test
    void concurrentSamePayloadIdempotencyCreatesOneJob() throws Exception {
        String payload = """
            {
              "seed": 424242,
              "durationSeconds": 180,
              "courierCount": 6,
              "grid": {"columns": 15, "rows": 6},
              "depots": [{"x": 1, "y": 1}],
              "demandDelay": 34,
              "algorithms": ["independent"],
              "stepMilliseconds": 2000
            }
            """;
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Future<Integer> first = executor.submit(() -> mockMvc.perform(post("/api/v1/simulation-jobs")
                    .header("Idempotency-Key", "concurrent-idempotency-test")
                    .contentType("application/json")
                    .content(payload))
                .andReturn().getResponse().getStatus());
            Future<Integer> second = executor.submit(() -> mockMvc.perform(post("/api/v1/simulation-jobs")
                    .header("Idempotency-Key", "concurrent-idempotency-test")
                    .contentType("application/json")
                    .content(payload))
                .andReturn().getResponse().getStatus());

            assertEquals(202, first.get());
            assertEquals(202, second.get());
            assertEquals(1, jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM simulation_jobs WHERE idempotency_key = ?",
                Integer.class,
                "concurrent-idempotency-test"
            ));
        } finally {
            executor.shutdownNow();
        }
    }
}
