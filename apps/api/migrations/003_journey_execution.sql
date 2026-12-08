CREATE TABLE journeys (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE,
    name text NOT NULL,
    persona text NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    current_version_id uuid,
    revision integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE journey_versions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    journey_id uuid NOT NULL REFERENCES journeys(id),
    version text NOT NULL,
    schema_version text NOT NULL,
    source text NOT NULL,
    format text NOT NULL CHECK (format IN ('yaml','json')),
    source_sha256 text NOT NULL,
    semantic_sha256 text NOT NULL,
    compiled_plan jsonb NOT NULL,
    author_id uuid NOT NULL REFERENCES users(id),
    author text NOT NULL,
    notes text NOT NULL DEFAULT '',
    published_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (journey_id, version),
    UNIQUE (journey_id, id)
);
ALTER TABLE journeys ADD FOREIGN KEY (id, current_version_id) REFERENCES journey_versions(journey_id,id);
CREATE TABLE journey_drafts (
    journey_id uuid PRIMARY KEY REFERENCES journeys(id),
    base_version_id uuid,
    source text NOT NULL,
    format text NOT NULL CHECK (format IN ('yaml','json')),
    revision integer NOT NULL DEFAULT 1,
    author_id uuid NOT NULL REFERENCES users(id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (journey_id, base_version_id) REFERENCES journey_versions(journey_id,id)
);
CREATE TABLE run_batches (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    trigger_type text NOT NULL CHECK (trigger_type = 'MANUAL'),
    mode text NOT NULL CHECK (mode IN ('STANDARD','TRIAL')),
    actor_id uuid NOT NULL REFERENCES users(id),
    status text NOT NULL DEFAULT 'PENDING',
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id uuid NOT NULL REFERENCES run_batches(id),
    journey_id uuid NOT NULL REFERENCES journeys(id),
    journey_version_id uuid,
    journey_name text NOT NULL,
    version text,
    draft_source text,
    source_format text NOT NULL CHECK (source_format IN ('yaml','json')),
    source_sha256 text NOT NULL,
    environment_id uuid NOT NULL REFERENCES environments(id),
    environment_revision_id uuid NOT NULL,
    environment_name text NOT NULL,
    plan jsonb NOT NULL,
    plan_hash text NOT NULL,
    status text NOT NULL DEFAULT 'PENDING',
    created_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz,
    duration_ms integer,
    FOREIGN KEY (journey_id,journey_version_id) REFERENCES journey_versions(journey_id,id),
    FOREIGN KEY (environment_id,environment_revision_id) REFERENCES environment_revisions(environment_id,id),
    CHECK (num_nonnulls(journey_version_id,draft_source) = 1)
);
CREATE INDEX runs_batch_idx ON runs(batch_id);
CREATE TABLE run_variants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id uuid NOT NULL REFERENCES runs(id),
    browser text NOT NULL CHECK (browser = 'chromium'),
    viewport jsonb NOT NULL,
    runner_arch text NOT NULL CHECK (runner_arch = 'x86_64'),
    status text NOT NULL DEFAULT 'PENDING',
    reason text,
    lease_token uuid,
    lease_expires_at timestamptz,
    UNIQUE (run_id,browser,viewport,runner_arch)
);
CREATE INDEX run_variants_lease_idx ON run_variants(lease_expires_at) WHERE status = 'RUNNING';
CREATE TABLE step_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    variant_id uuid NOT NULL REFERENCES run_variants(id),
    step_key text NOT NULL,
    position integer NOT NULL,
    step jsonb NOT NULL,
    status text NOT NULL DEFAULT 'PENDING',
    duration_ms integer,
    final_url text,
    reason text,
    UNIQUE (variant_id, step_key),
    UNIQUE (variant_id, position)
);
CREATE TABLE step_attempts (
    step_run_id uuid NOT NULL REFERENCES step_runs(id),
    attempt_no integer NOT NULL,
    status text NOT NULL,
    started_at timestamptz NOT NULL,
    finished_at timestamptz NOT NULL,
    duration_ms integer NOT NULL,
    timeout_ms integer NOT NULL,
    error_code text,
    retryable boolean NOT NULL,
    PRIMARY KEY (step_run_id,attempt_no)
);
CREATE TABLE outbox_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    variant_id uuid NOT NULL UNIQUE REFERENCES run_variants(id),
    dispatched_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE idempotency_requests (
    actor_id uuid NOT NULL REFERENCES users(id),
    request_key text NOT NULL,
    request_sha256 text NOT NULL,
    batch_id uuid NOT NULL REFERENCES run_batches(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (actor_id,request_key)
);
