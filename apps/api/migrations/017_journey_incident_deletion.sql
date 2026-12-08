ALTER TABLE journeys ADD COLUMN deleted_at timestamptz;
ALTER TABLE monitor_incidents ADD COLUMN deleted_at timestamptz;
DROP INDEX monitor_one_open_incident;
CREATE UNIQUE INDEX monitor_one_open_incident ON monitor_incidents(policy_id)
  WHERE resolved_at IS NULL AND deleted_at IS NULL;
