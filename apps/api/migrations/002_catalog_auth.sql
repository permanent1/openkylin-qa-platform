ALTER TABLE sites ADD COLUMN origin text UNIQUE;

UPDATE environments SET kind = 'TEST' WHERE kind NOT IN ('PRODUCTION', 'STAGING', 'CI_PREVIEW', 'TEST');
INSERT INTO environment_revisions (environment_id, revision)
SELECT id, revision FROM environments WHERE current_revision_id IS NULL
ON CONFLICT (environment_id, revision) DO NOTHING;
UPDATE environments target SET current_revision_id = version.id
FROM environment_revisions version
WHERE target.id = version.environment_id AND target.revision = version.revision AND target.current_revision_id IS NULL;

CREATE TABLE execution_defaults (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    settings jsonb NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO execution_defaults (settings) VALUES (
    '{"stepTimeoutMs":20000,"runTimeoutMs":180000,"maxRetries":2,"maxConcurrent":6,"rateLimitPerSec":8,"visualThresholdBps":100}'
);

CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    issuer text NOT NULL,
    subject text NOT NULL,
    display_name text NOT NULL CHECK (btrim(display_name) <> ''),
    password_hash text,
    enabled boolean NOT NULL DEFAULT true,
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (issuer, subject)
);
CREATE TABLE roles (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE,
    name text NOT NULL UNIQUE,
    description text NOT NULL,
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE role_permissions (
    role_id uuid NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
    permission text NOT NULL,
    PRIMARY KEY (role_id, permission)
);
CREATE TABLE user_roles (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role_id uuid NOT NULL REFERENCES roles (id),
    PRIMARY KEY (user_id, role_id)
);
CREATE INDEX user_roles_role_id_idx ON user_roles (role_id);

INSERT INTO roles (slug, name, description) VALUES
    ('administrator', '超级管理员', '平台全局治理与安全配置'),
    ('qa', '质量工程师 (QA)', '旅程编排、视觉基线审批与缺陷分析'),
    ('sig', 'SIG 维护者', '站点巡检与 PR 门禁查看'),
    ('viewer', '只读访客', '查看资产、看板与公开报告');
INSERT INTO role_permissions (role_id, permission)
SELECT roles.id, permission FROM roles CROSS JOIN unnest(ARRAY['catalog:read','run:read','evidence:read']) AS permission;
INSERT INTO role_permissions (role_id, permission)
SELECT roles.id, permission FROM roles CROSS JOIN unnest(ARRAY['journey:write','journey:publish','run:trigger','run:cancel','schedule:write']) AS permission
WHERE roles.slug IN ('administrator', 'qa', 'sig');
INSERT INTO role_permissions (role_id, permission)
SELECT roles.id, permission FROM roles CROSS JOIN unnest(ARRAY['site:write','environment:write','baseline:write','gate:write','token:manage']) AS permission
WHERE roles.slug IN ('administrator', 'qa');
INSERT INTO role_permissions (role_id, permission)
SELECT id, 'rbac:write' FROM roles WHERE slug = 'administrator';

CREATE TABLE developer_sessions (
    token_hash text PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    csrf_token text NOT NULL,
    expires_at timestamptz NOT NULL
);
CREATE INDEX developer_sessions_expires_at_idx ON developer_sessions (expires_at);

CREATE TABLE audit_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id uuid NOT NULL REFERENCES users (id),
    permission text NOT NULL,
    action text NOT NULL,
    resource_type text NOT NULL,
    resource_id text NOT NULL,
    request_id text NOT NULL,
    changed_fields text[] NOT NULL,
    before_revision integer,
    after_revision integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
