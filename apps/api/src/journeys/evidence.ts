import { GetObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { API_V1_PREFIX, ApiErrorSchema, dataResponse, idSchema } from '@openkylin/contracts';
import type { Artifact, AttemptEvidence, Baseline } from '@openkylin/contracts';
import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { LocalAuth } from '../catalog/auth.js';
import { auditChange, HttpError, one, transaction } from '../catalog/database.js';
import type { Database } from '../catalog/database.js';
import { requireJson } from '../catalog/routes.js';
import type { CatalogOptions } from '../catalog/routes.js';

export type EvidenceObjects = { client: S3Client; bucket: string };
export const nodeEvidenceParams = Type.Object({ id: idSchema, variantId: idSchema, stepId: idSchema });
export const artifactSelect = "to_jsonb(a)-ARRAY['variant_id','step_run_id','attempt_no','object_key']";
const artifactFields = 'id,kind,"sizeBytes",sha256,"expiresAt",availability';
const visibleArtifact = `(EXISTS (SELECT 1 FROM run_variants v JOIN runs r ON r.id=v.run_id
  WHERE v.id=artifact_index.variant_id AND r.deleted_at IS NULL)
  OR EXISTS (SELECT 1 FROM visual_baselines b WHERE b.artifact_id=artifact_index.id OR b.dom_artifact_id=artifact_index.id))`;

export async function readAttemptEvidence(db: Database, stepId: string) {
  const { rows } = await db.query<AttemptEvidence>(`
    SELECT e.attempt_no AS "attemptNo",e.rules,e.visual,review.status AS "visualBaselineReview",
      jsonb_array_length(e.network) AS "networkCount",
      (SELECT count(*)::int FROM jsonb_array_elements(e.network) n WHERE n->>'error' IS NOT NULL OR (n->>'status')::int >=400) AS "networkErrorCount",
      (SELECT count(*)::int FROM jsonb_array_elements(e.console) c WHERE c->>'level'='error') AS "consoleErrorCount",
      COALESCE((SELECT jsonb_agg(${artifactSelect} ORDER BY a.kind) FROM artifact_index a
        WHERE a.step_run_id=e.step_run_id AND a.attempt_no=e.attempt_no), '[]') AS artifacts
    FROM attempt_evidence e JOIN step_runs s ON s.id=e.step_run_id
    LEFT JOIN attempt_visual_reviews review ON review.variant_id=s.variant_id
      AND review.step_run_id=e.step_run_id AND review.attempt_no=e.attempt_no
    WHERE e.step_run_id=$1 ORDER BY e.attempt_no`, [stepId]);
  return rows;
}

const id = Type.Object({ id: idSchema });
const artifactQuery = Type.Object({ download: Type.Optional(Type.Boolean()) }, { additionalProperties: false });
const baselinePath = `SELECT b.id,b.artifact_id AS "artifactId",v.browser,v.viewport,e.page_url AS "pageUrl",
  b.status,b.created_at AS "createdAt",b.decided_at AS "decidedAt",b.reason,b.scope
  FROM visual_baselines b JOIN artifacts a ON a.id=b.artifact_id JOIN run_variants v ON v.id=a.variant_id
  JOIN attempt_evidence e ON e.step_run_id=a.step_run_id AND e.attempt_no=a.attempt_no`;
const record = dataResponse(Type.Unknown());
const errors = { 400: ApiErrorSchema, 401: ApiErrorSchema, 403: ApiErrorSchema, 404: ApiErrorSchema, 409: ApiErrorSchema,
  410: ApiErrorSchema, 415: ApiErrorSchema, 422: ApiErrorSchema, 503: ApiErrorSchema };
const logQuery = {
  attempt: Type.Optional(Type.Integer({ minimum: 1, maximum: 6 })),
  offset: Type.Optional(Type.Integer({ minimum: 0, maximum: 64 })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 64 })),
};
const networkQuery = Type.Object({ ...logQuery, statusGroup: Type.Optional(Type.Union([Type.Literal('all'), Type.Literal('errors')])) },
  { additionalProperties: false });
const consoleQuery = Type.Object({ ...logQuery, level: Type.Optional(Type.Union([Type.Literal('info'), Type.Literal('warning'), Type.Literal('error')])) },
  { additionalProperties: false });
