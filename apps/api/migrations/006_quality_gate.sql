ALTER TABLE run_variants ADD COLUMN started_at timestamptz, ADD COLUMN finished_at timestamptz;

UPDATE run_variants v SET started_at=r.started_at,finished_at=r.finished_at
FROM runs r
WHERE r.id=v.run_id AND r.finished_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM run_variants sibling WHERE sibling.run_id=v.run_id AND sibling.id<>v.id);

CREATE FUNCTION mark_variant_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status='RUNNING' THEN
        NEW.started_at := coalesce(OLD.started_at,clock_timestamp());
    ELSIF NEW.status IN ('PASSED','FAILED','TIMED_OUT','CANCELLED') THEN
        NEW.finished_at := coalesce(OLD.finished_at,clock_timestamp());
    END IF;
    RETURN NEW;
END
$$;
CREATE TRIGGER mark_variant_transition BEFORE UPDATE OF status ON run_variants
    FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION mark_variant_transition();

CREATE INDEX runs_dashboard_created_idx ON runs (created_at DESC,id DESC);
CREATE INDEX runs_dashboard_environment_idx ON runs (environment_id,created_at DESC);
CREATE INDEX runs_dashboard_site_policies_idx ON runs USING gin ((plan->'sitePolicies'));

CREATE VIEW variant_quality AS
SELECT v.id AS variant_id,
    CASE WHEN v.status IN ('FAILED','TIMED_OUT') OR (v.status='PASSED' AND coalesce(result.blocked,false)) THEN 'BLOCK'
         WHEN v.status<>'PASSED' OR result.recorded=0 THEN 'UNKNOWN'
         WHEN result.warning_count>0 THEN 'WARN'
         ELSE 'PASS' END AS quality,
    result.warning_count,result.categories,result.checks,result.missing_baseline
FROM run_variants v
CROSS JOIN LATERAL (
    SELECT count(*) FILTER (WHERE evidence.visual IS NOT NULL)::int AS recorded,
        coalesce(bool_or(rules.blocked),false) AS blocked,
        coalesce(sum(coalesce(rules.warning_count,0)+CASE WHEN evidence.visual->>'status' IN ('DIFFERENT','NO_BASELINE') THEN 1 ELSE 0 END),0)::int AS warning_count,
        ARRAY_REMOVE(ARRAY[
            CASE WHEN bool_or(rules.link_alert) THEN 'LINK' END,
            CASE WHEN bool_or(rules.dom_alert) THEN 'DOM' END,
            CASE WHEN bool_or(rules.a11y_alert) THEN 'A11Y' END,
            CASE WHEN bool_or(evidence.visual->>'status' IN ('DIFFERENT','NO_BASELINE')) THEN 'VISUAL' END],NULL) AS categories,
        ARRAY_REMOVE(ARRAY[
            CASE WHEN bool_or(rules.link_checked) THEN 'LINK' END,
            CASE WHEN bool_or(rules.dom_checked) THEN 'DOM' END,
            CASE WHEN bool_or(rules.a11y_checked) THEN 'A11Y' END,
            CASE WHEN bool_or(evidence.visual->>'status' IN ('MATCH','DIFFERENT','NO_BASELINE')) THEN 'VISUAL' END],NULL) AS checks,
        coalesce(bool_or(coalesce(evidence.visual->>'status','NOT_CAPTURED') NOT IN ('MATCH','DIFFERENT')),true) AS missing_baseline
    FROM step_runs s
    LEFT JOIN LATERAL (
        SELECT e.rules,e.visual FROM step_attempts a
        LEFT JOIN attempt_evidence e ON e.step_run_id=a.step_run_id AND e.attempt_no=a.attempt_no
        WHERE a.step_run_id=s.id ORDER BY a.attempt_no DESC LIMIT 1
    ) evidence ON true
    LEFT JOIN LATERAL (
        SELECT count(*) FILTER (WHERE rule->>'status'='WARN')::int AS warning_count,
            bool_or(rule->>'status'='FAIL') AS blocked,
            bool_or(rule->>'rule'='LINK' AND rule->>'status' IN ('WARN','FAIL')) AS link_alert,
            bool_or(rule->>'rule'='DOM' AND rule->>'status' IN ('WARN','FAIL')) AS dom_alert,
            bool_or(rule->>'rule'='A11Y' AND rule->>'status' IN ('WARN','FAIL')) AS a11y_alert,
            bool_or(rule->>'rule'='LINK' AND rule->>'status'<>'NOT_CAPTURED') AS link_checked,
            bool_or(rule->>'rule'='DOM' AND rule->>'status'<>'NOT_CAPTURED') AS dom_checked,
            bool_or(rule->>'rule'='A11Y' AND rule->>'status'<>'NOT_CAPTURED') AS a11y_checked
        FROM jsonb_array_elements(evidence.rules) rule
    ) rules ON true
    WHERE s.variant_id=v.id
) result;

CREATE TABLE gate_rules (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    repository text NOT NULL UNIQUE,
    current_version integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE gate_rule_versions (
    rule_id uuid NOT NULL REFERENCES gate_rules(id),
    version integer NOT NULL,
    policy jsonb NOT NULL,
    actor_id uuid NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (rule_id,version)
);
ALTER TABLE gate_rules ADD FOREIGN KEY (id,current_version) REFERENCES gate_rule_versions(rule_id,version) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE gate_reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id uuid NOT NULL UNIQUE REFERENCES run_batches(id),
    repository text NOT NULL,
    commit_sha text NOT NULL,
    git_ref text NOT NULL,
    pull_request_number integer,
    rule_id uuid,
    rule_version integer,
    status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PASS','WARN','BLOCK','SKIPPED')),
    summary jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    FOREIGN KEY (rule_id,rule_version) REFERENCES gate_rule_versions(rule_id,version) MATCH FULL
);
CREATE INDEX gate_reviews_pending_idx ON gate_reviews(created_at) WHERE status='PENDING';
CREATE INDEX gate_reviews_repository_idx ON gate_reviews(repository,created_at DESC);
