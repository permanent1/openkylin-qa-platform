import { API_V1_PREFIX, ApiErrorSchema, dataResponse, idSchema } from '@openkylin/contracts';
import type { Artifact, AttemptEvidence, RunDetail, StepResult } from '@openkylin/contracts';
import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { LocalAuth } from '../catalog/auth.js';
import { one, transaction } from '../catalog/database.js';
import type { Database } from '../catalog/database.js';
import type { CatalogOptions } from '../catalog/routes.js';
import { artifactSelect } from '../journeys/evidence.js';
import { readRun } from '../journeys/runs.js';
import { requireToken } from '../journeys/tokens.js';

type QualityStatus = 'PASS' | 'WARN' | 'BLOCK' | 'UNKNOWN';
type QualitySummary = { status: QualityStatus; warningCount: number; categories: string[] };
type VariantQuality = QualitySummary & { checks: string[]; missingBaseline: boolean };
type ReportArtifact = Artifact & { contentUrl?: string };
type ReportEvidence = Omit<AttemptEvidence, 'artifacts'> & { artifacts: ReportArtifact[] };
type ReportStep = Pick<StepResult, 'id' | 'position' | 'status' | 'durationMs' | 'reason' | 'attempts' | 'retryCount'> & {
  key: string; name: string; finalUrl?: string | null; evidence?: ReportEvidence[];
};
type ReportVariant = Omit<RunDetail['variants'][number], 'artifacts'> & {
  quality: VariantQuality; steps: ReportStep[]; artifacts?: ReportArtifact[];
};
type GateSummary = { id: string; status: string; ruleVersion: number | null; summary: unknown; finishedAt: string | null };
type RunReport = {
  schemaVersion: '1.0';
  generatedAt: string;
  run: Omit<RunDetail, 'variants'>;
  quality: QualitySummary;
  variants: ReportVariant[];
  gate: GateSummary | null;
};

const parameters = Type.Object({ id: idSchema });
const reportQuery = Type.Object({ format: Type.Union([Type.Literal('html'), Type.Literal('json')]) }, { additionalProperties: false });
const unavailableQuality: VariantQuality = {
  status: 'UNKNOWN', warningCount: 0, categories: [], checks: [], missingBaseline: false,
};

function linkArtifact(artifact: Artifact): ReportArtifact {
  return artifact.availability === 'AVAILABLE'
    ? { ...artifact, contentUrl: API_V1_PREFIX + '/artifacts/' + encodeURIComponent(artifact.id) + '/content' }
    : artifact;
}

async function readEvidenceForReport(db: Database, runId: string) {
  const { rows } = await db.query<AttemptEvidence & { stepId: string }>(`
    SELECT s.id AS "stepId",e.attempt_no AS "attemptNo",e.rules,e.visual,
      jsonb_array_length(e.network) AS "networkCount",
      (SELECT count(*)::int FROM jsonb_array_elements(e.network) n WHERE n->>'error' IS NOT NULL OR (n->>'status')::int >=400) AS "networkErrorCount",
      (SELECT count(*)::int FROM jsonb_array_elements(e.console) c WHERE c->>'level'='error') AS "consoleErrorCount",
      COALESCE((SELECT jsonb_agg(${artifactSelect} ORDER BY a.kind) FROM artifact_index a
        WHERE a.step_run_id=s.id AND a.attempt_no=e.attempt_no), '[]') AS artifacts
    FROM attempt_evidence e JOIN step_runs s ON s.id=e.step_run_id
    JOIN run_variants v ON v.id=s.variant_id WHERE v.run_id=$1 ORDER BY s.id,e.attempt_no`, [runId]);
  const byStep = new Map<string, ReportEvidence[]>();
  for (const { stepId, ...item } of rows) {
    const evidence = byStep.get(stepId) ?? [];
    evidence.push({ ...item, artifacts: item.artifacts.map(linkArtifact) });
    byStep.set(stepId, evidence);
  }
  return byStep;
}

