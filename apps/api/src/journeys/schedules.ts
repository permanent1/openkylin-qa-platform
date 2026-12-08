import { CronExpressionParser } from 'cron-parser';
import type { Pool } from 'pg';
import type { Schedule, ScheduleInput } from '@openkylin/contracts';
import type { Database } from '../catalog/database.js';
import { checkRevision, HttpError, one, transaction } from '../catalog/database.js';
import { createBatch, prepareBatch, readBatch } from './runs.js';
import type { BatchRequest, RunActor } from './runs.js';
import { stableJson } from './compiler.js';
import { isPublicCommunityEnvironment } from '@openkylin/contracts';

const scheduleFields = `id,name,cron,time_zone AS "timeZone",enabled,template,revision,
  next_run_at AS "nextRunAt",last_planned_at AS "lastPlannedAt",
  CASE WHEN EXISTS (SELECT 1 FROM runs WHERE batch_id=last_batch_id AND deleted_at IS NULL)
    THEN last_batch_id END AS "lastBatchId",
  last_outcome AS "lastOutcome",last_error AS "lastError"`;
const batchFor = (input: ScheduleInput): BatchRequest => ({ ...input.template, trigger: 'SCHEDULE', mode: 'STANDARD' });

export function scheduleTimes(cron: string, timeZone: string, after = new Date()) {
  try {
    if (cron.trim().split(/\s+/).length !== 5 || !/^[\d*\/,\-\s]+$/.test(cron)) throw new Error('Invalid cron');
    if (!/^[A-Za-z][A-Za-z0-9._+-]*(\/[A-Za-z0-9._+-]+)*$/.test(timeZone)) throw new Error('Invalid time zone');
    new Intl.DateTimeFormat('en', { timeZone }).format(after);
    const expression = CronExpressionParser.parse(cron, { tz: timeZone, currentDate: after });
    return expression.take(3).map((date) => date.toISOString());
  } catch {
    throw new HttpError(422, 'INVALID_SCHEDULE', '请输入有效的五字段 Cron 表达式和 IANA 时区');
  }
}

export function readSchedule(db: Database, id: string, lock = false) {
  return one<Schedule>(db, 'SELECT ' + scheduleFields + ' FROM run_schedules WHERE id=$1' + (lock ? ' FOR UPDATE' : ''), [id]);
}

export async function listSchedules(db: Database) {
  return (await db.query<Schedule>('SELECT ' + scheduleFields + ' FROM run_schedules ORDER BY name,id')).rows;
}

export async function saveSchedule(db: Database, actor: RunActor, input: Partial<ScheduleInput>, origins: readonly string[],
  edit?: { id: string; revision: number }) {
  let current: Schedule | undefined;
  if (edit) {
    current = await readSchedule(db, edit.id, true);
    checkRevision(edit.revision, current.revision);
  }
  const config = { ...current, ...input } as ScheduleInput;
  const [next] = scheduleTimes(config.cron, config.timeZone);
  if (config.enabled) {
    const prepared = await prepareBatch(db, batchFor(config), origins);
    if (prepared.some(item => isPublicCommunityEnvironment(item.environment.slug))) {
      const times = CronExpressionParser.parse(config.cron, { tz: config.timeZone }).take(100).map(date => date.getTime());
      if (times.some((time, index) => index > 0 && time - times[index - 1] < 30 * 60000)) {
        throw new HttpError(422, 'COMMUNITY_SCHEDULE_TOO_FREQUENT', '公开巡检间隔不得短于 30 分钟');
      }
    }
  }
  if (!current || (input.template && stableJson(input.template) !== stableJson(current.template)) || (input.enabled && !current.enabled)) {
    await prepareBatch(db, batchFor(config), origins);
  }
  const keepNext = current?.enabled && config.enabled && current.cron === config.cron && current.timeZone === config.timeZone;
  const values = [config.name, config.cron.trim(), config.timeZone, config.enabled, config.template,
    actor.id, config.enabled ? (keepNext ? current?.nextRunAt ?? next : next) : null];
  return edit ? one<Schedule>(db, `UPDATE run_schedules SET name=$1,cron=$2,time_zone=$3,enabled=$4,template=$5,
    actor_id=$6,next_run_at=$7,revision=revision+1 WHERE id=$8 RETURNING ${scheduleFields}`, [...values, edit.id])
    : one<Schedule>(db, `INSERT INTO run_schedules (name,cron,time_zone,enabled,template,actor_id,next_run_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${scheduleFields}`, values);
}

