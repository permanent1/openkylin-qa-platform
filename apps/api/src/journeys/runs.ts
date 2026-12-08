import type { Batch, BrowserEngine, CompiledPlan, Me, RunBatchInput, RunDetail, RunListItem, RunMatrix, RunTrigger, StepResult } from '@openkylin/contracts';
import { API_V1_PREFIX, isPublicCommunityEnvironment, publicCommunityEnvironments } from '@openkylin/contracts';
import type { Database } from '../catalog/database.js';
import { HttpError, one } from '../catalog/database.js';
import { listPage } from '../catalog/assets.js';
import { compileForEnvironment, findVersion, readJourney } from './store.js';
import { sha256, stableJson } from './compiler.js';
import { artifactSelect } from './evidence.js';
import { attachGateReview } from '../quality/gates.js';

const runSelect = (reviewed = false) => `SELECT r.id,r.batch_id AS "batchId",r.journey_id AS "journeyId",r.journey_name AS "journeyName",
  r.journey_version_id AS "journeyVersionId",r.version,r.source_sha256 AS "sourceSha256",
  r.environment_name AS "environmentName",r.status,b.mode,b.trigger_type AS trigger,b.trigger_mode AS "triggerMode",
  b.ci_context AS ci,b.previous_run_id AS "previousRunId",r.cancel_requested_at AS "cancelRequestedAt",r.created_at AS "createdAt",
  r.started_at AS "startedAt",r.finished_at AS "finishedAt", r.duration_ms AS "durationMs",
  CASE WHEN r.status IN ('FAILED','TIMED_OUT') THEN 'BLOCK'
       WHEN r.status<>'PASSED' THEN 'UNKNOWN'
       ELSE (SELECT CASE WHEN bool_or(q.quality='BLOCK') THEN 'BLOCK' WHEN bool_or(q.quality='WARN') THEN 'WARN'
                         WHEN bool_and(q.quality='PASS') THEN 'PASS' ELSE 'UNKNOWN' END
         FROM run_variants v JOIN ${reviewed ? 'variant_review_quality' : 'variant_quality'} q ON q.variant_id=v.id WHERE v.run_id=r.id)
  END AS quality`;

export async function readBatch(db: Database, id: string): Promise<Batch> {
  const { status, runIds, review } = await one<Pick<Batch, 'status' | 'runIds'> & { review: Omit<NonNullable<Batch['gate']>, 'reviewUrl'> | null }>(
    db, `SELECT (SELECT aggregate_execution_status(array_agg(status)) FROM runs WHERE batch_id=b.id AND deleted_at IS NULL) AS status,
      ARRAY(SELECT id FROM runs WHERE batch_id=b.id AND deleted_at IS NULL ORDER BY created_at,id) AS "runIds",
      CASE WHEN g.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM runs WHERE batch_id=b.id AND deleted_at IS NOT NULL)
        THEN jsonb_build_object('id',g.id,'status',g.status,'ruleVersion',g.rule_version) END AS review
      FROM run_batches b LEFT JOIN gate_reviews g ON g.batch_id=b.id WHERE b.id=$1
        AND EXISTS (SELECT 1 FROM runs WHERE batch_id=b.id AND deleted_at IS NULL)`, [id]);
  const gate = review ? { ...review, reviewUrl: `${API_V1_PREFIX}/gate-reviews/${review.id}` } : undefined;
  return { batchId: id, status, runIds, statusUrl: `${API_V1_PREFIX}/run-batches/${id}`, ...(gate ? { gate } : {}) };
}

export type BatchRequest = Omit<RunBatchInput, 'trigger'> & { trigger: RunTrigger };
export type RunActor = Pick<Me, 'id' | 'permissions'>;
type Provenance = { triggerMode?: 'PLANNED' | 'IMMEDIATE'; previousRunId?: string; queueTimeoutMs?: number; tokenId?: string };