async function readReport(db: Database, id: string, includeEvidence: boolean): Promise<RunReport> {
  const { variants: runVariants, ...run } = await readRun(db, id, includeEvidence);
  const { rows: qualities } = await db.query<VariantQuality & { variantId: string }>(`
    SELECT q.variant_id AS "variantId",q.quality AS status,q.warning_count::int AS "warningCount",q.categories,q.checks,
      q.missing_baseline AS "missingBaseline" FROM variant_quality q JOIN run_variants v ON v.id=q.variant_id WHERE v.run_id=$1`, [id]);
  const byVariant = new Map(qualities.map(({ variantId, ...quality }) => [variantId, quality]));
  const { rows: stepRows } = await db.query<Omit<ReportStep, 'retryCount'> & { variantId: string }>(`
    SELECT s.variant_id AS "variantId",s.id,s.position,s.status,s.step_key AS key,s.step->>'name' AS name,s.reason,s.duration_ms AS "durationMs",
      ${includeEvidence ? 's.final_url AS "finalUrl",' : ''}
      COALESCE((SELECT jsonb_agg(jsonb_build_object('attemptNo',a.attempt_no,'status',a.status,'startedAt',a.started_at,
        'finishedAt',a.finished_at,'durationMs',a.duration_ms,'timeoutMs',a.timeout_ms,'errorCode',a.error_code,
        'retryable',a.retryable) ORDER BY a.attempt_no) FROM step_attempts a WHERE a.step_run_id=s.id), '[]') AS attempts
    FROM step_runs s JOIN run_variants v ON v.id=s.variant_id WHERE v.run_id=$1 ORDER BY s.variant_id,s.position`, [id]);
  const evidence = includeEvidence ? await readEvidenceForReport(db, id) : undefined;
  const stepsByVariant = new Map<string, ReportStep[]>();
  for (const { variantId, ...step } of stepRows) {
    const steps = stepsByVariant.get(variantId) ?? [];
    steps.push({ ...step, retryCount: Math.max(0, step.attempts.length - 1), ...(evidence ? { evidence: evidence.get(step.id) ?? [] } : {}) });
    stepsByVariant.set(variantId, steps);
  }
  const variants = runVariants.map(({ artifacts, ...variant }): ReportVariant => ({
    ...variant,
    quality: byVariant.get(variant.id) ?? unavailableQuality,
    steps: stepsByVariant.get(variant.id) ?? [],
    ...(artifacts ? { artifacts: artifacts.map(linkArtifact) } : {}),
  }));
  const status: QualityStatus = run.quality ?? 'UNKNOWN';
  const quality = { status, warningCount: variants.reduce((total, item) => total + item.quality.warningCount, 0),
    categories: [...new Set(variants.flatMap((item) => item.quality.categories))].sort() };
  const { rows: [gate] } = await db.query<GateSummary>(`
    SELECT id,status,rule_version AS "ruleVersion",summary,finished_at AS "finishedAt" FROM gate_reviews WHERE batch_id=$1`, [run.batchId]);
  return { schemaVersion: '1.0', generatedAt: new Date().toISOString(), run, quality, variants, gate: gate ?? null };
}

