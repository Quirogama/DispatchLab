package com.dispatchlab.api.simulation;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;
import java.util.List;
import java.util.UUID;

@Repository
public class JdbcSimulationJobRepository implements SimulationJobRepository {
    private final JdbcTemplate jdbcTemplate;
    private final int leaseSeconds;

    public JdbcSimulationJobRepository(
        JdbcTemplate jdbcTemplate,
        @Value("${dispatchlab.simulation.lease-seconds:600}") int leaseSeconds
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.leaseSeconds = leaseSeconds;
    }

    @Override
    public SimulationJob save(SimulationJob job) {
        try {
            jdbcTemplate.update(
                """
                INSERT INTO simulation_jobs (
                    id, idempotency_key, seed, duration_seconds, courier_count, request_json,
                    status, worker_id, attempt_count, error_message, result_experiment_id, lease_epoch,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                job.id().toString(),
                job.idempotencyKey(),
                job.seed(),
                job.durationSeconds(),
                job.courierCount(),
                job.requestJson(),
                job.status(),
                job.workerId(),
                job.attemptCount(),
                job.errorMessage(),
                job.resultExperimentId() == null ? null : job.resultExperimentId().toString(),
                job.leaseEpoch(),
                Timestamp.from(job.createdAt()),
                Timestamp.from(job.updatedAt())
            );
            return job;
        } catch (DuplicateKeyException exception) {
            throw exception;
        }
    }

    @Override
    public Optional<SimulationJob> findById(UUID id) {
        return jdbcTemplate.query(
            "SELECT * FROM simulation_jobs WHERE id = ?",
            (resultSet, rowNumber) -> map(resultSet),
            id.toString()
        ).stream().findFirst();
    }

    @Override
    public Optional<SimulationJob> findByIdempotencyKey(String idempotencyKey) {
        return jdbcTemplate.query(
            "SELECT * FROM simulation_jobs WHERE idempotency_key = ?",
            (resultSet, rowNumber) -> map(resultSet),
            idempotencyKey
        ).stream().findFirst();
    }

    @Override
    public boolean claim(UUID id, String workerId) {
        int updated = jdbcTemplate.update(
            """
            UPDATE simulation_jobs
            SET status = 'RUNNING',
                worker_id = ?,
                attempt_count = attempt_count + 1,
                lease_epoch = lease_epoch + 1,
                updated_at = ?
            WHERE id = ?
              AND (
                status = 'QUEUED'
                OR (
                  status = 'RUNNING'
                  AND updated_at <= ?
                )
              )
            """,
            workerId,
            Timestamp.from(Instant.now()),
            id.toString(),
            Timestamp.from(Instant.now().minusSeconds(leaseSeconds))
        );
        return updated == 1;
    }

    @Override
    public void complete(UUID id, UUID experimentId) {
        jdbcTemplate.update(
            """
            UPDATE simulation_jobs
            SET status = 'COMPLETED',
                result_experiment_id = ?,
                error_message = NULL,
                updated_at = ?
            WHERE id = ?
            """,
            experimentId.toString(),
            Timestamp.from(Instant.now()),
            id.toString()
        );
    }

    @Override
    public boolean completeIfLease(UUID id, UUID experimentId, int leaseEpoch) {
        int updated = jdbcTemplate.update(
            """
            UPDATE simulation_jobs
            SET status = 'COMPLETED',
                result_experiment_id = ?,
                error_message = NULL,
                updated_at = ?
            WHERE id = ?
              AND status = 'RUNNING'
              AND lease_epoch = ?
            """,
            experimentId.toString(),
            Timestamp.from(Instant.now()),
            id.toString(),
            leaseEpoch
        );
        return updated == 1;
    }

    @Override
    public void fail(UUID id, String errorMessage) {
        jdbcTemplate.update(
            """
            UPDATE simulation_jobs
            SET status = 'FAILED',
                error_message = ?,
                updated_at = ?
            WHERE id = ?
            """,
            errorMessage,
            Timestamp.from(Instant.now()),
            id.toString()
        );
    }

    @Override
    public void saveWithOutbox(SimulationJob job) {
        save(job);
        jdbcTemplate.update(
            """
            INSERT INTO simulation_outbox (
                id, job_id, routing_key, payload, status, attempt_count,
                available_at, last_error, created_at, published_at
            ) VALUES (?, ?, ?, ?, 'PENDING', 0, ?, NULL, ?, NULL)
            """,
            UUID.randomUUID().toString(),
            job.id().toString(),
            SimulationRabbitConfig.ROUTING_KEY,
            job.id().toString(),
            Timestamp.from(job.createdAt()),
            Timestamp.from(job.createdAt())
        );
    }

    @Override
    public List<SimulationOutbox> findPendingOutbox(int limit) {
        return jdbcTemplate.query(
            """
            SELECT * FROM simulation_outbox
            WHERE (
                status = 'PENDING'
                OR (status = 'CLAIMED' AND claimed_at <= ?)
              )
              AND available_at <= ?
            ORDER BY created_at
            LIMIT ?
            """,
            (resultSet, rowNumber) -> new SimulationOutbox(
                UUID.fromString(resultSet.getString("id")),
                UUID.fromString(resultSet.getString("job_id")),
                resultSet.getString("routing_key"),
                resultSet.getString("payload"),
                resultSet.getString("status"),
                resultSet.getInt("attempt_count"),
                resultSet.getTimestamp("available_at").toInstant(),
                resultSet.getString("last_error"),
                resultSet.getTimestamp("created_at").toInstant(),
                resultSet.getTimestamp("published_at") == null
                    ? null
                    : resultSet.getTimestamp("published_at").toInstant()
            ),
            Timestamp.from(Instant.now().minusSeconds(300)),
            Timestamp.from(Instant.now()),
            limit
        );
    }

    @Override
    public boolean claimOutbox(UUID outboxId, String publisherId) {
        int updated = jdbcTemplate.update(
            """
            UPDATE simulation_outbox
            SET status = 'CLAIMED',
                claimed_at = ?,
                claimed_by = ?
            WHERE id = ?
              AND (
                status = 'PENDING'
                OR (status = 'CLAIMED' AND claimed_at <= ?)
              )
            """,
            Timestamp.from(Instant.now()),
            publisherId,
            outboxId.toString(),
            Timestamp.from(Instant.now().minusSeconds(300))
        );
        return updated == 1;
    }

    @Override
    public int reclaimStaleOutbox(int leaseSeconds) {
        return jdbcTemplate.update(
            """
            UPDATE simulation_outbox
            SET status = 'PENDING',
                claimed_at = NULL,
                claimed_by = NULL,
                available_at = ?
            WHERE status = 'CLAIMED' AND claimed_at <= ?
            """,
            Timestamp.from(Instant.now()),
            Timestamp.from(Instant.now().minusSeconds(leaseSeconds))
        );
    }

    @Override
    public void markOutboxPublished(UUID outboxId) {
        jdbcTemplate.update(
            """
            UPDATE simulation_outbox
            SET status = 'PUBLISHED', published_at = ?, last_error = NULL
            WHERE id = ?
            """,
            Timestamp.from(Instant.now()),
            outboxId.toString()
        );
    }

    @Override
    public void markOutboxFailed(UUID outboxId, String errorMessage) {
        Integer attemptCount = jdbcTemplate.queryForObject(
            "SELECT attempt_count FROM simulation_outbox WHERE id = ?",
            Integer.class,
            outboxId.toString()
        );
        if (attemptCount != null && attemptCount + 1 >= 10) {
            String jobId = jdbcTemplate.queryForObject(
                "SELECT job_id FROM simulation_outbox WHERE id = ?",
                String.class,
                outboxId.toString()
            );
            jdbcTemplate.update(
                "UPDATE simulation_outbox SET status = 'FAILED', last_error = ?, attempt_count = attempt_count + 1 WHERE id = ?",
                errorMessage,
                outboxId.toString()
            );
            jdbcTemplate.update(
                "UPDATE simulation_jobs SET status = 'FAILED', error_message = ?, updated_at = ? WHERE id = ?",
                "Outbox publication exhausted",
                Timestamp.from(Instant.now()),
                jobId
            );
            return;
        }
        jdbcTemplate.update(
            """
            UPDATE simulation_outbox
            SET attempt_count = attempt_count + 1,
                available_at = ?,
                last_error = ?,
                status = 'PENDING',
                claimed_at = NULL,
                claimed_by = NULL
            WHERE id = ?
            """,
            Timestamp.from(Instant.now().plusSeconds(5)),
            errorMessage,
            outboxId.toString()
        );
    }

    @Override
    @Transactional
    public int reclaimStale(int leaseSeconds, int maxAttempts) {
        var staleJobs = jdbcTemplate.query(
            """
            SELECT id, attempt_count
            FROM simulation_jobs
            WHERE status = 'RUNNING'
              AND updated_at <= ?
            FOR UPDATE
            """,
            (resultSet, rowNumber) -> new Object[] {
                resultSet.getString("id"),
                resultSet.getInt("attempt_count")
            },
            Timestamp.from(Instant.now().minusSeconds(leaseSeconds))
        );
        if (staleJobs.isEmpty()) return 0;

        int reclaimed = 0;
        var now = Instant.now();
        for (var staleJob : staleJobs) {
            String id = (String) staleJob[0];
            int attemptCount = (int) staleJob[1];
            if (attemptCount >= maxAttempts) {
                reclaimed += jdbcTemplate.update(
                    """
                    UPDATE simulation_jobs
                    SET status = 'FAILED',
                        worker_id = NULL,
                        error_message = 'Worker lease expired after maximum attempts',
                        lease_epoch = lease_epoch + 1,
                        updated_at = ?
                    WHERE id = ? AND status = 'RUNNING'
                    """,
                    Timestamp.from(now),
                    id
                );
                continue;
            }

            int updated = jdbcTemplate.update(
                """
                UPDATE simulation_jobs
                SET status = 'QUEUED',
                    worker_id = NULL,
                    error_message = 'Worker lease expired',
                    lease_epoch = lease_epoch + 1,
                    updated_at = ?
                WHERE id = ? AND status = 'RUNNING'
                """,
                Timestamp.from(now),
                id
            );
            if (updated == 0) continue;

            jdbcTemplate.update(
                """
                INSERT INTO simulation_outbox (
                    id, job_id, routing_key, payload, status, attempt_count,
                    available_at, last_error, created_at, published_at
                ) VALUES (?, ?, ?, ?, 'PENDING', 0, ?, 'Worker lease expired', ?, NULL)
                """,
                UUID.randomUUID().toString(),
                id,
                SimulationRabbitConfig.ROUTING_KEY,
                id,
                Timestamp.from(now),
                Timestamp.from(now)
            );
            reclaimed += updated;
        }
        return reclaimed;
    }

    @Override
    public boolean retryOrFail(UUID id, String errorMessage, int maxAttempts) {
        var job = findById(id).orElse(null);
        if (job == null) return false;

        if (job.attemptCount() >= maxAttempts) {
            jdbcTemplate.update(
                """
                UPDATE simulation_jobs
                SET status = 'FAILED',
                    error_message = ?,
                    updated_at = ?
                WHERE id = ? AND status = 'RUNNING'
                """,
                errorMessage,
                Timestamp.from(Instant.now()),
                id.toString()
            );
            return true;
        }

        jdbcTemplate.update(
            """
            UPDATE simulation_jobs
            SET status = 'QUEUED',
                worker_id = NULL,
                error_message = ?,
                updated_at = ?
            WHERE id = ? AND status = 'RUNNING'
            """,
            errorMessage,
            Timestamp.from(Instant.now()),
            id.toString()
        );
        return false;
    }

    @Override
    public boolean retryOrFailIfLease(UUID id, String errorMessage, int maxAttempts, int leaseEpoch) {
        var job = findById(id).orElse(null);
        if (job == null || job.leaseEpoch() != leaseEpoch) return false;

        if (job.attemptCount() >= maxAttempts) {
            int updated = jdbcTemplate.update(
                """
                UPDATE simulation_jobs
                SET status = 'FAILED',
                    error_message = ?,
                    updated_at = ?
                WHERE id = ? AND status = 'RUNNING' AND lease_epoch = ?
                """,
                errorMessage,
                Timestamp.from(Instant.now()),
                id.toString(),
                leaseEpoch
            );
            return updated == 1;
        }

        jdbcTemplate.update(
            """
            UPDATE simulation_jobs
            SET status = 'QUEUED',
                worker_id = NULL,
                error_message = ?,
                updated_at = ?
            WHERE id = ? AND status = 'RUNNING' AND lease_epoch = ?
            """,
            errorMessage,
            Timestamp.from(Instant.now()),
            id.toString(),
            leaseEpoch
        );
        return false;
    }

    @Override
    public int countByStatus(String status) {
        Integer count = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM simulation_jobs WHERE status = ?",
            Integer.class,
            status
        );
        return count == null ? 0 : count;
    }

    private SimulationJob map(ResultSet resultSet) throws SQLException {
        String resultExperimentId = resultSet.getString("result_experiment_id");
        return new SimulationJob(
            UUID.fromString(resultSet.getString("id")),
            resultSet.getString("idempotency_key"),
            resultSet.getLong("seed"),
            resultSet.getInt("duration_seconds"),
            resultSet.getInt("courier_count"),
            resultSet.getString("request_json"),
            resultSet.getString("status"),
            resultSet.getString("worker_id"),
            resultSet.getInt("attempt_count"),
            resultSet.getString("error_message"),
            resultExperimentId == null ? null : UUID.fromString(resultExperimentId),
            resultSet.getInt("lease_epoch"),
            resultSet.getTimestamp("created_at").toInstant(),
            resultSet.getTimestamp("updated_at").toInstant()
        );
    }
}