export async function prepareBatch(db: Database, input: BatchRequest, fixtureOrigins: readonly string[]) {
  const prepared = [];
  let matrixSize = 0;
  const journeyIds = new Set<string>();
  for (const request of input.journeys) {
    if ('draft' in request && input.mode !== 'TRIAL') throw new HttpError(422, 'TRIAL_REQUIRED', '草稿只能用于试运行');
    const version = 'journeyVersionId' in request ? await findVersion(db, request.journeyVersionId) : null;
    const source = 'draft' in request ? request.draft : version!;
    const journey = await readJourney(db, source.journeyId, 'share');
    if (journeyIds.has(journey.id)) throw new HttpError(422, 'DUPLICATE_JOURNEY', '同一批次中的旅程不能重复');
    journeyIds.add(journey.id);
    if (!journey.enabled) throw new HttpError(422, 'JOURNEY_DISABLED', '已停用的旅程无法运行');
    const { validation, plan, environment } = await compileForEnvironment(db, source, journey, input.environmentId, fixtureOrigins, {
      overrides: input.runtimeOverrides, viewport: input.matrix?.viewports[0],
    });
    if (!validation.valid || !plan) throw new HttpError(422, 'DSL_INVALID', '运行前校验失败', validation.diagnostics);
    const matrix: RunMatrix = input.matrix ?? plan.matrix ?? { browsers: ['chromium'], viewports: [plan.viewport] };
    if (isPublicCommunityEnvironment(environment.slug) && (input.mode !== 'STANDARD'
        || input.journeys.length !== 1 || matrix.browsers.length !== 1 || matrix.viewports.length !== 1)) {
      throw new HttpError(422, 'COMMUNITY_PUBLIC_SINGLE_ONLY', '社区公开巡检仅支持单个已发布旅程和单个执行组合');
    }
    if (new Set(matrix.viewports.map(({ id }) => id)).size !== matrix.viewports.length) {
      throw new HttpError(422, 'DUPLICATE_VIEWPORT', '视口标识必须唯一');
    }
    matrixSize += matrix.browsers.length * matrix.viewports.length;
    if (matrixSize > 18) throw new HttpError(422, 'MATRIX_TOO_LARGE', '单批次最多包含 18 个执行变体');
    const snapshot = { ...plan, viewport: matrix.viewports[0], matrix };
    prepared.push({ journey, version, source, environment, plan: snapshot, hash: sha256(stableJson(snapshot)) });
  }
  return prepared;
}