const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value: unknown) => String(value instanceof Date ? value.toISOString() : value ?? '—')
  .replace(/[&<>"']/g, (char) => htmlEntities[char as keyof typeof htmlEntities]);
const time = (value: number | null) => value === null ? '—' : value + ' ms';

function renderArtifacts(artifacts: Artifact[], origin: string) {
  if (!artifacts.length) return '<p>暂无证据文件</p>';
  return `<ul>${artifacts.map((artifact) => {
    const linked = linkArtifact(artifact);
    const label = escapeHtml(artifact.kind);
    const title = linked.contentUrl ? `<a href="${escapeHtml(origin + linked.contentUrl)}">${label}</a>` : label;
    return `<li>${title} · ${escapeHtml(artifact.availability)}${artifact.sizeBytes === null ? '' : ' · ' + escapeHtml(artifact.sizeBytes) + ' 字节'}</li>`;
  }).join('')}</ul>`;
}

function renderStep(step: ReportStep, origin: string) {
  const attempts = step.attempts.map((attempt) => `<li>第 ${escapeHtml(attempt.attemptNo)} 次 · ${escapeHtml(attempt.status)}
    · ${escapeHtml(time(attempt.durationMs))}${attempt.errorCode ? ' · ' + escapeHtml(attempt.errorCode) : ''}</li>`).join('');
  const evidence = step.evidence?.map((item) => `<section><h5>第 ${escapeHtml(item.attemptNo)} 次证据</h5>
    <ul>${item.rules.map((rule) => `<li>${escapeHtml(rule.rule)} · ${escapeHtml(rule.status)}
      ${rule.findings.map((finding) => `<p>${escapeHtml(finding.code)} · ${escapeHtml(finding.message)}
        ${finding.target ? ' · ' + escapeHtml(finding.target) : ''}</p>`).join('')}</li>`).join('')}</ul>
    <p>视觉 ${escapeHtml(item.visual.status)} · 差异 ${escapeHtml(item.visual.differenceBps === null ? '—' : (item.visual.differenceBps / 100).toFixed(2) + '%')}
      · 网络 ${escapeHtml(item.networkCount)} 条 · 网络异常 ${escapeHtml(item.networkErrorCount)} 条 · 控制台异常 ${escapeHtml(item.consoleErrorCount)} 条</p>
    ${renderArtifacts(item.artifacts, origin)}</section>`).join('') ?? '';
  return `<section class="node"><h4>${escapeHtml(step.position)}. ${escapeHtml(step.name)}</h4>
    <p>${escapeHtml(step.status)} · ${escapeHtml(time(step.durationMs))} · 重试 ${escapeHtml(step.retryCount)} 次
      ${step.reason ? ' · ' + escapeHtml(step.reason) : ''}</p>
    ${step.finalUrl ? `<p class="muted">${escapeHtml(step.finalUrl)}</p>` : ''}
    ${attempts ? `<ol>${attempts}</ol>` : '<p>暂无尝试记录</p>'}
    ${evidence}</section>`;
}

export function renderReportHtml(report: RunReport, origin: string) {
  const { run, quality, gate } = report;
  const details = [
    ['运行编号', run.id], ['批次编号', run.batchId], ['旅程版本', run.version ?? '草稿'],
    ['执行状态', run.status], ['触发方式', run.trigger], ['环境', run.environmentName],
    ['环境修订', run.environmentRevisionId], ['源码哈希', run.sourceSha256], ['计划哈希', run.planHash],
    ['创建时间', run.createdAt], ['开始时间', run.startedAt], ['完成时间', run.finishedAt], ['耗时', time(run.durationMs)],
    ['重试次数', run.retryCount], ['超时原因', run.timeoutReason], ['质量结论', quality.status], ['质量告警', quality.warningCount],
    ['涉及的检测类别', quality.categories.length ? quality.categories.join('、') : '—'],
  ];
  const variants = report.variants.map((variant) => `<section class="variant"><h3>${escapeHtml(variant.browser)} ·
    ${escapeHtml(variant.viewport.width)}×${escapeHtml(variant.viewport.height)} · ${escapeHtml(variant.runnerArch)}</h3>
    <p>执行 ${escapeHtml(variant.status)} · 质量 ${escapeHtml(variant.quality.status)} · ${escapeHtml(variant.quality.warningCount)} 条告警</p>
    ${variant.artifacts ? renderArtifacts(variant.artifacts, origin) : ''}
    ${variant.steps.map((step) => renderStep(step, origin)).join('')}</section>`).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>运行报告 · ${escapeHtml(run.journeyName)}</title>
  <style>
    body{background:#f5f7fa;color:#172b4d;font:15px/1.55 system-ui,sans-serif;margin:0;padding:1.5rem}
    main{max-width:1100px;margin:auto} h1,h2,h3,h4,h5,p{margin:.4rem 0} h2{margin-top:1rem} a{color:#0052d9}
    dl,.variant,.node,pre{background:white;border:1px solid #e5e8ec;border-radius:6px;padding:1rem;margin:.75rem 0}
    dl{display:grid;grid-template-columns:minmax(7rem,11rem) 1fr;gap:.5rem} dt,.muted{color:#526581}
    dd{margin:0;overflow-wrap:anywhere} pre{white-space:pre-wrap;overflow-wrap:anywhere}
  </style></head><body><main>
  <h1>${escapeHtml(run.journeyName)}</h1><p class="muted">运行报告 · ${escapeHtml(report.generatedAt)}</p>
  <dl>${details.map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>
  <h2>执行配置</h2><pre>${escapeHtml(JSON.stringify(run.executionOptions, null, 2))}</pre>
  ${run.ci ? `<h2>CI 上下文</h2><pre>${escapeHtml(JSON.stringify(run.ci, null, 2))}</pre>` : ''}
  ${gate ? `<h2>CI 门禁</h2><p>${escapeHtml(gate.status)} · 规则版本 ${escapeHtml(gate.ruleVersion)}</p>
    <pre>${escapeHtml(JSON.stringify(gate.summary, null, 2))}</pre>` : ''}
  <h2>运行矩阵与步骤</h2>${variants}
  </main></body></html>`;
}

export function registerReportRoutes(app: FastifyInstance, { database, localAuth, appOrigin }: CatalogOptions) {
  const auth = new LocalAuth(database, localAuth, appOrigin);
  app.get<{ Params: Static<typeof parameters>; Querystring: Static<typeof reportQuery> }>(API_V1_PREFIX + '/runs/:id/report', {
    schema: {
      summary: '下载带执行和证据摘要的运行报告', tags: ['Reports'], params: parameters, querystring: reportQuery,
      response: {
        200: { content: {
          'application/json': { schema: dataResponse(Type.Unknown()) },
          'text/html': { schema: Type.String() },
        } },
        400: ApiErrorSchema, 401: ApiErrorSchema, 403: ApiErrorSchema, 404: ApiErrorSchema,
      },
    },
    onRequest: async (_request, reply) => {
      reply.header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff');
    },
  }, async (request, reply) => {
    const id = request.params.id;
    const report = await transaction(database, async (db) => {
      await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      let includeEvidence = false;
      if (request.headers.authorization) {
        const token = await requireToken(db, request, 'run:read');
        await one(db, 'SELECT r.id FROM runs r JOIN run_batches b ON b.id=r.batch_id WHERE r.id=$1 AND b.execution_token_id=$2',
          [id, token.id]);
      } else {
        includeEvidence = (await auth.require(request, 'run:read', false, db)).permissions.includes('evidence:read');
      }
      return readReport(db, id, includeEvidence);
    });
    const { format } = request.query;
    reply.header('Content-Disposition', `attachment; filename="run-${id}.${format}"`);
    if (format === 'json') return reply.type('application/json; charset=utf-8').send({ data: report });
    reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox");
    const candidate = URL.parse(appOrigin ?? `${request.protocol}://${request.host}`);
    const rawBasePath = (process.env.APP_BASE_PATH ?? '').replace(/\/+$/, '');
    const basePath = /^\/[a-zA-Z0-9/_-]+$/.test(rawBasePath) ? rawBasePath : '';
    const origin = candidate && ['https:', 'http:'].includes(candidate.protocol) ? candidate.origin + basePath : '';
    return reply.type('text/html; charset=utf-8').send(renderReportHtml(report, origin));
  });
}
