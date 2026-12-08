import { API_V1_PREFIX, ApiErrorSchema, dataResponse, idSchema, qualityChecks, repositorySchema } from '@openkylin/contracts';
import type { CiContext, GateReview, GateRule, GateRuleInput } from '@openkylin/contracts';
import { Type } from '@sinclair/typebox';
import type { Static, TSchema } from '@sinclair/typebox';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { LocalAuth } from '../catalog/auth.js';
import { auditChange, checkRevision, HttpError, one, transaction } from '../catalog/database.js';
import type { Database } from '../catalog/database.js';
import { expectedRevision, requireJson, versioned } from '../catalog/routes.js';
import type { CatalogOptions } from '../catalog/routes.js';
import { requireToken } from '../journeys/tokens.js';
import { evaluateGate } from './evaluate-gate.js';
import type { GateRun } from './evaluate-gate.js';

const id = Type.Object({ id: idSchema });
const ruleBody = Type.Object({
  repository: repositorySchema,
  name: Type.String({ minLength: 1, maxLength: 100, pattern: '\\S' }),
  enabled: Type.Boolean(),
  requiredJourneyIds: Type.Array(idSchema, { uniqueItems: true, maxItems: 5 }),
  requiredChecks: Type.Array(Type.Union(qualityChecks.map((kind) => Type.Literal(kind))), { uniqueItems: true, maxItems: 4 }),
  maxWarningCount: Type.Integer({ minimum: 0, maximum: 10000 }),
  maxDurationMs: Type.Integer({ minimum: 1000, maximum: 3600000 }),
  requireApprovedVisualBaseline: Type.Boolean(),
}, { additionalProperties: false });
const rulePatch = Type.Partial(Type.Omit(ruleBody, ['repository']), { additionalProperties: false, minProperties: 1 });
const reviewQuery = Type.Object({
  repository: Type.Optional(repositorySchema),
  commitSha: Type.Optional(Type.String({ pattern: '^[a-fA-F0-9]{7,40}$' })),
  pullRequestNumber: Type.Optional(Type.Integer({ minimum: 1, maximum: 2147483647 })),
  batchId: Type.Optional(idSchema),
  before: Type.Optional(idSchema),
}, { additionalProperties: false });
const reviewSelect = `SELECT g.id,g.batch_id AS "batchId",g.repository,g.commit_sha AS "commitSha",g.git_ref AS ref,
  g.pull_request_number AS "pullRequestNumber",g.rule_id AS "ruleId",g.rule_version AS "ruleVersion",v.policy AS rule,g.status,
  g.created_at AS "createdAt",g.finished_at AS "finishedAt",g.summary
  FROM gate_reviews g LEFT JOIN gate_rule_versions v ON v.rule_id=g.rule_id AND v.version=g.rule_version`;
const ruleSelect = `SELECT r.id,r.current_version AS version,v.created_at AS "updatedAt",v.policy FROM gate_rules r
  JOIN gate_rule_versions v ON v.rule_id=r.id AND v.version=r.current_version`;
const toRule = ({ policy, ...row }: { policy: GateRuleInput } & Pick<GateRule, 'id' | 'version' | 'updatedAt'>): GateRule => ({ ...policy, ...row });

export async function attachGateReview(db: Database, batchId: string, context: CiContext) {
  const repository = context.repository.toLowerCase();
  const { rows: [rule] } = await db.query<{ id: string; version: number }>(`
    SELECT id,current_version AS version FROM gate_rules WHERE repository=$1 AND ($2::uuid IS NULL OR id=$2)
  `, [repository, context.gateRuleId ?? null]);
  if (context.gateRuleId && !rule) throw new HttpError(422, 'GATE_RULE_UNAVAILABLE', '门禁规则未绑定此仓库');
  await db.query(`
    INSERT INTO gate_reviews(batch_id,repository,commit_sha,git_ref,pull_request_number,rule_id,rule_version)
    VALUES ($1,$2,$3,$4,$5,$6,$7)
  `, [batchId, repository, context.commitSha.toLowerCase(), context.ref, context.pullRequestNumber ?? null, rule?.id ?? null, rule?.version ?? null]);
}

