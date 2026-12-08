-- Keep historical batch attribution while immediately invalidating deleted tokens.
ALTER TABLE execution_tokens ADD COLUMN deleted_at TIMESTAMPTZ;
ALTER TABLE execution_tokens ADD COLUMN deleted_by UUID REFERENCES users(id);
ALTER TABLE execution_tokens ADD CONSTRAINT deleted_token_revoked
  CHECK (deleted_at IS NULL OR revoked_at IS NOT NULL);
CREATE INDEX execution_tokens_visible ON execution_tokens(created_at DESC,id) WHERE deleted_at IS NULL;
