CREATE TABLE contribution_repositories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,url text NOT NULL UNIQUE,
 confirmed boolean NOT NULL DEFAULT false,confirmation_note text NOT NULL DEFAULT '',revision integer NOT NULL DEFAULT 1
);
CREATE TABLE contributions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),repository_id uuid NOT NULL REFERENCES contribution_repositories(id),
 data jsonb NOT NULL,revision integer NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 verify_requested_at timestamptz
);
CREATE UNIQUE INDEX contribution_commit_unique ON contributions(repository_id,(data->>'commitSha')) WHERE data->>'commitSha'<>'';
CREATE TABLE contribution_verifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),contribution_id uuid NOT NULL REFERENCES contributions(id),actor_id uuid NOT NULL REFERENCES users(id),
 record_revision integer NOT NULL,repository_revision integer NOT NULL,result jsonb NOT NULL,record_snapshot jsonb NOT NULL,
 repository_snapshot jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX contribution_verification_history ON contribution_verifications(contribution_id,created_at DESC,id DESC);