export async function finalizeGateReview(pool: Pool) {
  return transaction(pool, async (db) => {
    const { rows: [review] } = await db.query<{ id: string; batchId: string; rule: GateRuleInput | null }>(`
      SELECT g.id,g.batch_id AS "batchId",v.policy AS rule FROM gate_reviews g JOIN run_batches b ON b.id=g.batch_id
      LEFT JOIN gate_rule_versions v ON v.rule_id=g.rule_id AND v.version=g.rule_version
      WHERE g.status='PENDING' AND b.status IN ('PASSED','FAILED','TIMED_OUT','CANCELLED')
      ORDER BY g.created_at,g.id LIMIT 1 FOR UPDATE OF g SKIP LOCKED
    `);
    if (!review) return false;
    const { rows: runs } = await db.query<GateRun>(`
      SELECT r.id,r.journey_id AS "journeyId",r.status,r.duration_ms AS "durationMs",
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id',v.id,'quality',q.quality,'warningCount',q.warning_count,
          'checks',q.checks,'missingBaseline',q.missing_baseline) ORDER BY v.id)
          FROM run_variants v JOIN variant_quality q ON q.variant_id=v.id WHERE v.run_id=r.id),'[]') AS variants
      FROM runs r WHERE r.batch_id=$1 ORDER BY r.created_at,r.id
    `, [review.batchId]);
    const { status, ...summary } = evaluateGate(review.rule, runs);
    await db.query(`UPDATE gate_reviews SET status=$2,summary=$3,finished_at=clock_timestamp() WHERE id=$1`, [review.id, status, summary]);
    return true;
  });
}

export function startGateMaintenance(pool: Pool, onError: () => void) {
  let active: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (active) return;
    active = (async () => {
      for (let index = 0; index < 10 && await finalizeGateReview(pool); index++) {
        // Drain a bounded number of finished batches per tick.
      }
    })().catch(onError).finally(() => { active = undefined; });
  }, 1000);
  return async () => { clearInterval(timer); await active; };
}

async function validateJourneyIds(db: Database, input: GateRuleInput) {
  if (!input.requiredJourneyIds.length) return;
  const { rowCount } = await db.query('SELECT id FROM journeys WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR SHARE', [input.requiredJourneyIds]);
  if (rowCount !== input.requiredJourneyIds.length) throw new HttpError(422, 'GATE_UNKNOWN_JOURNEY', '必需旅程不存在');
}

