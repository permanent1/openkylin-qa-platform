import { randomUUID } from 'node:crypto';
import { isPublicCommunityEnvironment, publicCommunityPaths } from '@openkylin/contracts';
import type { Pool, PoolClient } from 'pg';
import type { BrowserEngine, CompiledPlan, QueueJob, RunnerArchitecture, StepAttempt, Viewport } from '@openkylin/contracts';
import type { ArtifactWrite } from './evidence-storage.js';
import type { CapturedAttempt } from './evidence.js';

export type Claim = {
  id: string; runId: string; batchId: string; token: string; plan: CompiledPlan; environmentId: string;
  browser: BrowserEngine; viewport: Viewport; journeyId: string;
};
type EndState = 'PASSED' | 'FAILED' | 'TIMED_OUT' | 'CANCELLED';
type Target = { arch: RunnerArchitecture; browser: BrowserEngine };

async function transaction<T>(pool: Pool, action: (db: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export class RunStore {
  constructor(private readonly pool: Pool) {}

  dispatch(send: (job: QueueJob, target: Target) => Promise<unknown>) {
    return transaction(this.pool, async (db) => {
      const { rows: [row] } = await db.query<Target & { id: string; variantId: string; runId: string; batchId: string }>(`
        SELECT o.id, v.id AS "variantId", v.run_id AS "runId", r.batch_id AS "batchId",v.browser,v.runner_arch AS arch
        FROM outbox_events o JOIN run_variants v ON v.id=o.variant_id JOIN runs r ON r.id=v.run_id
        WHERE v.status IN ('PENDING','QUEUED') AND (v.queue_deadline_at IS NULL OR v.queue_deadline_at > now())
          AND (o.dispatched_at IS NULL OR o.dispatched_at < now() - interval '2 seconds')
        ORDER BY o.id LIMIT 1 FOR UPDATE OF o SKIP LOCKED
      `);
      if (!row) return false;
      await send({ schemaVersion: 1, runId: row.runId, variantId: row.variantId }, row);
      await db.query('UPDATE outbox_events SET dispatched_at=now() WHERE id=$1', [row.id]);
      await db.query('SELECT id FROM run_batches WHERE id=$1 FOR UPDATE', [row.batchId]);
      const transitioned = await db.query("UPDATE run_variants SET status='QUEUED' WHERE id=$1 AND status='PENDING'", [row.variantId]);
      if (transitioned.rowCount) await db.query('SELECT refresh_execution_status($1)', [row.runId]);
      return true;
    });
  }

  claim(job: QueueJob, target: Target) {
    return transaction(this.pool, async (db) => {
      await db.query('SELECT pg_advisory_xact_lock(78107289)');
      if((await db.query("SELECT id FROM page_probe_items WHERE status='RUNNING' AND lease_until>now() LIMIT 1")).rowCount)return null;
      await db.query(`SELECT b.id FROM run_batches b JOIN runs r ON r.batch_id=b.id WHERE r.id=$1 FOR UPDATE OF b`, [job.runId]);
      const { rows: [capacity] } = await db.query<{ available: boolean }>(`
        WITH requested AS (SELECT plan FROM runs WHERE id=$1),
        active AS (
          SELECT r.plan FROM run_variants v JOIN runs r ON r.id=v.run_id
          WHERE v.status='RUNNING' AND v.lease_expires_at > now()
        )
        SELECT
          (SELECT count(*) < LEAST((requested.plan->'executionOptions'->>'maxConcurrent')::int,
            COALESCE(min((active.plan->'executionOptions'->>'maxConcurrent')::int),16)) FROM active)
          AND NOT EXISTS (
            SELECT 1 FROM sites s
            WHERE requested.plan->'sitePolicies' ? s.id::text AND
              (SELECT count(*) FROM active WHERE active.plan->'sitePolicies' ? s.id::text) >= s.max_concurrent
          ) AS available
        FROM requested
      `, [job.runId]);
      if (!capacity?.available) return null;
      const token = randomUUID();
      const { rows: [row] } = await db.query<Omit<Claim, 'token'>>(`
        UPDATE run_variants v SET status='RUNNING', reason=NULL, lease_token=$3, lease_expires_at=now() +
          ((r.plan->'executionOptions'->>'runTimeoutMs')::int + 30000) * interval '1 millisecond'
        FROM runs r WHERE v.id=$1 AND v.run_id=$2 AND r.id=v.run_id AND v.status IN ('PENDING','QUEUED')
          AND v.browser=$4 AND v.runner_arch=$5 AND (v.queue_deadline_at IS NULL OR v.queue_deadline_at > now())
        RETURNING v.id, v.run_id AS "runId", r.batch_id AS "batchId", r.plan, r.environment_id AS "environmentId",v.browser,v.viewport,
          r.journey_id AS "journeyId"
      `, [job.variantId, job.runId, token, target.browser, target.arch]);
      if (!row) return null;
      await db.query('SELECT refresh_execution_status($1)', [row.runId]);
      return { ...row, token };
    });
  }

  async cancelled(claim: Claim) {
    const { rows: [row] } = await this.pool.query<{ cancelled: boolean }>(`
      SELECT cancel_requested_at IS NOT NULL AS cancelled FROM run_variants WHERE id=$1 AND lease_token=$2 AND status='RUNNING'
    `, [claim.id, claim.token]);
    return !row || row.cancelled;
  }

  async reserveRequest(origin: string, rate: number, maxWaitMs: number) {
    const { rows: [row] } = await this.pool.query<{ wait: number }>(`
      INSERT INTO execution_rate_limits AS limits (origin,next_at)
      VALUES ($1,clock_timestamp()+$2::int * interval '1 millisecond')
      ON CONFLICT (origin) DO UPDATE
        SET next_at=GREATEST(limits.next_at,clock_timestamp())+$2::int * interval '1 millisecond'
        WHERE limits.next_at < clock_timestamp()+$3::int * interval '1 millisecond'
      RETURNING GREATEST(0,ceil(extract(epoch FROM (next_at-clock_timestamp()))*1000)::int-$2::int) AS wait
    `, [origin, Math.ceil(1000 / rate), maxWaitMs]);
    return row?.wait ?? null;
  }

  async currentPolicies(claim: Claim, origins: readonly string[]) {
    const { rows: [env] } = await this.pool.query<{ allowed: Record<string, string>; slug: string; kind: string; hasConfig: boolean }>(`
      SELECT r.site_origins AS allowed,e.slug,e.kind,(r.variables<>'{}'::jsonb OR r.credential_refs<>'{}'::jsonb) AS "hasConfig"
      FROM environments e JOIN environment_revisions r ON r.id=e.current_revision_id
      WHERE e.id=$1 AND e.enabled AND e.kind <> 'PRODUCTION'
    `, [claim.environmentId]);
    if (!env) return null;
    const publicCommunity = isPublicCommunityEnvironment(env.slug);
    if (publicCommunity && (process.env.COMMUNITY_PUBLIC_ENABLED !== '1' || env.kind !== 'STAGING' || env.hasConfig)) return null;
    const candidates = Object.entries(claim.plan.sitePolicies);
    const { rows: sites } = await this.pool.query<{ id: string; slug: string; paths: string[]; rate: number }>(`
      SELECT id,slug,allowed_read_paths AS paths,rate_limit_per_sec AS rate FROM sites WHERE id=ANY($1::uuid[]) AND enabled
    `, [candidates.map(([id]) => id)]);
    if (sites.length !== candidates.length) return null;
    const policies: CompiledPlan['sitePolicies'] = {};
    for (const [id, policy] of candidates) {
      const site = sites.find((site) => site.id === id)!;
      const approved = publicCommunity ? publicCommunityPaths(site.slug, policy.origin, site.paths) : site.paths;
      const paths = policy.paths.filter((path) => site.paths.includes(path) && approved.includes(path));
      if (!paths.length || (!publicCommunity && !origins.includes(policy.origin)) || env.allowed[id] !== policy.origin) return null;
      policies[id] = { ...policy, paths, rateLimitPerSec: publicCommunity ? 1 : Math.min(site.rate, policy.rateLimitPerSec) };
    }
    return policies;
  }

  private async fenced(db: PoolClient, claim: Claim) {
    const { rowCount } = await db.query("SELECT id FROM run_variants WHERE id=$1 AND lease_token=$2 AND status='RUNNING' FOR UPDATE", [claim.id, claim.token]);
    return rowCount === 1;
  }

  startStep(claim: Claim, stepKey: string) {
    return transaction(this.pool, async (db) => {
      if (!await this.fenced(db, claim)) return null;
      const { rows: [row] } = await db.query<{ id: string }>(`
        UPDATE step_runs SET status='RUNNING' WHERE variant_id=$1 AND step_key=$2 AND status='PENDING' RETURNING id
      `, [claim.id, stepKey]);
      return row?.id ?? null;
    });
  }

  deferOrigin(origin: string, delayMs: number) {
    return this.pool.query(`INSERT INTO execution_rate_limits(origin,next_at) VALUES ($1,now()+$2::int*interval '1 millisecond')
      ON CONFLICT(origin) DO UPDATE SET next_at=GREATEST(execution_rate_limits.next_at,EXCLUDED.next_at)`, [origin, delayMs]);
  }

  retryAt(claim: Claim, stepId: string, at: string | null) {
    return transaction(this.pool, async db => {
      if (!await this.fenced(db, claim)) return false;
      await db.query('UPDATE step_runs SET next_retry_at=$2 WHERE id=$1 AND variant_id=$3 AND status=\'RUNNING\'', [stepId, at, claim.id]);
      return true;
    });
  }

  recordAttempt(claim: Claim, id: string, attempt: StepAttempt, result?: { duration: number; finalUrl: string | null; reason: string | null },
    evidence?: CapturedAttempt) {
    return transaction(this.pool, async (db) => {
      if (!await this.fenced(db, claim)) return false;
      await db.query(`
        INSERT INTO step_attempts (step_run_id,attempt_no,status,started_at,finished_at,duration_ms,timeout_ms,error_code,retryable)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      `, [id, attempt.attemptNo, attempt.status, attempt.startedAt, attempt.finishedAt, attempt.durationMs,
        attempt.timeoutMs, attempt.errorCode, attempt.retryable]);
      if (result) await db.query(`
        UPDATE step_runs SET status=$2,duration_ms=$3,final_url=$4,reason=$5,next_retry_at=NULL WHERE id=$1 AND variant_id=$6
      `, [id, attempt.status, result.duration, result.finalUrl, result.reason, claim.id]);
      if (evidence) {
        await db.query(`INSERT INTO attempt_evidence (step_run_id,attempt_no,rules,visual,network,console,baseline_scope,page_url)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [id, attempt.attemptNo, JSON.stringify(evidence.rules), evidence.visual,
          JSON.stringify(evidence.network), JSON.stringify(evidence.console), evidence.scope, evidence.pageUrl]);
        await this.saveArtifacts(db, claim.id, id, attempt.attemptNo, evidence.artifacts);
      }
      return true;
    });
  }

  async baseline(scope: string, runId: string) {
    const { rows: [row] } = await this.pool.query<{ id: string; imageKey: string; domKey: string | null }>(`
      SELECT b.id, image.object_key AS "imageKey", dom.object_key AS "domKey"
      FROM visual_baselines b JOIN artifact_index image ON image.id=b.artifact_id AND image.availability='AVAILABLE'
      LEFT JOIN artifact_index dom ON dom.id=b.dom_artifact_id AND dom.availability='AVAILABLE'
      JOIN runs r ON r.id=$2
      WHERE b.scope=$1 AND b.status IN ('APPROVED','SUPERSEDED') AND b.decided_at <= r.created_at
        AND (b.superseded_at IS NULL OR b.superseded_at > r.created_at)`, [scope, runId]);
    return row;
  }

  private async saveArtifacts(db: PoolClient, variantId: string, stepId: string | null, attempt: number | null, artifacts: ArtifactWrite[]) {
    await db.query(`INSERT INTO artifacts (id,variant_id,step_run_id,attempt_no,kind,availability,object_key,size_bytes,sha256,expires_at)
      SELECT a.id,$2,$3,$4,a.kind,a.availability,a.key,a.length,a.sha256,
        CASE WHEN a.availability='AVAILABLE' THEN now()+interval '30 days' END
      FROM jsonb_to_recordset($1::jsonb) AS a(id uuid,kind text,availability text,key text,length int,sha256 text)`,
    [JSON.stringify(artifacts), variantId, stepId, attempt]);
  }

  private async complete(db: PoolClient, row: { id: string; runId: string }, state: EndState, reason: string | null) {
    await db.query('UPDATE run_variants SET status=$2,reason=$3,lease_token=NULL,lease_expires_at=NULL WHERE id=$1', [row.id, state, reason]);
    await db.query(`UPDATE step_runs SET status=CASE WHEN status='PENDING' THEN 'SKIPPED' ELSE $2 END,reason=$3,next_retry_at=NULL
      WHERE variant_id=$1 AND status IN ('RUNNING','PENDING')`, [row.id, state, reason]);
    await db.query('SELECT refresh_execution_status($1)', [row.runId]);
  }

  finish(claim: Claim, state: EndState, reason: string | null, trace?: ArtifactWrite) {
    return transaction(this.pool, async (db) => {
      await db.query('SELECT id FROM run_batches WHERE id=$1 FOR UPDATE', [claim.batchId]);
      const { rows: [row] } = await db.query<{ cancelled: boolean }>(`
        SELECT cancel_requested_at IS NOT NULL AS cancelled FROM run_variants
        WHERE id=$1 AND lease_token=$2 AND status='RUNNING' FOR UPDATE
      `, [claim.id, claim.token]);
      if (row) {
        if (trace) await this.saveArtifacts(db, claim.id, null, null, [trace]);
        await this.complete(db, claim, row.cancelled ? 'CANCELLED' : state, row.cancelled ? 'CANCEL_REQUESTED' : reason);
      }
    });
  }

  recoverAbandoned() {
    return transaction(this.pool, async (db) => {
      const { rows: [row] } = await db.query<{ id: string; runId: string }>(`
        SELECT v.id,v.run_id AS "runId"
        FROM run_variants v JOIN runs r ON r.id=v.run_id JOIN run_batches b ON b.id=r.batch_id
        WHERE v.status='RUNNING' AND v.lease_expires_at <= now()
        ORDER BY v.lease_expires_at LIMIT 1 FOR UPDATE OF b SKIP LOCKED
      `);
      if (!row) return;
      const { rows: [active] } = await db.query<{ cancelled: boolean }>(`
        SELECT cancel_requested_at IS NOT NULL AS cancelled FROM run_variants
        WHERE id=$1 AND status='RUNNING' AND lease_expires_at <= now() FOR UPDATE
      `, [row.id]);
      if (active) await this.complete(db, row, active.cancelled ? 'CANCELLED' : 'FAILED', active.cancelled ? 'CANCEL_REQUESTED' : 'WORKER_LOST');
    });
  }
}
