ALTER TABLE run_batches DROP CONSTRAINT run_batches_trigger_type_check,
    ADD CHECK (trigger_type IN ('MANUAL', 'SCHEDULE', 'API', 'CI')),
    ADD COLUMN trigger_mode text CHECK (trigger_mode IN ('PLANNED', 'IMMEDIATE')),
    ADD COLUMN ci_context jsonb,
    ADD COLUMN previous_run_id uuid REFERENCES runs(id);
ALTER TABLE run_variants DROP CONSTRAINT run_variants_browser_check,
    DROP CONSTRAINT run_variants_runner_arch_check,
    ADD CHECK (browser IN ('chromium', 'firefox', 'webkit')),
    ADD CHECK (runner_arch IN ('x86_64', 'arm64', 'riscv64')),
    ADD COLUMN queue_deadline_at timestamptz,
    ADD COLUMN cancel_requested_at timestamptz;
ALTER TABLE runs ADD COLUMN cancel_requested_at timestamptz;
CREATE INDEX run_variants_queue_deadline_idx ON run_variants(queue_deadline_at) WHERE status IN ('PENDING', 'QUEUED');

CREATE TABLE runner_capabilities (
    id uuid PRIMARY KEY,
    arch text NOT NULL,
    browsers text[] NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE TABLE execution_rate_limits (
    origin text PRIMARY KEY,
    next_at timestamptz NOT NULL
);

CREATE TABLE run_schedules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    cron text NOT NULL,
    time_zone text NOT NULL,
    enabled boolean NOT NULL,
    template jsonb NOT NULL,
    actor_id uuid NOT NULL REFERENCES users(id),
    revision integer NOT NULL DEFAULT 1,
    next_run_at timestamptz,
    last_planned_at timestamptz,
    last_batch_id uuid REFERENCES run_batches(id),
    last_outcome text,
    last_error text
);
CREATE INDEX run_schedules_due_idx ON run_schedules(next_run_at) WHERE enabled;
CREATE TABLE schedule_occurrences (
    schedule_id uuid NOT NULL REFERENCES run_schedules(id),
    scheduled_for timestamptz NOT NULL,
    outcome text NOT NULL,
    batch_id uuid REFERENCES run_batches(id),
    error_code text,
    PRIMARY KEY (schedule_id, scheduled_for)
);

CREATE TABLE execution_tokens (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    actor_id uuid NOT NULL REFERENCES users(id),
    secret_hash text NOT NULL UNIQUE,
    scopes text[] NOT NULL,
    environment_ids uuid[] NOT NULL,
    repository text,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE run_batches ADD COLUMN execution_token_id uuid REFERENCES execution_tokens(id);

CREATE FUNCTION aggregate_execution_status(states text[]) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE
        WHEN 'RUNNING' = ANY(states) THEN 'RUNNING'
        WHEN 'QUEUED' = ANY(states) THEN 'QUEUED'
        WHEN 'PENDING' = ANY(states) THEN 'PENDING'
        WHEN 'FAILED' = ANY(states) THEN 'FAILED'
        WHEN 'TIMED_OUT' = ANY(states) THEN 'TIMED_OUT'
        WHEN 'CANCELLED' = ANY(states) THEN 'CANCELLED'
        ELSE 'PASSED'
    END;
$$;

CREATE FUNCTION expire_execution_queue() RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE
    candidate record;
BEGIN
    SELECT v.id,v.run_id INTO candidate
    FROM run_variants v JOIN runs r ON r.id=v.run_id JOIN run_batches b ON b.id=r.batch_id
    WHERE v.status IN ('PENDING','QUEUED') AND v.queue_deadline_at <= now()
    ORDER BY v.queue_deadline_at LIMIT 1 FOR UPDATE OF b SKIP LOCKED;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE run_variants SET status='TIMED_OUT',reason='QUEUE_TIMEOUT'
        WHERE id=candidate.id AND status IN ('PENDING','QUEUED');
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE step_runs SET status='SKIPPED',reason='QUEUE_TIMEOUT' WHERE variant_id=candidate.id AND status='PENDING';
    PERFORM refresh_execution_status(candidate.run_id);
    RETURN true;
END;
$$;

-- Call with the parent batch row locked before changing its variants.
CREATE FUNCTION refresh_execution_status(target_run uuid) RETURNS void
LANGUAGE sql AS $$
    UPDATE runs AS r SET status=variant_summary.status,
        started_at=CASE WHEN variant_summary.status='RUNNING' THEN COALESCE(r.started_at, now()) ELSE r.started_at END,
        finished_at=CASE WHEN variant_summary.status IN ('PASSED','FAILED','TIMED_OUT','CANCELLED') THEN COALESCE(r.finished_at,now()) END,
        duration_ms=CASE WHEN variant_summary.status IN ('PASSED','FAILED','TIMED_OUT','CANCELLED') THEN
            GREATEST(0, floor(extract(epoch FROM (now()-COALESCE(r.started_at, r.created_at)))*1000))::int END
    FROM (SELECT aggregate_execution_status(array_agg(status)) AS status FROM run_variants WHERE run_id=target_run) variant_summary
    WHERE r.id=target_run;
    UPDATE run_batches AS b SET status=(
        SELECT aggregate_execution_status(array_agg(r.status)) FROM runs r WHERE r.batch_id=b.id
    ) WHERE b.id=(SELECT batch_id FROM runs WHERE id=target_run);
$$;