export async function createBatch(db: Database, actor: RunActor, key: string, input: BatchRequest,
  fixtureOrigins: readonly string[], provenance: Provenance = {}) {
  if (input.mode === 'TRIAL' && !actor.permissions.includes('journey:write')) throw new HttpError(403, 'FORBIDDEN', '试运行需要旅程编辑权限');
  if (input.trigger !== 'MANUAL' && input.mode !== 'STANDARD') throw new HttpError(422, 'STANDARD_REQUIRED', '此触发来源仅可执行已发布版本');
  if ((input.trigger === 'CI') !== Boolean(input.ci)) throw new HttpError(422, 'CI_CONTEXT_REQUIRED', '仅 CI 触发需要提供 CI 上下文');
  const fingerprint = sha256(stableJson(provenance.previousRunId ? { input, previousRunId: provenance.previousRunId } : input));
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))', [actor.id, key]);
  const { rows: [existing] } = await db.query<{ signature: string; id: string }>(
    'SELECT request_sha256 AS signature,batch_id AS id FROM idempotency_requests WHERE actor_id=$1 AND request_key=$2',
    [actor.id, key],
  );
  if (existing) {
    if (existing.signature !== fingerprint) throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', '该幂等键已用于不同的运行配置');
    return readBatch(db, existing.id);
  }
  const prepared = await prepareBatch(db, input, fixtureOrigins);
  if (prepared.some(item => isPublicCommunityEnvironment(item.environment.slug))) {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('community-public-dispatch',0))");
    const active = await db.query(`SELECT r.id FROM runs r JOIN environments e ON e.id=r.environment_id
      WHERE e.slug=ANY($1::text[]) AND r.status IN ('PENDING','QUEUED','RUNNING') LIMIT 1`, [publicCommunityEnvironments]);
    if (active.rowCount) throw new HttpError(409, 'COMMUNITY_PUBLIC_BUSY', '公开环境正在执行另一条任务，请稍后再试');
  }
  const { rows: capabilities } = await db.query<{ arch: string; browsers: string[] }>(
    'SELECT arch,browsers FROM runner_capabilities WHERE expires_at > now()',
  );
  for (const { plan } of prepared) {
    const arch = plan.matrix.runnerArch ?? 'x86_64';
    for (const browser of plan.matrix.browsers) {
      // Preserve the W6 Chromium queue during a worker restart. Queue expiry still applies.
      if (arch === 'x86_64' && browser === 'chromium') continue;
      if (!capabilities.some((runner) => runner.arch === arch && runner.browsers.includes(browser))) {
        throw new HttpError(422, 'RUNNER_UNAVAILABLE', '当前没有匹配的执行器', { arch, browser });
      }
    }
  }
  // Serialize the run's baseline cutoff with approvals, without blocking other triggers.
  await db.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('baseline-activation',0))");
  const batch = await one<{ id: string }>(db, `INSERT INTO run_batches (trigger_type,mode,actor_id,trigger_mode,ci_context,previous_run_id,execution_token_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
  [input.trigger, input.mode, actor.id, provenance.triggerMode ?? null, input.ci ?? null, provenance.previousRunId ?? null, provenance.tokenId ?? null]);
  if (input.ci) await attachGateReview(db, batch.id, input.ci);
  for (const { journey, version, source, environment, plan, hash } of prepared) {
    const run = await one<{ id: string }>(db, `
    INSERT INTO runs (batch_id,journey_id,journey_version_id,journey_name,version,draft_source,source_format,source_sha256,
      environment_id,environment_revision_id,environment_name,plan,plan_hash,created_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,clock_timestamp()) RETURNING id
  `, [batch.id, journey.id, version?.id ?? null, journey.name, version?.version ?? null,
    version ? null : source.source, source.format, sha256(source.source), environment.id, environment.revisionId,
    environment.name, plan, hash]);
    await db.query(`
      WITH variants AS (
        INSERT INTO run_variants (run_id,browser,viewport,runner_arch,queue_deadline_at,queue_timeout_ms)
        SELECT $1,browser,viewport,$4,now()+$5::int*interval '1 millisecond',$5::int
        FROM unnest($2::text[]) AS browser CROSS JOIN jsonb_array_elements($3::jsonb) AS viewport RETURNING id
      ), steps AS (
        INSERT INTO step_runs (variant_id,step_key,position,step)
        SELECT variants.id, value->>'id', ordinality, value
        FROM variants CROSS JOIN jsonb_array_elements($6::jsonb) WITH ORDINALITY
      )
      INSERT INTO outbox_events (variant_id) SELECT id FROM variants
    `, [run.id, plan.matrix.browsers, JSON.stringify(plan.matrix.viewports), plan.matrix.runnerArch ?? 'x86_64',
      provenance.queueTimeoutMs ?? 60000, JSON.stringify(plan.steps)]);
  }
  await db.query('INSERT INTO idempotency_requests (actor_id,request_key,request_sha256,batch_id) VALUES ($1,$2,$3,$4)',
    [actor.id, key, fingerprint, batch.id]);
  return readBatch(db, batch.id);
}

export async function cancelRun(db: Database, id: string) {
  await one(db, `SELECT b.id FROM run_batches b JOIN runs r ON r.batch_id=b.id WHERE r.id=$1 AND r.deleted_at IS NULL FOR UPDATE OF b`, [id]);
  const updated = await db.query(`UPDATE runs SET cancel_requested_at=COALESCE(cancel_requested_at,now())
    WHERE id=$1 AND status IN ('PENDING','QUEUED','RUNNING')`, [id]);
  if (!updated.rowCount) return readRun(db, id);
  await db.query(`WITH cancelled AS (
      UPDATE run_variants SET cancel_requested_at=COALESCE(cancel_requested_at,now()),
        reason=CASE WHEN status='RUNNING' THEN reason ELSE 'CANCEL_REQUESTED' END,
        status=CASE WHEN status='RUNNING' THEN status ELSE 'CANCELLED' END
      WHERE run_id=$1 AND status IN ('PENDING','QUEUED','RUNNING') RETURNING id,status
    )
    UPDATE step_runs s SET status='SKIPPED',reason='CANCEL_REQUESTED'
    FROM cancelled c WHERE c.id=s.variant_id AND c.status='CANCELLED' AND s.status='PENDING'`, [id]);
  await db.query('SELECT refresh_execution_status($1)', [id]);
  return readRun(db, id);
}

export async function deleteRun(db: Database, id: string, actorId: string) {
  // Runner transitions use this same parent lock, so validation cannot race completion.
  const batch = await one<{ id: string }>(db, `SELECT b.id FROM run_batches b JOIN runs r ON r.batch_id=b.id
    WHERE r.id=$1 AND r.deleted_at IS NULL FOR UPDATE OF b`, [id]);
  const run = await one<{ status: string }>(db, 'SELECT status FROM runs WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [id]);
  const active = await db.query("SELECT id FROM run_variants WHERE run_id=$1 AND status IN ('PENDING','QUEUED','RUNNING') LIMIT 1", [id]);
  if (!['PASSED', 'FAILED', 'TIMED_OUT', 'CANCELLED'].includes(run.status) || active.rowCount) {
    throw new HttpError(409, 'RUN_ACTIVE', '任务尚未结束，请先取消并等待执行结束后再删除');
  }
  // Finalizers must observe the complete immutable result before it is hidden.
  const pending = await db.query(`SELECT id FROM gate_reviews WHERE batch_id=$1 AND status='PENDING'
    UNION ALL SELECT id FROM monitor_observations WHERE batch_id=$1 AND observed_at IS NULL`, [batch.id]);
  if (pending.rowCount) throw new HttpError(409, 'RUN_REVIEW_PENDING', '任务结果正在归档，请稍后再删除');
  return one<{ id: string; deletedAt: string }>(db, `UPDATE runs SET deleted_at=clock_timestamp(),deleted_by=$2
    WHERE id=$1 RETURNING id,deleted_at AS "deletedAt"`, [id, actorId]);
}

export async function rerun(db: Database, actor: RunActor, id: string, key: string, origins: readonly string[], queueTimeoutMs: number) {
  const run = await one<{ versionId: string | null; environmentId: string; plan: CompiledPlan; mode: string }>(db,
    `SELECT r.journey_version_id AS "versionId",r.environment_id AS "environmentId",r.plan,b.mode
      FROM runs r JOIN run_batches b ON b.id=r.batch_id WHERE r.id=$1 AND r.deleted_at IS NULL FOR SHARE OF r`, [id]);
  if (!run.versionId || run.mode === 'TRIAL') throw new HttpError(422, 'PUBLISHED_RUN_REQUIRED', '只能重跑已发布版本的正式任务');
  return createBatch(db, actor, 'rerun:' + key, {
    trigger: 'MANUAL', mode: 'STANDARD', environmentId: run.environmentId, journeys: [{ journeyVersionId: run.versionId }],
    matrix: run.plan.matrix ?? { browsers: ['chromium'], viewports: [run.plan.viewport] }, runtimeOverrides: run.plan.executionOptions,
  }, origins, { previousRunId: id, queueTimeoutMs });
}

export async function listRuns(db: Database, { cursor, limit = 25, journeyId, status, q = '', trigger, environmentId, browser }: {
  cursor?: string; limit?: number; journeyId?: string; status?: string; q?: string; trigger?: string; environmentId?: string;
  browser?: BrowserEngine;
}) {
  const { rows } = await db.query<RunListItem>(`
    ${runSelect(true)},
    (SELECT jsonb_build_object(
      'browsers', COALESCE(array_agg(DISTINCT v.browser ORDER BY v.browser), '{}'),
      'viewports', COALESCE(array_agg(DISTINCT v.viewport ORDER BY v.viewport), '{}'),
      'runnerArchitectures', COALESCE(array_agg(DISTINCT v.runner_arch ORDER BY v.runner_arch), '{}')
    ) FROM run_variants v WHERE v.run_id=r.id) AS matrix,
    (SELECT jsonb_build_object(
      'total', count(*), 'passed', count(*) FILTER (WHERE s.status='PASSED'),
      'warnings', count(*) FILTER (WHERE s.status='PASSED' AND review.has_alert),
      'missingBaselines', count(*) FILTER (WHERE s.status='PASSED' AND review.missing_baseline),
      'failed', count(*) FILTER (WHERE s.status='FAILED'), 'timedOut', count(*) FILTER (WHERE s.status='TIMED_OUT'),
      'cancelled', count(*) FILTER (WHERE s.status='CANCELLED'), 'skipped', count(*) FILTER (WHERE s.status='SKIPPED'),
      'reason', (SELECT v.reason FROM run_variants v WHERE v.run_id=r.id AND v.status=r.status AND v.reason IS NOT NULL
                 ORDER BY v.id LIMIT 1)
    ) FROM run_variants v JOIN step_runs s ON s.variant_id=v.id
      JOIN step_review_quality review ON review.step_run_id=s.id AND review.variant_id=v.id
      WHERE v.run_id=r.id) AS progress
    FROM runs r JOIN run_batches b ON b.id=r.batch_id
    WHERE r.deleted_at IS NULL AND ($1::uuid IS NULL OR (r.created_at,r.id) < (SELECT created_at,id FROM runs WHERE id=$1))
      AND ($2::uuid IS NULL OR r.journey_id=$2) AND ($3::text IS NULL OR r.status=$3)
      AND strpos(lower(r.journey_name || ' ' || r.id::text),lower($4))>0
      AND ($6::text IS NULL OR b.trigger_type=$6) AND ($7::uuid IS NULL OR r.environment_id=$7)
      AND ($8::text IS NULL OR EXISTS (SELECT 1 FROM run_variants v WHERE v.run_id=r.id AND v.browser=$8))
    ORDER BY r.created_at DESC,r.id DESC LIMIT $5
  `, [cursor ?? null, journeyId ?? null, status ?? null, q, limit + 1, trigger ?? null, environmentId ?? null, browser ?? null]);
  return listPage(rows, limit);
}

export function readRun(db: Database, id: string, includeEvidence = false, reviewed = false) {
  return one<RunDetail>(db, `${runSelect(reviewed)}, r.environment_revision_id AS "environmentRevisionId", r.plan_hash AS "planHash",
    r.plan->'executionOptions' AS "executionOptions",
    (SELECT jsonb_agg(jsonb_build_object('id',v.id,'browser',v.browser,'viewport',v.viewport,'runnerArch',v.runner_arch,
      'status',v.status,'reason',v.reason,'queueRetryCount',v.queue_retry_count,'queueDeadlineAt',v.queue_deadline_at)
      ${reviewed ? `|| jsonb_build_object('reviewQuality',(SELECT quality FROM variant_review_quality WHERE variant_id=v.id))` : ''}
      ${includeEvidence ? `|| jsonb_build_object('artifacts',
        COALESCE((SELECT jsonb_agg(${artifactSelect}) FROM artifact_index a WHERE a.variant_id=v.id AND a.kind='TRACE'),'[]'))` : ''}
      ORDER BY v.id) FROM run_variants v WHERE v.run_id=r.id) AS variants,
    (SELECT COALESCE(sum(GREATEST(0, n-1)),0)::int FROM (
      SELECT count(*) AS n FROM step_attempts a JOIN step_runs s ON s.id=a.step_run_id
        JOIN run_variants v ON v.id=s.variant_id WHERE v.run_id=r.id GROUP BY s.id
    ) attempts) AS "retryCount",
    (SELECT reason FROM run_variants WHERE run_id=r.id AND status='TIMED_OUT' LIMIT 1) AS "timeoutReason"
    FROM runs r JOIN run_batches b ON b.id=r.batch_id WHERE r.id=$1 AND r.deleted_at IS NULL`, [id]);
}

export async function readSteps(db: Database, runId: string, variantId: string, stepId?: string) {
  await one(db, 'SELECT v.id FROM run_variants v JOIN runs r ON r.id=v.run_id WHERE v.id=$1 AND v.run_id=$2 AND r.deleted_at IS NULL', [variantId, runId]);
  const { rows } = await db.query<Omit<StepResult, 'retryCount'>>(`
    SELECT s.id, s.position, s.status, s.step, s.duration_ms AS "durationMs", s.final_url AS "finalUrl", s.reason,s.next_retry_at AS "nextRetryAt",
      review.has_alert AS "qualityWarning",review.missing_baseline AS "missingBaseline",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('attemptNo',a.attempt_no,'status',a.status,'startedAt',a.started_at,
        'finishedAt',a.finished_at,'durationMs',a.duration_ms,'timeoutMs',a.timeout_ms,'errorCode',a.error_code,
        'retryable',a.retryable) ORDER BY a.attempt_no) FROM step_attempts a WHERE a.step_run_id=s.id), '[]') AS attempts
    FROM step_runs s JOIN step_review_quality review ON review.step_run_id=s.id AND review.variant_id=s.variant_id
    WHERE s.variant_id=$1 AND ($2::uuid IS NULL OR s.id=$2) ORDER BY s.position
  `, [variantId, stepId ?? null]);
  if (stepId && !rows.length) throw new HttpError(404, 'NOT_FOUND', '节点不存在');
  return rows.map((row): StepResult => ({ ...row, retryCount: Math.max(0, row.attempts.length - 1) }));
}
