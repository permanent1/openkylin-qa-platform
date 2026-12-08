import type { Pool } from 'pg';
import type { MonitorInput, MonitorPolicy } from '@openkylin/contracts';
import { checkRevision, HttpError, one, transaction, type Database } from '../catalog/database.js';
import { createBatch, prepareBatch, readBatch, type RunActor, type BatchRequest } from '../journeys/runs.js';
import { nextMonitorState, failureAttribution } from './state.js';

const fields = `id,name,environment_id AS "environmentId",journey_version_id AS "journeyVersionId",enabled,
  interval_minutes AS "intervalMinutes",max_retries AS "maxRetries",failure_threshold AS "failureThreshold",
  recovery_threshold AS "recoveryThreshold",revision,state,failure_streak AS "failureStreak",recovery_streak AS "recoveryStreak",
  next_run_at AS "nextRunAt",last_error AS "lastError",
  CASE WHEN EXISTS (SELECT 1 FROM runs WHERE batch_id=monitor_policies.last_batch_id AND deleted_at IS NULL)
    THEN last_batch_id END AS "lastBatchId",last_observed_at AS "lastObservedAt"`;
export const readMonitor = (db: Database, id: string, lock = false, includeDeleted = false) => one<MonitorPolicy>(db,
  `SELECT ${fields} FROM monitor_policies WHERE id=$1${includeDeleted ? '' : ' AND deleted_at IS NULL'}${lock ? ' FOR UPDATE' : ''}`, [id]);
export const listMonitors = async (db: Database) => (await db.query(`SELECT ${fields} FROM monitor_policies WHERE deleted_at IS NULL ORDER BY name,id LIMIT 100`)).rows;

export async function deleteMonitor(db: Database, id: string, revision: number) {
  const policy = await readMonitor(db, id, true);
  checkRevision(revision, policy.revision);
  if (policy.enabled) throw new HttpError(409, 'MONITOR_ENABLED', '请先暂停巡检策略后再删除');
  if ((await db.query('SELECT id FROM monitor_observations WHERE policy_id=$1 AND observed_at IS NULL', [id])).rowCount) {
    throw new HttpError(409, 'MONITOR_BUSY', '请等待本轮巡检执行和归档完成后再删除');
  }
  return one<{ id: string; deletedAt: string; revision: number }>(db, `UPDATE monitor_policies SET deleted_at=now(),revision=revision+1,next_run_at=NULL
    WHERE id=$1 RETURNING id,deleted_at AS "deletedAt",revision`, [id]);
}
function requestFor(config: MonitorInput): BatchRequest {
  return { trigger: 'SCHEDULE', mode: 'STANDARD', environmentId: config.environmentId,
    journeys: [{ journeyVersionId: config.journeyVersionId }], runtimeOverrides: { maxRetries: config.maxRetries },
    matrix: { browsers: ['chromium'], viewports: [{ id: 'desktop', width: 1440, height: 900 }], runnerArch: 'x86_64' } };
}
export async function saveMonitor(db: Database, actor: RunActor, body: Partial<MonitorInput>, origins: readonly string[], edit?: { id: string; revision: number }) {
  const current = edit ? await readMonitor(db, edit.id, true) : undefined;
  if (edit && current) {
    checkRevision(edit.revision, current.revision);
    const pending = await db.query('SELECT id FROM monitor_observations WHERE policy_id=$1 AND observed_at IS NULL', [current.id]);
    if (pending.rowCount && Object.keys(body).some(key => key !== 'enabled' && key !== 'name')) throw new HttpError(409, 'MONITOR_BUSY', '请等待当前观测完成后修改阈值');
  }
  const config = { ...current, ...body } as MonitorInput;
  if (!current || config.enabled) await prepareBatch(db, requestFor(config), origins);
  const args = [config.name, config.enabled, config.intervalMinutes, config.maxRetries, config.failureThreshold, config.recoveryThreshold, actor.id];
  if (current) {
    await db.query(`UPDATE monitor_policies SET name=$1,enabled=$2,interval_minutes=$3,max_retries=$4,failure_threshold=$5,recovery_threshold=$6,
      actor_id=$7,revision=revision+1,last_error=NULL,next_run_at=CASE WHEN NOT $2 THEN NULL
        WHEN enabled AND interval_minutes=$3 THEN next_run_at ELSE now()+$3::int*interval '1 minute' END WHERE id=$8`, [...args, current.id]);
    return readMonitor(db, current.id);
  }
  const row = await one<{ id: string }>(db, `INSERT INTO monitor_policies(name,enabled,interval_minutes,max_retries,failure_threshold,recovery_threshold,actor_id,
    environment_id,journey_version_id,next_run_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN $2 THEN now()+$3::int*interval '1 minute' END) RETURNING id`,
    [...args, config.environmentId, config.journeyVersionId]);
  return readMonitor(db, row.id);
}
export async function runMonitor(db: Database, actor: RunActor, id: string, key: string, origins: readonly string[], queueTimeoutMs: number, planned = false) {
  const policy = await readMonitor(db, id, true);
  const requestKey = 'monitor:' + id + ':' + key;
  const { rows: [prior] } = await db.query('SELECT batch_id FROM idempotency_requests WHERE actor_id=$1 AND request_key=$2', [actor.id, requestKey]);
  if (prior) return readBatch(db, prior.batch_id);
  if (!policy.enabled) throw new HttpError(422, 'MONITOR_DISABLED', '请先启用巡检策略');
  const [prepared] = await prepareBatch(db, requestFor(policy), origins);
  const targets = [...new Set(Object.values(prepared.plan.sitePolicies).map(site => site.origin))];
  const cooldown = await db.query<{ next_at: Date }>(`SELECT max(next_at) AS next_at FROM execution_rate_limits
    WHERE next_at>now()+interval '5 seconds' AND origin=ANY($1::text[]) HAVING count(*)>0`, [targets]);
  if (cooldown.rowCount) throw new HttpError(429, 'MONITOR_RATE_DEFERRED', '目标返回限流，等待 Retry-After 后再巡检', { until: cooldown.rows[0].next_at.toISOString() });
  if ((await db.query('SELECT id FROM monitor_observations WHERE policy_id=$1 AND observed_at IS NULL', [id])).rowCount) {
    throw new HttpError(409, 'MONITOR_BUSY', '上一轮巡检仍在执行或等待归档');
  }
  const batch = await createBatch(db, actor, requestKey, requestFor(policy), origins, { triggerMode: planned ? 'PLANNED' : 'IMMEDIATE', queueTimeoutMs });
  await db.query('INSERT INTO monitor_observations(policy_id,batch_id,config,policy_revision) VALUES ($1,$2,$3,$4)', [id, batch.batchId, policy, policy.revision]);
  await db.query(`UPDATE monitor_policies SET last_batch_id=$2,last_error=NULL,next_run_at=now()+interval_minutes*interval '1 minute' WHERE id=$1`, [id, batch.batchId]);
  return batch;
}

