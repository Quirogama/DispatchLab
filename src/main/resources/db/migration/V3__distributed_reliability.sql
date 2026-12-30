ALTER TABLE simulation_jobs
    ADD COLUMN IF NOT EXISTS lease_epoch INTEGER NOT NULL DEFAULT 0;

ALTER TABLE simulation_outbox
    ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE simulation_outbox
    ADD COLUMN IF NOT EXISTS claimed_by VARCHAR(128);

ALTER TABLE simulation_jobs
    ADD CONSTRAINT chk_simulation_job_status
    CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED'));

ALTER TABLE simulation_jobs
    ADD CONSTRAINT chk_simulation_job_attempt_count
    CHECK (attempt_count >= 0);

ALTER TABLE simulation_jobs
    ADD CONSTRAINT chk_simulation_job_lease_epoch
    CHECK (lease_epoch >= 0);

ALTER TABLE simulation_outbox
    ADD CONSTRAINT chk_simulation_outbox_status
    CHECK (status IN ('PENDING', 'CLAIMED', 'PUBLISHED', 'FAILED'));

ALTER TABLE simulation_outbox
    ADD CONSTRAINT chk_simulation_outbox_attempt_count
    CHECK (attempt_count >= 0);

CREATE UNIQUE INDEX IF NOT EXISTS uq_simulation_jobs_result_experiment
    ON simulation_jobs(result_experiment_id);

ALTER TABLE simulation_jobs
    ADD CONSTRAINT fk_simulation_jobs_result_experiment
    FOREIGN KEY (result_experiment_id) REFERENCES experiments(id);