export async function triggerSchedule(db: Database, actor: RunActor, id: string, key: string, origins: readonly string[], queueTimeoutMs: number) {
  const schedule = await readSchedule(db, id, true);
  const requestKey = 'schedule-immediate:' + id + ':' + key;
  const { rows: [existing] } = await db.query<{ id: string }>(
    'SELECT batch_id AS id FROM idempotency_requests WHERE actor_id=$1 AND request_key=$2', [actor.id, requestKey],
  );
  if (existing) return readBatch(db, existing.id);
  if (!schedule.enabled) throw new HttpError(422, 'SCHEDULE_DISABLED', '请先启用定时策略');
  if (schedule.lastBatchId) {
    const last = await readBatch(db, schedule.lastBatchId);
    if (['PENDING', 'QUEUED', 'RUNNING'].includes(last.status)) {
      throw new HttpError(409, 'SCHEDULE_BUSY', '此策略已有运行中的批次');
    }
  }
  const batch = await createBatch(db, actor, requestKey, batchFor(schedule), origins,
    { triggerMode: 'IMMEDIATE', queueTimeoutMs });
  await db.query('UPDATE run_schedules SET last_batch_id=$2 WHERE id=$1', [id, batch.batchId]);
  return batch;
}

async function claimSchedule(db: Database, origins: readonly string[], queueTimeoutMs: number) {
  const { rows: [due] } = await db.query<Schedule & { now: Date; actorId: string; overlap: boolean }>(`
    SELECT ${scheduleFields},actor_id AS "actorId",now() AS now,EXISTS (
      SELECT 1 FROM run_batches b WHERE b.id=s.last_batch_id AND b.status IN ('PENDING','QUEUED','RUNNING')
    ) AS overlap FROM run_schedules s WHERE enabled AND next_run_at <= now()
    ORDER BY next_run_at,id LIMIT 1 FOR UPDATE OF s SKIP LOCKED
  `);
  if (!due?.nextRunAt) return false;
  const occurrence = new Date(due.nextRunAt);
  const [next] = scheduleTimes(due.cron, due.timeZone, due.now);
  const inserted = await db.query(`INSERT INTO schedule_occurrences (schedule_id,scheduled_for,outcome)
    VALUES ($1,$2,'FAILED') ON CONFLICT DO NOTHING`, [due.id, occurrence]);
  await db.query('UPDATE run_schedules SET next_run_at=$2 WHERE id=$1', [due.id, next]);
  if (!inserted.rowCount) return true;
  let outcome: Schedule['lastOutcome'] = 'ENQUEUED';
  let batchId: string | null = null;
  let errorCode: string | null = null;
  if (due.now.getTime() - occurrence.getTime() >= 60000) outcome = 'SKIPPED_MISSED';
  else if (due.overlap) outcome = 'SKIPPED_OVERLAP';
  else {
    await db.query('SAVEPOINT schedule_run');
    try {
      const { rows: [actor] } = await db.query<RunActor>(`
        SELECT u.id,array_agg(DISTINCT rp.permission) AS permissions FROM users u
        JOIN user_roles ur ON ur.user_id=u.id JOIN role_permissions rp ON rp.role_id=ur.role_id
        WHERE u.id=$1 AND u.enabled GROUP BY u.id
      `, [due.actorId]);
      if (!actor?.permissions.includes('run:trigger') || !actor.permissions.includes('schedule:write')) {
        throw new HttpError(403, 'SCHEDULE_ACTOR_FORBIDDEN', '定时策略的维护者已失去权限');
      }
      const batch = await createBatch(db, actor, 'schedule:' + due.id + ':' + occurrence.toISOString(), batchFor(due), origins,
        { triggerMode: 'PLANNED', queueTimeoutMs });
      batchId = batch.batchId;
    } catch (error) {
      await db.query('ROLLBACK TO SAVEPOINT schedule_run');
      if (!(error instanceof HttpError)) throw error;
      outcome = 'FAILED';
      errorCode = error.code;
    }
    await db.query('RELEASE SAVEPOINT schedule_run');
  }
  await db.query(`UPDATE schedule_occurrences SET outcome=$3,batch_id=$4,error_code=$5 WHERE schedule_id=$1 AND scheduled_for=$2`,
    [due.id, occurrence, outcome, batchId, errorCode]);
  await db.query(`UPDATE run_schedules SET last_planned_at=$2,last_batch_id=COALESCE($3,last_batch_id),last_outcome=$4,last_error=$5 WHERE id=$1`,
    [due.id, occurrence, batchId, outcome, errorCode]);
  return true;
}

export function startExecutionMaintenance(pool: Pool, origins: readonly string[], queueTimeoutMs: number, onError: () => void) {
  let active: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (active) return;
    active = (async () => {
      for (let count = 0; count < 18; count++) {
        const { rows: [row] } = await pool.query<{ expired: boolean }>('SELECT expire_execution_queue() AS expired');
        if (!row?.expired) break;
      }
      for (let count = 0; count < 10; count++) {
        if (!await transaction(pool, (db) => claimSchedule(db, origins, queueTimeoutMs))) break;
      }
    })().catch(onError).finally(() => { active = undefined; });
  }, 1000);
  return async () => { clearInterval(timer); await active; };
}