const candidateInput = Type.Object({ artifactId: idSchema }, { additionalProperties: false });
const decision = Type.Object({ reason: Type.String({ minLength: 1, maxLength: 500, pattern: '\\S' }) }, { additionalProperties: false });
const baselineQuery = Type.Object({
  artifactId: Type.Optional(idSchema),
  pageUrl: Type.Optional(Type.String({ maxLength: 400 })),
  browser: Type.Optional(Type.Union([Type.Literal('chromium'), Type.Literal('firefox'), Type.Literal('webkit')])),
  width: Type.Optional(Type.Integer({ minimum: 320, maximum: 2560 })),
  height: Type.Optional(Type.Integer({ minimum: 300, maximum: 2160 })),
  before: Type.Optional(Type.String({ format: 'date-time' })),
}, { additionalProperties: false });

async function requireEvidence(auth: LocalAuth, request: FastifyRequest) {
  const identity = await auth.require(request);
  if (!identity.permissions.includes('run:read') || !identity.permissions.includes('evidence:read')) {
    throw new HttpError(404, 'NOT_FOUND', '证据不存在或无权读取');
  }
}

async function queryAttempt(db: Database, params: Static<typeof nodeEvidenceParams>, attempt?: number) {
  const logs = await one<{ network: import('@openkylin/contracts').NetworkEntry[]; console: import('@openkylin/contracts').ConsoleEntry[]; expired: boolean }>(db, `
    SELECT e.network,e.console,p.finished_at+interval '30 days' <= now() AS expired
    FROM attempt_evidence e JOIN step_runs s ON s.id=e.step_run_id
    JOIN step_attempts p ON p.step_run_id=e.step_run_id AND p.attempt_no=e.attempt_no
    JOIN run_variants v ON v.id=s.variant_id JOIN runs r ON r.id=v.run_id
    WHERE v.run_id=$1 AND r.deleted_at IS NULL AND v.id=$2 AND s.id=$3 AND ($4::integer IS NULL OR e.attempt_no=$4)
    ORDER BY e.attempt_no DESC LIMIT 1`, [params.id, params.variantId, params.stepId, attempt ?? null]);
  if (logs.expired) throw new HttpError(410, 'ARTIFACT_EXPIRED', '证据已过期');
  return logs;
}

