import type { FastifyInstance, FastifyRequest, FastifySchema } from 'fastify';
import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';
import {
  API_V1_PREFIX, ApiErrorSchema, browsers, dataResponse, draftInput, dslV1Schema, dslVersion, idSchema,
  journeyCreateInput, journeyPatch, publishInput, runBatchInput, runStates, validateJourneyInput, scheduleInput, scheduleTimingSchema,
} from '@openkylin/contracts';
import type { DslValidation, JourneyCreateInput, PublishInput, RunBatchInput } from '@openkylin/contracts';
import { LocalAuth } from '../catalog/auth.js';
import { auditChange, checkRevision, HttpError, one, transaction } from '../catalog/database.js';
import { expectedRevision, requireJson, versioned } from '../catalog/routes.js';
import type { CatalogOptions } from '../catalog/routes.js';
import { compileJourney } from './compiler.js';
import {
  compareVersions, compileForEnvironment, createJourney, findDraft, listJourneys, listVersions, publishVersion,
  readJourney, readVersion, saveDraft, updateJourney, deleteJourney,
} from './store.js';
import { cancelRun, createBatch, deleteRun, listRuns, readBatch, readRun, readSteps, rerun } from './runs.js';
import { readAttemptEvidence } from './evidence.js';
import { listSchedules, readSchedule, saveSchedule, scheduleTimes, triggerSchedule } from './schedules.js';
import { createToken, deleteToken, listTokens, readToken, requireToken, revokeToken, tokenInput } from './tokens.js';

const id = Type.Object({ id: idSchema });
const schedulePatch = Type.Partial(scheduleInput, { additionalProperties: false, minProperties: 1 });
const versionParams = Type.Object({ id: idSchema, versionId: idSchema });
const variantsParams = Type.Object({ id: idSchema, variantId: idSchema });
const nodeParams = Type.Object({ id: idSchema, variantId: idSchema, stepId: idSchema });
const versionComparison = Type.Object({ fromVersionId: idSchema, toVersionId: idSchema });
const pagination = {
  cursor: Type.Optional(idSchema), limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
};
const journeyQuery = Type.Object({
  ...pagination, q: Type.Optional(Type.String({ maxLength: 100 })), persona: Type.Optional(Type.String({ maxLength: 100 })),
  siteId: Type.Optional(idSchema), enabled: Type.Optional(Type.Boolean()),
}, { additionalProperties: false });
const runQuery = Type.Object({
  ...pagination, journeyId: Type.Optional(idSchema), environmentId: Type.Optional(idSchema), q: Type.Optional(Type.String({ maxLength: 100 })),
  status: Type.Optional(Type.Unsafe<string>({ type: 'string', enum: [...runStates] })),
  trigger: Type.Optional(Type.Union(['MANUAL', 'SCHEDULE', 'API', 'CI'].map((item) => Type.Literal(item)))),
  browser: Type.Optional(Type.Union(browsers.map((browser) => Type.Literal(browser)))),
}, { additionalProperties: false });
const listResponse = Type.Object({
  data: Type.Array(Type.Unknown()), page: Type.Object({ nextCursor: Type.Union([Type.String(), Type.Null()]) }),
});
const resource = dataResponse(Type.Unknown());
const responseErrors = {
  400: ApiErrorSchema, 401: ApiErrorSchema, 403: ApiErrorSchema, 404: ApiErrorSchema, 409: ApiErrorSchema,
  412: ApiErrorSchema, 415: ApiErrorSchema, 422: ApiErrorSchema, 428: ApiErrorSchema, 503: ApiErrorSchema,
};
type Id = Static<typeof id>;

function idempotencyKey(request: FastifyRequest) {
  const key = request.headers['idempotency-key'];
  if (typeof key !== 'string' || !/^[A-Za-z0-9_.-]{1,128}$/.test(key)) throw new HttpError(400, 'IDEMPOTENCY_KEY_REQUIRED', '需要有效的 Idempotency-Key');
  return key;
}

