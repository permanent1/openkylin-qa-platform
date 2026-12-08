CREATE TABLE sites (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    name text NOT NULL CHECK (btrim(name) <> ''),
    facility_kind text NOT NULL CHECK (btrim(facility_kind) <> ''),
    owner text NOT NULL CHECK (btrim(owner) <> ''),
    enabled boolean NOT NULL DEFAULT true,
    health_path text NOT NULL DEFAULT '/' CHECK (health_path ~ '^/([^/]|$)'),
    allowed_read_paths text[] NOT NULL DEFAULT '{}',
    sla_ms integer NOT NULL CHECK (sla_ms > 0),
    rate_limit_per_sec integer NOT NULL CHECK (rate_limit_per_sec > 0),
    max_concurrent integer NOT NULL CHECK (max_concurrent > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
);

CREATE TABLE environments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    name text NOT NULL CHECK (btrim(name) <> ''),
    kind text NOT NULL CHECK (btrim(kind) <> ''),
    enabled boolean NOT NULL DEFAULT true,
    current_revision_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
);

CREATE TABLE environment_revisions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    environment_id uuid NOT NULL REFERENCES environments (id),
    revision integer NOT NULL CHECK (revision > 0),
    domain_template text,
    site_origins jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(site_origins) = 'object'),
    variables jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(variables) = 'object'),
    credential_refs jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(credential_refs) = 'object'),
    execution_defaults jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(execution_defaults) = 'object'),
    time_zone text NOT NULL DEFAULT 'Asia/Shanghai',
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (environment_id, revision),
    UNIQUE (environment_id, id)
);

ALTER TABLE environments
    ADD CONSTRAINT own_environment_revision
    FOREIGN KEY (id, current_revision_id) REFERENCES environment_revisions (environment_id, id);