export function registerEvidenceRoutes(app: FastifyInstance, { database, localAuth, appOrigin }: CatalogOptions, storage: EvidenceObjects) {
  const auth = new LocalAuth(database, localAuth, appOrigin);
  // Immutable image bodies only; authorization and expiry are still checked on every request.
  const images = new Map<string, { body: Uint8Array; at: number }>();
  let imageBytes = 0;
  const prefix = API_V1_PREFIX;
  const options = {
    onRequest: async (_request: FastifyRequest, reply: import('fastify').FastifyReply) => { reply.header('Cache-Control', 'private, no-store'); },
  };
  const logsPath = prefix + '/runs/:id/variants/:variantId/steps/:stepId';
  const logResponse = { ...errors, 200: record };
  app.get<{ Params: Static<typeof nodeEvidenceParams>; Querystring: Static<typeof networkQuery> }>(logsPath + '/network',
    { ...options, schema: { params: nodeEvidenceParams, querystring: networkQuery, response: logResponse } }, async (request) => {
      await requireEvidence(auth, request);
      const { attempt, offset = 0, limit = 64, statusGroup } = request.query;
      const { network } = await queryAttempt(database, request.params, attempt);
      const selected = statusGroup === 'errors' ? network.filter((entry) => entry.error || (entry.status ?? 0) >= 400) : network;
      return { data: selected.slice(offset, offset + limit) };
    });
  app.get<{ Params: Static<typeof nodeEvidenceParams>; Querystring: Static<typeof consoleQuery> }>(logsPath + '/console',
    { ...options, schema: { params: nodeEvidenceParams, querystring: consoleQuery, response: logResponse } }, async (request) => {
      await requireEvidence(auth, request);
      const { attempt, offset = 0, limit = 64, level } = request.query;
      const { console } = await queryAttempt(database, request.params, attempt);
      return { data: (level ? console.filter((entry) => entry.level === level) : console).slice(offset, offset + limit) };
    });
  app.get<{ Params: Static<typeof id> }>(prefix + '/artifacts/:id',
    { ...options, schema: { params: id, response: logResponse } }, async (request) => {
      await requireEvidence(auth, request);
      return { data: await one<Artifact>(database, 'SELECT ' + artifactFields + ' FROM artifact_index WHERE id=$1 AND ' + visibleArtifact, [request.params.id]) };
    });
  app.get<{ Params: Static<typeof id>; Querystring: Static<typeof artifactQuery> }>(prefix + '/artifacts/:id/content',
    { ...options, schema: { params: id, querystring: artifactQuery, response: errors } }, async (request, reply) => {
      await requireEvidence(auth, request);
      const artifact = await one<Artifact & { key: string | null }>(database,
        'SELECT ' + artifactFields + ',object_key AS key FROM artifact_index WHERE id=$1 AND ' + visibleArtifact, [request.params.id]);
      if (artifact.availability === 'EXPIRED') throw new HttpError(410, 'ARTIFACT_EXPIRED', '证据已过期');
      if (!artifact.key || artifact.availability !== 'AVAILABLE') throw new HttpError(404, 'ARTIFACT_UNAVAILABLE', '当前证据不可读取');
      const isImage = artifact.kind.startsWith('SCREENSHOT_');
      const etag = artifact.sha256 ? '"' + artifact.sha256 + '"' : undefined;
      if (isImage) {
        reply.header('Cache-Control', 'private, no-cache');
        reply.header('Vary', 'Cookie, Authorization');
        if (etag) {
          reply.header('ETag', etag);
          if (request.headers['if-none-match'] === etag) return reply.code(304).send();
        }
      }
      let body: Uint8Array;
      try {
        const cached = isImage && images.get(artifact.id);
        if (cached && Date.now() - cached.at < 60000) body = cached.body;
        else {
        const result = await storage.client.send(new GetObjectCommand({ Bucket: storage.bucket, Key: artifact.key }),
          { abortSignal: AbortSignal.timeout(5000) });
        if (!result.Body) throw new Error('Missing object content');
        if (result.ContentLength !== artifact.sizeBytes || result.ContentLength > 16 * 1024 * 1024) {
          await result.Body.transformToWebStream().cancel().catch(() => {});
          throw new Error('Evidence object length does not match metadata');
        }
        body = await result.Body.transformToByteArray();
        if (isImage) {
          for (const [key, value] of images) {
            if (Date.now() - value.at >= 60000 || imageBytes + body.byteLength > 32 * 1024 * 1024) { images.delete(key); imageBytes -= value.body.byteLength; }
          }
          if (!images.has(artifact.id)) { images.set(artifact.id, { body, at: Date.now() }); imageBytes += body.byteLength; }
        }
        }
      } catch (error) {
        if (error instanceof Error && ['NoSuchKey', 'NotFound'].includes(error.name)) {
          throw new HttpError(404, 'ARTIFACT_MISSING', '证据文件不存在');
        }
        throw new HttpError(503, 'ARTIFACT_STORAGE_UNAVAILABLE', '证据存储暂不可用');
      }
      const isTrace = artifact.kind === 'TRACE';
      const isLog = artifact.kind === 'NETWORK' || artifact.kind === 'CONSOLE';
      const extension = isImage ? 'png' : isTrace ? 'zip' : isLog ? 'json' : 'txt';
      const type = isImage ? 'image/png' : isTrace ? 'application/zip' : 'text/plain; charset=utf-8';
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
      if (isTrace || request.query.download) reply.header('Content-Disposition', 'attachment; filename="' + artifact.kind.toLowerCase() + '.' + extension + '"');
      return reply.type(type).send(Buffer.from(body));
    });
  app.get<{ Querystring: Static<typeof baselineQuery> }>(prefix + '/baselines',
    { ...options, schema: { querystring: baselineQuery, response: logResponse } }, async (request) => {
      await requireEvidence(auth, request);
      const { pageUrl, browser, width, height, before, artifactId } = request.query;
      const { rows } = await database.query<Baseline & { scope: string }>(baselinePath + `
        WHERE ($1::text IS NULL OR e.page_url=$1) AND ($2::text IS NULL OR v.browser=$2)
          AND ($3::integer IS NULL OR (v.viewport->>'width')::int=$3) AND ($4::integer IS NULL OR (v.viewport->>'height')::int=$4)
          AND ($5::timestamptz IS NULL OR b.created_at<$5)
          AND ($6::uuid IS NULL OR b.scope=(SELECT ae.baseline_scope FROM artifacts source
              JOIN attempt_evidence ae ON ae.step_run_id=source.step_run_id AND ae.attempt_no=source.attempt_no WHERE source.id=$6))
        ORDER BY b.created_at DESC,b.id LIMIT 100`, [pageUrl ?? null, browser ?? null, width ?? null, height ?? null, before ?? null, artifactId ?? null]);
      return { data: rows.map(({ scope: _scope, ...baseline }) => baseline) };
    });
  const writes = { ...options, preValidation: async (request: FastifyRequest) => requireJson(request) };
  app.post<{ Body: Static<typeof candidateInput> }>(prefix + '/baselines/candidates',
    { ...writes, schema: { body: candidateInput, response: { ...errors, 201: record } } }, async (request, reply) => {
      const actor = await auth.require(request, 'baseline:write', true);
      await requireEvidence(auth, request);
      const candidate = await transaction(database, async (db) => {
        const row = await one<{ scope: string; domId: string | null; visualStatus: string }>(db, `
          SELECT e.baseline_scope AS scope, e.visual->>'status' AS "visualStatus", dom.id AS "domId" FROM artifact_index a
          JOIN attempt_evidence e ON e.step_run_id=a.step_run_id AND e.attempt_no=a.attempt_no
          JOIN run_variants v ON v.id=a.variant_id JOIN runs r ON r.id=v.run_id
          LEFT JOIN artifact_index dom ON dom.step_run_id=e.step_run_id AND dom.attempt_no=e.attempt_no
            AND dom.kind='DOM' AND dom.availability='AVAILABLE'
          WHERE a.id=$1 AND a.kind='SCREENSHOT_CURRENT' AND a.availability='AVAILABLE' AND e.baseline_scope IS NOT NULL
            AND r.finished_at IS NOT NULL AND r.deleted_at IS NULL`, [request.body.artifactId]);
        if (row.visualStatus === 'MATCH') throw new HttpError(409, 'BASELINE_UNCHANGED', '视觉一致，无需更新基线');
        const inserted = await one<{ id: string }>(db, `INSERT INTO visual_baselines(scope,artifact_id,dom_artifact_id,created_by)
          VALUES($1,$2,$3,$4) ON CONFLICT (artifact_id) DO UPDATE SET artifact_id=EXCLUDED.artifact_id RETURNING id`,
        [row.scope, request.body.artifactId, row.domId, actor.id]);
        const { scope: _scope, ...baseline } = await one<Baseline & { scope: string }>(db, baselinePath + ' WHERE b.id=$1', [inserted.id]);
        return baseline;
      });
      return reply.code(201).send({ data: candidate });
    });
  for (const action of ['approve', 'reject'] as const) {
    app.post<{ Params: Static<typeof id>; Body: Static<typeof decision> }>(prefix + '/baselines/:id/' + action,
      { ...writes, schema: { params: id, body: decision, response: logResponse } }, async (request) => {
        const actor = await auth.require(request, 'baseline:write', true);
        await requireEvidence(auth, request);
        const status = action === 'approve' ? 'APPROVED' : 'REJECTED';
        return { data: await transaction(database, async (db) => {
          const id = request.params.id;
          if (action === 'approve') await db.query("SELECT pg_advisory_xact_lock(hashtextextended('baseline-activation',0))");
          const candidate = await one<Baseline & { domId: string | null; scope: string }>(db,
            'SELECT status,scope,artifact_id AS "artifactId",dom_artifact_id AS "domId" FROM visual_baselines WHERE id=$1 FOR UPDATE', [id]);
          if (candidate.status !== 'CANDIDATE') throw new HttpError(409, 'BASELINE_ALREADY_DECIDED', '基线候选已有审批结论');
          const { at } = await one<{ at: string }>(db, 'SELECT clock_timestamp()::text AS at');
          if (action === 'approve') {
            const pinned = await db.query(`UPDATE artifacts SET expires_at=NULL WHERE id=$1 AND availability='AVAILABLE'
              AND (expires_at IS NULL OR expires_at > now())`, [candidate.artifactId]);
            if (!pinned.rowCount) throw new HttpError(422, 'BASELINE_ARTIFACT_UNAVAILABLE', '候选截图已不可用');
            await db.query(`UPDATE artifacts SET expires_at=NULL WHERE id=$1 AND availability='AVAILABLE' AND expires_at > now()`, [candidate.domId]);
            await db.query("UPDATE visual_baselines SET status='SUPERSEDED',superseded_at=$2 WHERE scope=$1 AND status='APPROVED'", [candidate.scope, at]);
          }
          await db.query('UPDATE visual_baselines SET status=$2,decided_by=$3,reason=$4,decided_at=$5 WHERE id=$1',
            [id, status, actor.id, request.body.reason.trim(), at]);
          await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'baseline:write', resourceType: 'baseline',
            resourceId: id, action: 'UPDATE', fields: { status, reason: true }, before: 1, after: 2 });
          const { scope: _scope, ...baseline } = await one<Baseline & { scope: string }>(db, baselinePath + ' WHERE b.id=$1', [id]);
          return baseline;
        }) };
      });
  }
}