export function registerJourneyRoutes(app: FastifyInstance, { database, localAuth, appOrigin }: CatalogOptions,
  fixtureOrigins: readonly string[], queueTimeoutMs = 60000) {
  const auth = new LocalAuth(database, localAuth, appOrigin);
  const path = (part: string) => API_V1_PREFIX + part;
  const options = (schema: FastifySchema, write = false) => ({
    schema: { ...schema, tags: ['Journeys and runs'], response: Object.assign({}, responseErrors, schema.response) },
    onRequest: async (_request: FastifyRequest, reply: import('fastify').FastifyReply) => { reply.header('Cache-Control', 'no-store'); },
    ...(write ? { preValidation: async (request: FastifyRequest) => requireJson(request) } : {}),
  });
  app.get<{ Params: { schemaVersion: string } }>(path('/dsl/schemas/:schemaVersion'), options({
    params: Type.Object({ schemaVersion: Type.String({ maxLength: 40 }) }), response: { 200: resource },
  }), async (request) => {
    await auth.require(request, 'catalog:read');
    if (request.params.schemaVersion !== dslVersion) throw new HttpError(404, 'SCHEMA_NOT_FOUND', 'DSL Schema 版本不存在');
    return { data: dslV1Schema };
  });

  app.get<{ Querystring: Static<typeof journeyQuery> }>(path('/journeys'), options({ querystring: journeyQuery, response: { 200: listResponse } }), async (request) => {
    const actor = await auth.require(request, 'catalog:read');
    return listJourneys(database, request.query, actor.permissions.includes('run:read'));
  });
  app.post<{ Body: JourneyCreateInput }>(path('/journeys'), options({ body: journeyCreateInput, response: { 201: resource } }, true), async (request, reply) => {
    const actor = await auth.require(request, 'journey:write', true);
    const { draft, ...input } = request.body;
    const row = await transaction(database, async (db) => {
      let validation: DslValidation | undefined;
      if (draft) {
        ({ validation } = await compileForEnvironment(db, draft, input, draft.environmentId, fixtureOrigins));
        if (!validation.valid) throw new HttpError(422, 'DSL_INVALID', '旅程校验失败', validation.diagnostics);
      }
      const result = await createJourney(db, input);
      if (draft) await saveDraft(db, result, actor, draft);
      await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'journey:write', resourceType: 'journey',
        resourceId: result.id, action: 'CREATE', fields: { ...input, ...(draft ? { validationEnvironmentId: draft.environmentId } : {}) }, before: null, after: result.revision });
      return validation ? { ...result, validation } : result;
    });
    reply.code(201).header('Location', path('/journeys/' + row.id));
    return versioned(reply, row);
  });
  app.get<{ Params: Id }>(path('/journeys/:id'), options({ params: id, response: { 200: resource } }), async (request, reply) => {
    await auth.require(request, 'catalog:read');
    return versioned(reply, await readJourney(database, request.params.id));
  });
  app.delete<{ Params: Id }>(path('/journeys/:id'), options({ params: id, response: { 200: resource } }), async request => {
    const actor = await auth.require(request, 'rbac:write', true);
    if (!actor.permissions.includes('journey:write') || !actor.permissions.includes('catalog:read')) throw new HttpError(403, 'FORBIDDEN', '删除旅程需要管理员及旅程管理权限');
    const revision = expectedRevision(request);
    return { data: await transaction(database, async db => {
      const result = await deleteJourney(db, request.params.id, revision);
      await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'rbac:write', resourceType: 'journey',
        resourceId: result.id, action: 'DELETE', fields: { deletedAt: result.deletedAt }, before: revision, after: result.revision });
      return result;
    }) };
  });
  app.patch<{ Params: Id; Body: Static<typeof journeyPatch> }>(path('/journeys/:id'), options({ params: id, body: journeyPatch, response: { 200: resource } }, true),
    async (request, reply) => {
      const actor = await auth.require(request, 'journey:write', true);
      const expected = expectedRevision(request);
      const row = await transaction(database, async (db) => {
        const current = await readJourney(db, request.params.id, true);
        checkRevision(expected, current.revision);
        const result = await updateJourney(db, { ...current, ...request.body });
        await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'journey:write', resourceType: 'journey',
          resourceId: result.id, action: 'UPDATE', fields: request.body, before: current.revision, after: result.revision });
        return result;
      });
      return versioned(reply, row);
    });
  app.get<{ Params: Id }>(path('/journeys/:id/draft'), options({ params: id, response: { 200: resource } }), async (request, reply) => {
    await auth.require(request, 'journey:write');
    const draft = await findDraft(database, request.params.id);
    if (!draft) throw new HttpError(404, 'DRAFT_NOT_FOUND', '此旅程尚无草稿');
    return versioned(reply, draft);
  });
  app.put<{ Params: Id; Body: Static<typeof draftInput> }>(path('/journeys/:id/draft'), options({ params: id, body: draftInput, response: { 200: resource, 201: resource } }, true),
    async (request, reply) => {
      const actor = await auth.require(request, 'journey:write', true);
      const result = await transaction(database, async (db) => {
        const journey = await readJourney(db, request.params.id, true);
        const current = await findDraft(db, journey.id);
        if (current) {
          if (request.headers['if-none-match'] === '*') throw new HttpError(412, 'STALE_REVISION', '草稿已存在，请重新读取');
          checkRevision(expectedRevision(request), current.revision);
        } else if (request.headers['if-match']) {
          throw new HttpError(412, 'STALE_REVISION', '草稿版本已变化');
        } else if (request.headers['if-none-match'] !== '*') {
          throw new HttpError(428, 'IF_NONE_MATCH_REQUIRED', '首次保存草稿需要 If-None-Match: *');
        }
        if (Buffer.byteLength(request.body.source, 'utf8') > 65536) throw new HttpError(422, 'SOURCE_TOO_LARGE', 'DSL 源文不能超过 64 KiB');
        const validation = request.body.environmentId
          ? (await compileForEnvironment(db, request.body, journey, request.body.environmentId, fixtureOrigins)).validation
          : compileJourney(request.body, journey.slug).validation;
        const saved = await saveDraft(db, journey, actor, request.body);
        return { saved, validation, created: !current };
      });
      if (result.created) reply.code(201);
      return versioned(reply, { ...result.saved, validation: result.validation });
    });
  app.post<{ Params: Id; Body: Static<typeof validateJourneyInput> }>(path('/journeys/:id/validate'),
    options({ params: id, body: validateJourneyInput, response: { 200: resource } }, true), async (request) => {
      await auth.require(request, 'journey:write', true);
      const journey = await readJourney(database, request.params.id);
      const { validation } = await compileForEnvironment(database, request.body, journey, request.body.environmentId, fixtureOrigins);
      return { data: validation satisfies DslValidation };
    });
  app.get<{ Params: Id; Querystring: { cursor?: string; limit?: number } }>(path('/journeys/:id/versions'),
    options({ params: id, querystring: Type.Object(pagination, { additionalProperties: false }), response: { 200: listResponse } }),
    async (request) => {
      await auth.require(request, 'catalog:read');
      return listVersions(database, request.params.id, request.query.cursor, request.query.limit);
    });
  app.get<{ Params: Static<typeof versionParams> }>(path('/journeys/:id/versions/:versionId'),
    options({ params: versionParams, response: { 200: resource } }), async (request) => {
      await auth.require(request, 'catalog:read');
      return { data: await readVersion(database, request.params.id, request.params.versionId) };
    });
  app.post<{ Params: Id; Body: PublishInput }>(path('/journeys/:id/versions'), options({ params: id, body: publishInput, response: { 201: resource } }, true),
    async (request, reply) => {
      const actor = await auth.require(request, 'journey:publish', true);
      const expected = expectedRevision(request);
      const version = await transaction(database, async (db) => {
        const journey = await readJourney(db, request.params.id, true);
        checkRevision(expected, journey.revision);
        const result = await publishVersion(db, journey, actor, request.body, fixtureOrigins);
        await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'journey:publish', resourceType: 'journey_version',
          resourceId: result.id, action: 'CREATE', fields: { version: result.version, schemaVersion: result.schemaVersion },
          before: null, after: journey.revision + 1 });
        return result;
      });
      reply.code(201).header('Location', path(`/journeys/${request.params.id}/versions/${version.id}`));
      return { data: version };
    });
  app.get<{ Params: Id; Querystring: Static<typeof versionComparison> }>(path('/journeys/:id/diff'),
    options({ params: id, querystring: versionComparison, response: { 200: resource } }), async (request) => {
      await auth.require(request, 'catalog:read');
      return { data: await compareVersions(database, request.params.id, request.query.fromVersionId, request.query.toVersionId) };
    });

  app.post<{ Body: RunBatchInput }>(path('/run-batches'), options({ body: runBatchInput, response: { 202: resource } }, true), async (request, reply) => {
    const key = idempotencyKey(request);
    const { trigger } = request.body;
    const created = trigger === 'MANUAL'
      ? await auth.require(request, 'run:trigger', true).then((actor) =>
        transaction(database, (db) => createBatch(db, actor, key, request.body, fixtureOrigins, { queueTimeoutMs })))
      : await transaction(database, async (db) => {
        const token = await requireToken(db, request, trigger === 'CI' ? 'ci:trigger' : 'run:trigger', request.body);
        return createBatch(db, { id: token.actorId, permissions: ['run:trigger'] }, 'token:' + token.id + ':' + key, request.body,
          fixtureOrigins, { tokenId: token.id, queueTimeoutMs });
      });
    reply.code(202).header('Location', created.statusUrl);
    return { data: created };
  });
  app.get<{ Params: Id }>(path('/run-batches/:id'), options({ params: id, response: { 200: resource } }), async (request) => {
    if (request.headers.authorization) {
      const token = await requireToken(database, request, 'run:read');
      await one(database, 'SELECT id FROM run_batches WHERE id=$1 AND execution_token_id=$2', [request.params.id, token.id]);
    } else await auth.require(request, 'run:read');
    return { data: await readBatch(database, request.params.id) };
  });
  app.get<{ Querystring: Static<typeof runQuery> }>(path('/runs'), options({ querystring: runQuery, response: { 200: listResponse } }), async (request) => {
    await auth.require(request, 'run:read');
    return listRuns(database, request.query);
  });
  app.get<{ Params: Id }>(path('/runs/:id'), options({ params: id, response: { 200: resource } }), async (request) => {
    let includeEvidence = false;
    if (request.headers.authorization) {
      const token = await requireToken(database, request, 'run:read');
      await one(database, 'SELECT r.id FROM runs r JOIN run_batches b ON b.id=r.batch_id WHERE r.id=$1 AND b.execution_token_id=$2',
        [request.params.id, token.id]);
    } else includeEvidence = (await auth.require(request, 'run:read')).permissions.includes('evidence:read');
    return { data: await readRun(database, request.params.id, includeEvidence, !request.headers.authorization) };
  });
  app.get<{ Params: Static<typeof variantsParams> }>(path('/runs/:id/variants/:variantId/steps'), options({ params: variantsParams, response: { 200: resource } }),
    async (request) => {
      await auth.require(request, 'run:read');
      return { data: await readSteps(database, request.params.id, request.params.variantId) };
    });
  app.get<{ Params: Static<typeof nodeParams> }>(path('/runs/:id/variants/:variantId/steps/:stepId'), options({ params: nodeParams, response: { 200: resource } }),
    async (request) => {
      const actor = await auth.require(request, 'run:read');
      const { id, variantId, stepId } = request.params;
      const includeEvidence = actor.permissions.includes('evidence:read');
      const [step] = await readSteps(database, id, variantId, stepId);
      return { data: includeEvidence ? { ...step, evidence: await readAttemptEvidence(database, stepId) } : step };
    });
  app.delete<{ Params: Id }>(path('/runs/:id'), options({ params: id, response: { 200: resource } }), async (request) => {
    const actor = await auth.require(request, 'rbac:write', true);
    if (!actor.permissions.includes('run:read') || !actor.permissions.includes('run:cancel')) {
      throw new HttpError(403, 'FORBIDDEN', '删除任务需要管理员及任务管理权限');
    }
    return { data: await transaction(database, async (db) => {
      const result = await deleteRun(db, request.params.id, actor.id);
      await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'rbac:write', resourceType: 'run',
        resourceId: result.id, action: 'DELETE', fields: { deletedAt: result.deletedAt }, before: null, after: 1 });
      return result;
    }) };
  });
  app.post<{ Params: Id }>(path('/runs/:id/cancel'), options({ params: id, response: { 200: resource } }), async (request) => {
    await auth.require(request, 'run:cancel', true);
    return { data: await transaction(database, (db) => cancelRun(db, request.params.id)) };
  });
  app.post<{ Params: Id }>(path('/runs/:id/rerun'), options({ params: id, response: { 202: resource } }), async (request, reply) => {
    const actor = await auth.require(request, 'run:trigger', true);
    const key = idempotencyKey(request);
    const created = await transaction(database, (db) => rerun(db, actor, request.params.id, key, fixtureOrigins, queueTimeoutMs));
    reply.code(202).header('Location', created.statusUrl);
    return { data: created };
  });
  app.get(path('/schedules'), options({ response: { 200: resource } }), async (request) => {
    await auth.require(request, 'run:read');
    return { data: await listSchedules(database) };
  });
  app.get<{ Params: Id }>(path('/schedules/:id'), options({ params: id, response: { 200: resource } }), async (request, reply) => {
    await auth.require(request, 'run:read');
    return versioned(reply, await readSchedule(database, request.params.id));
  });
  app.post<{ Body: Static<typeof scheduleTimingSchema> }>(path('/schedules/preview'),
    options({ body: scheduleTimingSchema, response: { 200: resource } }, true), async (request) => {
      await auth.require(request, 'schedule:write', true);
      return { data: { nextRuns: scheduleTimes(request.body.cron, request.body.timeZone) } };
    });
  app.post<{ Body: Static<typeof scheduleInput> }>(path('/schedules'), options({ body: scheduleInput, response: { 201: resource } }, true),
    async (request, reply) => {
      const actor = await auth.require(request, 'schedule:write', true);
      if (!actor.permissions.includes('run:trigger')) throw new HttpError(403, 'FORBIDDEN', '需要运行权限');
      const result = await transaction(database, async (db) => {
        const schedule = await saveSchedule(db, actor, request.body, fixtureOrigins);
        await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'schedule:write', resourceType: 'schedule',
          resourceId: schedule.id, action: 'CREATE', fields: request.body, before: null, after: schedule.revision });
        return schedule;
      });
      reply.code(201).header('Location', path('/schedules/' + result.id));
      return versioned(reply, result);
    });
  app.patch<{ Params: Id; Body: Static<typeof schedulePatch> }>(path('/schedules/:id'),
    options({ params: id, body: schedulePatch, response: { 200: resource } }, true), async (request, reply) => {
      const actor = await auth.require(request, 'schedule:write', true);
      if (!actor.permissions.includes('run:trigger')) throw new HttpError(403, 'FORBIDDEN', '需要运行权限');
      const revision = expectedRevision(request);
      const result = await transaction(database, async (db) => {
        const schedule = await saveSchedule(db, actor, request.body, fixtureOrigins, { id: request.params.id, revision });
        await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'schedule:write', resourceType: 'schedule',
          resourceId: schedule.id, action: 'UPDATE', fields: request.body, before: revision, after: schedule.revision });
        return schedule;
      });
      return versioned(reply, result);
    });
  app.post<{ Params: Id }>(path('/schedules/:id/trigger'), options({ params: id, response: { 202: resource } }), async (request, reply) => {
    const actor = await auth.require(request, 'run:trigger', true);
    if (!actor.permissions.includes('schedule:write')) throw new HttpError(403, 'FORBIDDEN', '需要定时策略权限');
    const key = idempotencyKey(request);
    const created = await transaction(database, (db) => triggerSchedule(db, actor, request.params.id, key, fixtureOrigins, queueTimeoutMs));
    reply.code(202).header('Location', created.statusUrl);
    return { data: created };
  });
  app.get(path('/tokens'), options({ response: { 200: resource } }), async (request) => {
    await auth.require(request, 'token:manage');
    return { data: await listTokens(database) };
  });
  app.get<{ Params: Id }>(path('/tokens/:id'), options({ params: id, response: { 200: resource } }), async (request) => {
    await auth.require(request, 'token:manage');
    return { data: await readToken(database, request.params.id) };
  });
  app.delete<{ Params: Id }>(path('/tokens/:id'), options({ params: id, response: { 200: resource } }), async (request) => {
    const actor = await auth.require(request, 'token:manage', true);
    if (!actor.permissions.includes('rbac:write')) throw new HttpError(403, 'FORBIDDEN', '仅管理员可以删除执行令牌');
    const token = await transaction(database, async db => {
      const token = await deleteToken(db, request.params.id, actor.id);
      await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'token:manage', resourceType: 'execution_token',
        resourceId: token.id, action: 'DELETE', fields: { deletedAt: true, revokedAt: true }, before: 1, after: 2 });
      return token;
    });
    return { data: token };
  });
  app.post<{ Body: Static<typeof tokenInput> }>(path('/tokens'), options({ body: tokenInput, response: { 201: resource } }, true),
    async (request, reply) => {
      const actor = await auth.require(request, 'token:manage', true);
      if (!actor.permissions.includes('run:trigger')) throw new HttpError(403, 'FORBIDDEN', '需要运行权限');
      const token = await transaction(database, async (db) => {
        const token = await createToken(db, actor, request.body);
        await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'token:manage', resourceType: 'execution_token',
          resourceId: token.id, action: 'CREATE', fields: request.body, before: null, after: 1 });
        return token;
      });
      reply.code(201);
      return { data: token };
    });
  app.post<{ Params: Id }>(path('/tokens/:id/revoke'), options({ params: id, response: { 200: resource } }), async (request) => {
    const actor = await auth.require(request, 'token:manage', true);
    const token = await transaction(database, async (db) => {
      const token = await revokeToken(db, request.params.id);
      await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'token:manage', resourceType: 'execution_token',
        resourceId: token.id, action: 'UPDATE', fields: { revokedAt: true }, before: 1, after: 2 });
      return token;
    });
    return { data: token };
  });
}