export async function observeOne(db: Database) {
  // Always lock policy before observation, matching immediate run and edits.
  const { rows: [candidate] } = await db.query(`SELECT p.id FROM monitor_policies p WHERE p.deleted_at IS NULL AND EXISTS (
    SELECT 1 FROM monitor_observations o JOIN run_batches b ON b.id=o.batch_id
    WHERE o.policy_id=p.id AND o.observed_at IS NULL AND b.status NOT IN ('PENDING','QUEUED','RUNNING'))
    ORDER BY p.id LIMIT 1 FOR UPDATE OF p SKIP LOCKED`);
  if (!candidate) return false;
  const policy = await readMonitor(db, candidate.id);
  const observation = await one<{ id: string; batchId: string; config: MonitorInput; outcome: string; reason: string | null }>(db, `
    SELECT o.id,o.batch_id AS "batchId",o.config,b.status AS outcome,
      (SELECT v.reason FROM runs r JOIN run_variants v ON v.run_id=r.id WHERE r.batch_id=b.id AND v.reason IS NOT NULL ORDER BY v.id LIMIT 1) AS reason
    FROM monitor_observations o JOIN run_batches b ON b.id=o.batch_id WHERE o.policy_id=$1 AND o.observed_at IS NULL
      AND b.status NOT IN ('PENDING','QUEUED','RUNNING') ORDER BY b.created_at,o.id LIMIT 1 FOR UPDATE OF o`, [policy.id]);
  const attribution = observation.outcome === 'PASSED' ? 'NONE' : failureAttribution(observation.reason);
  let { rows: [incident] } = await db.query<{ id: string; confirmed_at: Date | null }>('SELECT id,confirmed_at FROM monitor_incidents WHERE policy_id=$1 AND resolved_at IS NULL AND deleted_at IS NULL FOR UPDATE', [policy.id]);
  const next = nextMonitorState({ ...policy, confirmed: Boolean(incident?.confirmed_at) }, observation.outcome, observation.config.failureThreshold, observation.config.recoveryThreshold);
  if (['FAILED', 'TIMED_OUT'].includes(observation.outcome) && !incident) {
    incident = await one(db, `INSERT INTO monitor_incidents(policy_id,status,attribution,last_reason) VALUES ($1,'SUSPECT',$2,$3) RETURNING id,confirmed_at`, [policy.id, attribution, observation.reason]);
  }
  if (incident && ['PASSED', 'FAILED', 'TIMED_OUT'].includes(observation.outcome)) {
    const status = next.state === 'HEALTHY' ? 'RESOLVED' : next.state === 'RECOVERING' ? 'RECOVERING' : next.state === 'DOWN' || incident.confirmed_at ? 'CONFIRMED' : 'SUSPECT';
    await db.query(`UPDATE monitor_incidents SET status=$2,confirmed_at=CASE WHEN $2='CONFIRMED' THEN COALESCE(confirmed_at,now()) ELSE confirmed_at END,
      resolved_at=CASE WHEN $2='RESOLVED' THEN now() ELSE NULL END,
      attribution=CASE WHEN $3='NONE' THEN attribution ELSE $3 END,last_reason=COALESCE($4,last_reason) WHERE id=$1`, [incident.id, status, attribution, observation.reason]);
  }
  await db.query(`UPDATE monitor_observations SET outcome=$2,reason=$3,attribution=$4,incident_id=$5,observed_at=now() WHERE id=$1 AND observed_at IS NULL`,
    [observation.id, observation.outcome, observation.reason, attribution, incident?.id ?? null]);
  await db.query(`UPDATE monitor_policies SET state=$2,failure_streak=$3,recovery_streak=$4,last_observed_at=now() WHERE id=$1`,
    [policy.id, next.state, next.failureStreak, next.recoveryStreak]);
  return true;
}
export async function triggerDueMonitor(db: Database, origins: readonly string[], queueTimeoutMs: number) {
  const { rows: [due] } = await db.query(`SELECT id,actor_id FROM monitor_policies WHERE deleted_at IS NULL AND enabled AND next_run_at<=now() ORDER BY next_run_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`);
  if (!due) return false;
  // Move to the next future slot, never replay a backlog of missed occurrences.
  await db.query(`UPDATE monitor_policies SET next_run_at=now()+interval_minutes*interval '1 minute' WHERE id=$1`, [due.id]);
  await db.query('SAVEPOINT monitor_dispatch');
  try {
    const actor = await one<RunActor>(db, `SELECT u.id,array_agg(DISTINCT rp.permission) AS permissions FROM users u
      JOIN user_roles ur ON ur.user_id=u.id JOIN role_permissions rp ON rp.role_id=ur.role_id WHERE u.id=$1 AND u.enabled GROUP BY u.id`, [due.actor_id]);
    if (!actor.permissions.includes('schedule:write') || !actor.permissions.includes('run:trigger')) throw new HttpError(403, 'MONITOR_ACTOR_FORBIDDEN', '策略维护者权限不足');
    await runMonitor(db, actor, due.id, 'planned:' + new Date().toISOString(), origins, queueTimeoutMs, true);
  } catch (error) {
    await db.query('ROLLBACK TO SAVEPOINT monitor_dispatch');
    if (!(error instanceof HttpError)) throw error;
    await db.query(`UPDATE monitor_policies SET last_error=$2,enabled=CASE WHEN $3 THEN false ELSE enabled END,
      next_run_at=CASE WHEN $3 THEN NULL ELSE next_run_at END WHERE id=$1`, [due.id, error.code, !['MONITOR_BUSY', 'COMMUNITY_PUBLIC_BUSY', 'MONITOR_RATE_DEFERRED'].includes(error.code)]);
    if (['MONITOR_BUSY', 'COMMUNITY_PUBLIC_BUSY'].includes(error.code)) await db.query("UPDATE monitor_policies SET next_run_at=now()+interval '1 minute' WHERE id=$1", [due.id]);
    if (error.code === 'MONITOR_RATE_DEFERRED') await db.query(`UPDATE monitor_policies SET next_run_at=GREATEST(now()+interval '1 minute',$2::timestamptz)
      WHERE id=$1`, [due.id, (error.details as { until: string }).until]);
  }
  await db.query('RELEASE SAVEPOINT monitor_dispatch');
  return true;
}
export function startMonitorMaintenance(pool: Pool, origins: readonly string[], queueTimeoutMs: number, onError: () => void) {
  let active: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (active) return;
    active = (async () => {
      for (let i = 0; i < 10; i++) if (!await transaction(pool, observeOne)) break;
      for (let i = 0; i < 2; i++) if (!await transaction(pool, db => triggerDueMonitor(db, origins, queueTimeoutMs))) break;
    })().catch(onError).finally(() => { active = undefined; });
  }, 1500);
  return async () => { clearInterval(timer); await active; };
}
