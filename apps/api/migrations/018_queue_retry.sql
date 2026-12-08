ALTER TABLE run_variants ADD COLUMN queue_retry_count integer NOT NULL DEFAULT 0 CHECK(queue_retry_count BETWEEN 0 AND 1);
ALTER TABLE run_variants ADD COLUMN queue_timeout_ms integer NOT NULL DEFAULT 60000 CHECK(queue_timeout_ms BETWEEN 1000 AND 3600000);

CREATE OR REPLACE FUNCTION expire_execution_queue() RETURNS boolean
LANGUAGE plpgsql AS $$
DECLARE candidate record;
BEGIN
    SELECT v.id,v.run_id,v.queue_retry_count,v.queue_timeout_ms,v.cancel_requested_at INTO candidate
    FROM run_variants v JOIN runs r ON r.id=v.run_id JOIN run_batches b ON b.id=r.batch_id
    WHERE v.status IN ('PENDING','QUEUED') AND v.queue_deadline_at <= now()
    ORDER BY v.queue_deadline_at LIMIT 1 FOR UPDATE OF b SKIP LOCKED;
    IF NOT FOUND THEN RETURN false; END IF;
    IF candidate.queue_retry_count=0 AND candidate.cancel_requested_at IS NULL THEN
        UPDATE run_variants SET queue_retry_count=1,reason='QUEUE_RETRY',status='QUEUED',
            queue_deadline_at=now()+candidate.queue_timeout_ms * interval '1 millisecond'
        WHERE id=candidate.id AND status IN ('PENDING','QUEUED') AND queue_retry_count=0 AND cancel_requested_at IS NULL;
        IF NOT FOUND THEN RETURN false; END IF;
        UPDATE outbox_events SET dispatched_at=NULL WHERE variant_id=candidate.id;
    ELSE
        UPDATE run_variants SET status='TIMED_OUT',reason='QUEUE_TIMEOUT'
            WHERE id=candidate.id AND status IN ('PENDING','QUEUED');
        IF NOT FOUND THEN RETURN false; END IF;
        UPDATE step_runs SET status='SKIPPED',reason='QUEUE_TIMEOUT' WHERE variant_id=candidate.id AND status='PENDING';
    END IF;
    PERFORM refresh_execution_status(candidate.run_id);
    RETURN true;
END;
$$;
