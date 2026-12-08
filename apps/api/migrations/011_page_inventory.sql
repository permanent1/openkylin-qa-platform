CREATE TABLE page_inventory (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), environment_id uuid NOT NULL REFERENCES environments(id), site_id uuid NOT NULL REFERENCES sites(id),
 url text NOT NULL, name text NOT NULL, core boolean NOT NULL DEFAULT false, expected_title text NOT NULL DEFAULT '', expected_text text NOT NULL DEFAULT '',
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','APPROVED','EXCLUDED')), source text NOT NULL CHECK(source IN ('MANUAL','LINK','SITEMAP')),
 reason text, revision integer NOT NULL DEFAULT 1, last_status text, last_probed_at timestamptz,
 UNIQUE(environment_id,site_id,url)
);
CREATE TABLE page_probe_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),environment_id uuid NOT NULL REFERENCES environments(id),actor_id uuid NOT NULL REFERENCES users(id),
 request_key text NOT NULL,kind text NOT NULL CHECK(kind IN ('PROBE','LINK','SITEMAP')),trigger text NOT NULL,
 status text NOT NULL DEFAULT 'QUEUED',created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,cancel_requested_at timestamptz,
 inventory_count integer NOT NULL, UNIQUE(actor_id,request_key)
);
CREATE TABLE page_probe_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),job_id uuid NOT NULL REFERENCES page_probe_jobs(id),page_id uuid NOT NULL REFERENCES page_inventory(id),
 snapshot jsonb NOT NULL,status text NOT NULL DEFAULT 'PENDING',result jsonb,lease_token uuid,lease_until timestamptz,
 UNIQUE(job_id,page_id)
);
CREATE TABLE page_probe_schedules (
 environment_id uuid PRIMARY KEY REFERENCES environments(id),actor_id uuid NOT NULL REFERENCES users(id),enabled boolean NOT NULL,
 interval_minutes integer NOT NULL CHECK(interval_minutes BETWEEN 30 AND 10080),next_run_at timestamptz,last_error text,revision integer NOT NULL DEFAULT 1
);
CREATE INDEX page_probe_pending ON page_probe_items(job_id) WHERE status IN ('PENDING','RUNNING');
