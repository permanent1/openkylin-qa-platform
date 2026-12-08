ALTER TABLE monitor_policies ADD COLUMN deleted_at timestamptz;
ALTER TABLE monitor_policies ADD CONSTRAINT monitor_deleted_is_paused
  CHECK (deleted_at IS NULL OR (NOT enabled AND next_run_at IS NULL));
CREATE INDEX monitor_active_due ON monitor_policies(next_run_at) WHERE enabled AND deleted_at IS NULL;
