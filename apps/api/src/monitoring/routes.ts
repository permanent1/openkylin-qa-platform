import { Type } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { API_V1_PREFIX, ApiErrorSchema, dataResponse, idSchema, monitorInput, monitorPatch, type MonitorInput } from '@openkylin/contracts';
import type { CatalogOptions } from '../catalog/routes.js';
import { expectedRevision, requireJson, versioned } from '../catalog/routes.js';
import { LocalAuth } from '../catalog/auth.js';
import { auditChange, HttpError, one, transaction } from '../catalog/database.js';
import { deleteMonitor, listMonitors, readMonitor, runMonitor, saveMonitor } from './service.js';
const params = Type.Object({ id: idSchema });
const resource = dataResponse(Type.Unknown());
export function registerMonitorRoutes(app: FastifyInstance, { database, localAuth, appOrigin }: CatalogOptions, origins: readonly string[], queueTimeoutMs = 60000) {
  const auth = new LocalAuth(database, localAuth, appOrigin);
  const base = API_V1_PREFIX;
  const opts = (extra = {}) => ({ schema: { tags: ['Monitoring'], response: { 200: resource, 201: resource, 202: resource, 400: ApiErrorSchema,
    401: ApiErrorSchema, 403: ApiErrorSchema, 404: ApiErrorSchema, 409: ApiErrorSchema, 412: ApiErrorSchema, 422: ApiErrorSchema, 428: ApiErrorSchema }, ...extra } });
  app.get(base + '/monitor-policies', opts(), async request => { await auth.require(request, 'run:read'); return { data: await listMonitors(database) }; });
  app.get<{ Params: { id: string } }>(base + '/monitor-policies/:id', opts({ params }), async (request, reply) => {
    await auth.require(request, 'run:read'); return versioned(reply, await readMonitor(database, request.params.id));
  });
  app.delete<{ Params: { id: string } }>(base + '/monitor-policies/:id', opts({ params }), async request => {
    const actor = await auth.require(request, 'rbac:write', true);
    if (!actor.permissions.includes('schedule:write') || !actor.permissions.includes('run:read')) {
      throw new HttpError(403, 'FORBIDDEN', '删除巡检策略需要管理员及调度管理权限');
    }
    const revision = expectedRevision(request);
    return { data: await transaction(database, async db => {
      const result = await deleteMonitor(db, request.params.id, revision);
      await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'rbac:write', resourceType: 'monitor_policy',
        resourceId: result.id, action: 'DELETE', fields: { deletedAt: result.deletedAt }, before: revision, after: result.revision });
      return result;
    }) };
  });
  for (const editing of [false, true]) {
    app.route<{ Params: { id: string }; Body: Partial<MonitorInput> }>({ method: editing ? 'PATCH' : 'POST',
      url: base + '/monitor-policies' + (editing ? '/:id' : ''), ...opts({ ...(editing ? { params } : {}), body: editing ? monitorPatch : monitorInput }),
      preValidation: async request => requireJson(request),
      handler: async (request, reply) => {
        const actor = await auth.require(request, 'schedule:write', true);
        if (!actor.permissions.includes('run:trigger')) throw new HttpError(403, 'FORBIDDEN', '需要运行权限');
        const revision = editing ? expectedRevision(request) : null;
        const result = await transaction(database, async db => {
          const result = await saveMonitor(db, actor, request.body, origins, editing ? { id: request.params.id, revision: revision! } : undefined);
          await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'schedule:write', resourceType: 'monitor_policy', resourceId: result.id,
            action: editing ? 'UPDATE' : 'CREATE', fields: request.body, before: revision, after: result.revision });
          return result;
        });
        reply.code(editing ? 200 : 201); return versioned(reply, result);
      } });
  }
  app.post<{ Params: { id: string } }>(base + '/monitor-policies/:id/run', opts({ params }), async (request, reply) => {
    const actor = await auth.require(request, 'schedule:write', true);
    if (!actor.permissions.includes('run:trigger')) throw new HttpError(403, 'FORBIDDEN', '需要运行权限');
    const key = request.headers['idempotency-key'];
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(key)) throw new HttpError(400, 'IDEMPOTENCY_KEY_REQUIRED', '需要幂等请求键');
    const batch = await transaction(database, async db => {
      const batch = await runMonitor(db, actor, request.params.id, key, origins, queueTimeoutMs);
      await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'schedule:write', resourceType: 'monitor_policy',
        resourceId: request.params.id, action: 'UPDATE', fields: { immediateRun: batch.batchId }, before: null, after: (await readMonitor(db, request.params.id)).revision });
      return batch;
    });
    reply.code(202); return { data: batch };
  });
  const observations = async (where: string, value: string) => (await database.query(`SELECT o.id,o.policy_id AS "policyId",o.batch_id AS "batchId",o.incident_id AS "incidentId",
    o.outcome,o.reason,o.attribution,o.observed_at AS "observedAt",o.config,
    ARRAY(SELECT r.id FROM runs r WHERE r.batch_id=o.batch_id AND r.deleted_at IS NULL) AS "runIds" FROM monitor_observations o WHERE ${where}=$1 ORDER BY o.observed_at DESC NULLS FIRST,o.id DESC LIMIT 100`, [value])).rows;
  app.get<{ Params: { id: string } }>(base + '/monitor-policies/:id/observations', opts({ params }), async request => {
    await auth.require(request, 'run:read'); await readMonitor(database, request.params.id, false, true); return { data: await observations('o.policy_id', request.params.id) };
  });
  const incidents = `SELECT i.id,i.policy_id AS "policyId",p.name || CASE WHEN p.deleted_at IS NOT NULL THEN '（策略已删除）' ELSE '' END AS "policyName",i.status,i.first_seen_at AS "firstSeenAt",i.confirmed_at AS "confirmedAt",
    i.resolved_at AS "resolvedAt",i.attribution,i.last_reason AS "lastReason" FROM monitor_incidents i JOIN monitor_policies p ON p.id=i.policy_id`;
  app.get(base + '/monitor-incidents', opts(), async request => { await auth.require(request, 'run:read');
    return { data: (await database.query(incidents + ' WHERE i.deleted_at IS NULL ORDER BY i.first_seen_at DESC,i.id DESC LIMIT 100')).rows }; });
  app.get<{ Params: { id: string } }>(base + '/monitor-incidents/:id', opts({ params }), async request => {
    await auth.require(request, 'run:read'); const incident = await one(database, incidents + ' WHERE i.id=$1 AND i.deleted_at IS NULL', [request.params.id]);
    return { data: { ...incident, observations: await observations('o.incident_id', request.params.id) } };
  });
  app.delete<{ Params: { id: string } }>(base + '/monitor-incidents/:id', opts({ params }), async request => {
    const actor = await auth.require(request, 'rbac:write', true);
    if (!actor.permissions.includes('schedule:write') || !actor.permissions.includes('run:read')) throw new HttpError(403, 'FORBIDDEN', '删除事件需要管理员及巡检管理权限');
    return { data: await transaction(database, async db => {
      const incident = await one<{ policyId: string }>(db, 'SELECT policy_id AS "policyId" FROM monitor_incidents WHERE id=$1 AND deleted_at IS NULL', [request.params.id]);
      // Match observer lock order. Archiving does not pretend that a fault recovered.
      await one(db, 'SELECT id FROM monitor_policies WHERE id=$1 FOR UPDATE', [incident.policyId]);
      const result = await one(db, 'UPDATE monitor_incidents SET deleted_at=now() WHERE id=$1 AND deleted_at IS NULL RETURNING id,deleted_at AS "deletedAt"', [request.params.id]);
      await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'rbac:write', resourceType: 'monitor_incident',
        resourceId: request.params.id, action: 'DELETE', fields: result, before: null, after: 1 });
      return result;
    }) };
  });
}
