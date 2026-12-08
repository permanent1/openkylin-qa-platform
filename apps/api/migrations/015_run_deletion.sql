-- Retain immutable evidence, baseline provenance, gate and monitoring history.
ALTER TABLE runs ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by uuid REFERENCES users(id),
  ADD CONSTRAINT runs_deletion_actor CHECK ((deleted_at IS NULL) = (deleted_by IS NULL)),
  ADD CONSTRAINT runs_delete_terminal CHECK (deleted_at IS NULL OR status IN ('PASSED','FAILED','TIMED_OUT','CANCELLED'));
CREATE INDEX runs_visible_created_idx ON runs(created_at DESC,id DESC) WHERE deleted_at IS NULL;
