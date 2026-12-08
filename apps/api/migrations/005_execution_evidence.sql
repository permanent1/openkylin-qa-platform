CREATE TABLE attempt_evidence (
    step_run_id uuid NOT NULL,
    attempt_no integer NOT NULL,
    rules jsonb NOT NULL,
    visual jsonb NOT NULL,
    network jsonb NOT NULL,
    console jsonb NOT NULL,
    baseline_scope text,
    page_url text,
    PRIMARY KEY (step_run_id, attempt_no),
    FOREIGN KEY (step_run_id, attempt_no) REFERENCES step_attempts(step_run_id, attempt_no)
);

CREATE TABLE artifacts (
    id uuid PRIMARY KEY,
    variant_id uuid NOT NULL REFERENCES run_variants(id),
    step_run_id uuid,
    attempt_no integer,
    kind text NOT NULL CHECK (kind IN ('SCREENSHOT_CURRENT','SCREENSHOT_BASELINE','SCREENSHOT_DIFF','TRACE','DOM','DOM_DIFF','NETWORK','CONSOLE')),
    availability text NOT NULL CHECK (availability IN ('AVAILABLE','NOT_CAPTURED','UPLOAD_FAILED','RESTRICTED','EXPIRED')),
    object_key text UNIQUE,
    size_bytes integer,
    sha256 text,
    expires_at timestamptz,
    FOREIGN KEY (step_run_id, attempt_no) REFERENCES attempt_evidence(step_run_id, attempt_no),
    CHECK ((kind='TRACE' AND step_run_id IS NULL AND attempt_no IS NULL) OR
        (kind<>'TRACE' AND step_run_id IS NOT NULL AND attempt_no IS NOT NULL)),
    UNIQUE NULLS NOT DISTINCT (variant_id, step_run_id, attempt_no, kind)
);

CREATE TABLE visual_baselines (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scope text NOT NULL,
    artifact_id uuid NOT NULL UNIQUE REFERENCES artifacts(id),
    dom_artifact_id uuid REFERENCES artifacts(id),
    status text NOT NULL DEFAULT 'CANDIDATE' CHECK (status IN ('CANDIDATE','APPROVED','REJECTED','SUPERSEDED')),
    created_by uuid NOT NULL REFERENCES users(id),
    decided_by uuid REFERENCES users(id),
    reason text,
    created_at timestamptz NOT NULL DEFAULT now(),
    decided_at timestamptz,
    superseded_at timestamptz
);
CREATE UNIQUE INDEX visual_baselines_active_idx ON visual_baselines(scope) WHERE status='APPROVED';

CREATE VIEW artifact_index AS
SELECT id,variant_id,step_run_id,attempt_no,kind,object_key,size_bytes AS "sizeBytes",sha256,expires_at AS "expiresAt",
    CASE WHEN availability='AVAILABLE' AND expires_at <= now() THEN 'EXPIRED' ELSE availability END AS availability
FROM artifacts;