export function registerGateRoutes(app: FastifyInstance, { database, localAuth, appOrigin }: CatalogOptions) {
  const auth = new LocalAuth(database, localAuth, appOrigin);
  const path = (suffix: string) => API_V1_PREFIX + suffix;
  const response = Object.fromEntries([400, 401, 403, 404, 409, 412, 415, 422, 428, 503].map((code) => [code, ApiErrorSchema]));
  const options = (schema: { params?: TSchema; body?: TSchema; querystring?: TSchema } = {}, status = 200) => ({
    schema: { ...schema, tags: ['Quality gates'], response: { ...response, [status]: dataResponse(Type.Unknown()) } },
    onRequest: async (_request: FastifyRequest, reply: import('fastify').FastifyReply) => { reply.header('Cache-Control', 'no-store'); },
    ...(schema.body ? { preValidation: async (request: FastifyRequest) => requireJson(request) } : {}),
  });
  app.get(path('/gate-rules'), options(), async (request) => {
    await auth.require(request, 'run:read');
    const { rows } = await database.query<Parameters<typeof toRule>[0]>(ruleSelect + ' ORDER BY r.repository');
    return { data: rows.map(toRule) };
  });
  app.get<{ Params: Static<typeof id> }>(path('/gate-rules/:id'), options({ params: id }), async (request, reply) => {
    await auth.require(request, 'run:read');
    const rule = toRule(await one<Parameters<typeof toRule>[0]>(database, ruleSelect + ' WHERE r.id=$1', [request.params.id]));
    const { data } = versioned(reply, { ...rule, revision: rule.version });
    return { data };
  });
  app.post<{ Body: Static<typeof ruleBody> }>(path('/gate-rules'), options({ body: ruleBody }, 201), async (request, reply) => {
    const actor = await auth.require(request, 'gate:write', true);
    const input: GateRuleInput = { ...request.body, repository: request.body.repository.toLowerCase(), name: request.body.name.trim() };
    const rule = await transaction(database, async (db) => {
      await validateJourneyIds(db, input);
      const { id } = await one<{ id: string }>(db, 'INSERT INTO gate_rules(repository) VALUES($1) RETURNING id', [input.repository]);
      await db.query('INSERT INTO gate_rule_versions(rule_id,version,policy,actor_id) VALUES ($1,1,$2,$3)', [id, input, actor.id]);
      await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'gate:write', resourceType: 'gate_rule',
        resourceId: id, action: 'CREATE', fields: input, before: null, after: 1 });
      return toRule(await one<Parameters<typeof toRule>[0]>(db, ruleSelect + ' WHERE r.id=$1', [id]));
    });
    reply.code(201).header('Location', path('/gate-rules/' + rule.id));
    return versioned(reply, { ...rule, revision: rule.version });
  });
  app.patch<{ Params: Static<typeof id>; Body: Static<typeof rulePatch> }>(path('/gate-rules/:id'),
    options({ params: id, body: rulePatch }), async (request, reply) => {
      const actor = await auth.require(request, 'gate:write', true);
      const expected = expectedRevision(request);
      const rule = await transaction(database, async (db) => {
        const id = request.params.id;
        const current = await one<Parameters<typeof toRule>[0]>(db, ruleSelect + ' WHERE r.id=$1 FOR UPDATE OF r', [id]);
        checkRevision(expected, current.version);
        const input = { ...current.policy, ...request.body, name: (request.body.name ?? current.policy.name).trim() };
        await validateJourneyIds(db, input);
        const version = current.version + 1;
        await db.query('INSERT INTO gate_rule_versions(rule_id,version,policy,actor_id) VALUES ($1,$2,$3,$4)', [id, version, input, actor.id]);
        await db.query('UPDATE gate_rules SET current_version=$2 WHERE id=$1', [id, version]);
        await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'gate:write', resourceType: 'gate_rule',
          resourceId: id, action: 'UPDATE', fields: request.body, before: current.version, after: version });
        return toRule(await one<Parameters<typeof toRule>[0]>(db, ruleSelect + ' WHERE r.id=$1', [id]));
      });
      return versioned(reply, { ...rule, revision: rule.version });
    });
  app.get<{ Querystring: Static<typeof reviewQuery> }>(path('/gate-reviews'), options({ querystring: reviewQuery }), async (request) => {
    await auth.require(request, 'run:read');
    const { repository, commitSha, pullRequestNumber, batchId, before } = request.query;
    const { rows } = await database.query<GateReview>(reviewSelect + `
      WHERE NOT EXISTS (SELECT 1 FROM runs r WHERE r.batch_id=g.batch_id AND r.deleted_at IS NOT NULL)
        AND ($1::text IS NULL OR g.repository=$1) AND ($2::text IS NULL OR starts_with(g.commit_sha,$2))
        AND ($3::integer IS NULL OR g.pull_request_number=$3) AND ($4::uuid IS NULL OR g.batch_id=$4)
        AND ($5::uuid IS NULL OR (g.created_at,g.id)<(SELECT created_at,id FROM gate_reviews WHERE id=$5))
      ORDER BY g.created_at DESC,g.id DESC LIMIT 100
    `, [repository?.toLowerCase() ?? null, commitSha?.toLowerCase() ?? null, pullRequestNumber ?? null, batchId ?? null, before ?? null]);
    return { data: rows };
  });
  app.get<{ Params: Static<typeof id> }>(path('/gate-reviews/:id'), options({ params: id }), async (request) => {
    if (request.headers.authorization) {
      const token = await requireToken(database, request, 'run:read');
      await one(database, 'SELECT g.id FROM gate_reviews g JOIN run_batches b ON b.id=g.batch_id WHERE g.id=$1 AND b.execution_token_id=$2',
        [request.params.id, token.id]);
    } else await auth.require(request, 'run:read');
    return { data: await one<GateReview>(database, reviewSelect + ` WHERE g.id=$1
      AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.batch_id=g.batch_id AND r.deleted_at IS NOT NULL)`, [request.params.id]) };
  });
}
