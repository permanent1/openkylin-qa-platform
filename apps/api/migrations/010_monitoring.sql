CREATE TABLE monitor_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
  environment_id uuid NOT NULL REFERENCES environments(id), journey_version_id uuid NOT NULL REFERENCES journey_versions(id),
  enabled boolean NOT NULL, interval_minutes integer NOT NULL CHECK(interval_minutes BETWEEN 30 AND 10080),
  max_retries integer NOT NULL CHECK(max_retries BETWEEN 0 AND 2),
  failure_threshold integer NOT NULL CHECK(failure_threshold BETWEEN 1 AND 10),
  recovery_threshold integer NOT NULL CHECK(recovery_threshold BETWEEN 1 AND 10),
  actor_id uuid NOT NULL REFERENCES users(id), revision integer NOT NULL DEFAULT 1,
  state text NOT NULL DEFAULT 'UNKNOWN' CHECK(state IN ('UNKNOWN','HEALTHY','SUSPECT','DOWN','RECOVERING')),
  failure_streak integer NOT NULL DEFAULT 0, recovery_streak integer NOT NULL DEFAULT 0,
  next_run_at timestamptz, last_batch_id uuid REFERENCES run_batches(id), last_error text, last_observed_at timestamptz
);
CREATE TABLE monitor_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), policy_id uuid NOT NULL REFERENCES monitor_policies(id),
  status text NOT NULL CHECK(status IN ('SUSPECT','CONFIRMED','RECOVERING','RESOLVED')),
  first_seen_at timestamptz NOT NULL DEFAULT now(), confirmed_at timestamptz, resolved_at timestamptz,
  attribution text NOT NULL, last_reason text
);
CREATE UNIQUE INDEX monitor_one_open_incident ON monitor_incidents(policy_id) WHERE resolved_at IS NULL;
CREATE TABLE monitor_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), policy_id uuid NOT NULL REFERENCES monitor_policies(id),
  batch_id uuid NOT NULL UNIQUE REFERENCES run_batches(id), incident_id uuid REFERENCES monitor_incidents(id),
  config jsonb NOT NULL, policy_revision integer NOT NULL, outcome text NOT NULL DEFAULT 'PENDING',
  reason text, attribution text, observed_at timestamptz
);
CREATE INDEX monitor_pending ON monitor_observations(batch_id) WHERE observed_at IS NULL;
ALTER TABLE step_runs ADD COLUMN next_retry_at timestamptz;
