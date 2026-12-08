import type { FastifyInstance, FastifyReply, FastifyRequest, FastifySchema } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import {
  API_V1_PREFIX, ApiErrorSchema, auditSchema, dataResponse, defaultsPatch, defaultsSchema, environmentInput,
  environmentPatch, environmentSchema, idSchema, loginInput, meSchema, memberInput, memberPatch, memberSchema,
  rolePatch, roleSchema, siteInput, sitePatch, siteSchema,
} from '@openkylin/contracts';
import type { DefaultsInput, EnvironmentInput, LoginInput, Permission, SiteInput } from '@openkylin/contracts';
import { Type } from '@sinclair/typebox';
import type { TSchema } from '@sinclair/typebox';
import { LocalAuth } from './auth.js';
import { auditChange, checkRevision, HttpError, transaction } from './database.js';
import {
  createEnvironment, createSite, listEnvironments, listSites, readDefaults, readEnvironment,
  readSite, updateDefaults, updateEnvironment, updateSite,
} from './assets.js';
import { createMember, listAudit, listMembers, listRoles, lockRbac, readMember, readRole, updateMember, updateRole } from './rbac.js';

type Resource = { id: string; revision: number };
type PageQuery = { cursor?: string; limit?: number; q?: string };
type Page<T> = { data: T[]; page: { nextCursor: string | null } };
const collectionQuery = Type.Object({
  cursor: Type.Optional(idSchema), limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  q: Type.Optional(Type.String({ maxLength: 100 })),
}, { additionalProperties: false });
const auditQuery = Type.Object({
  cursor: Type.Optional(Type.String({ pattern: '^[1-9][0-9]{0,17}$' })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
}, { additionalProperties: false });
const params = Type.Object({ id: idSchema });
const paging = Type.Object({ nextCursor: Type.Union([Type.String(), Type.Null()]) });
const listSchema = (item: TSchema) => Type.Object({ data: Type.Array(item), page: paging });
const errorResponses = {
  400: ApiErrorSchema, 401: ApiErrorSchema, 403: ApiErrorSchema, 404: ApiErrorSchema,
  409: ApiErrorSchema, 412: ApiErrorSchema, 415: ApiErrorSchema, 422: ApiErrorSchema, 428: ApiErrorSchema, 503: ApiErrorSchema,
};

export function requireJson(request: FastifyRequest) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'JSON_REQUIRED', '请求内容须为 JSON');
  }
}

export function expectedRevision(request: FastifyRequest) {
  const matched = /^"r([1-9]\d{0,9})"$/.exec(request.headers['if-match'] ?? '');
  if (!matched) throw new HttpError(428, 'IF_MATCH_REQUIRED', '请提供读取配置时收到的 If-Match 版本');
  return Number(matched[1]);
}

export function versioned<T extends { revision: number }>(reply: FastifyReply, value: T) {
  reply.header('ETag', `"r${value.revision}"`);
  return { data: value };
}

export type CatalogOptions = { database: Pool; localAuth: boolean; appOrigin?: string };

export function registerCatalog(app: FastifyInstance, { database, localAuth, appOrigin }: CatalogOptions) {
  const auth = new LocalAuth(database, localAuth, appOrigin);
  const route = (name: string) => API_V1_PREFIX + name;
  const schema = (settings: FastifySchema): FastifySchema => ({
    ...settings, tags: ['Assets and access'], response: Object.assign({}, errorResponses, settings.response),
  });
  const noStore = { onRequest: async (_request: FastifyRequest, reply: FastifyReply) => { reply.header('Cache-Control', 'no-store'); } };

  app.post<{ Body: LoginInput }>(route('/auth/login'), {
    ...noStore, preValidation: async (request) => requireJson(request), schema: schema({ body: loginInput }),
  }, async (request, reply) => {
    await auth.login(request, reply, request.body.username, request.body.password);
    return reply.code(204).send();
  });
  app.post(route('/auth/logout'), { ...noStore, schema: schema({}) }, async (request, reply) => {
    await auth.logout(request, reply);
    return reply.code(204).send();
  });
  app.get(route('/me'), { ...noStore, schema: schema({ response: { 200: dataResponse(meSchema) } }) },
    async (request) => ({ data: await auth.require(request) }));

  function collection<T extends Resource, Patch extends object, Input extends object>({
    url, type, item, readPermission, writePermission, list, read, write, writeSchema, create,
    rbac = false,
  }: {
    url: string; type: string; item: TSchema; readPermission: Permission; writePermission: Permission;
    list: (db: Pool, query: PageQuery) => Promise<Page<T>>;
    read: (db: Pool | PoolClient, id: string, lock?: boolean) => Promise<T>;
    write: (db: PoolClient, current: T, patch: Patch) => Promise<T>;
    writeSchema: TSchema;
    create?: { input: TSchema; insert: (db: PoolClient, value: Input) => Promise<T> };
    rbac?: boolean;
  }) {
    app.get<{ Querystring: PageQuery }>(route(url), {
      ...noStore, schema: schema({ querystring: collectionQuery, response: { 200: listSchema(item) } }),
    }, async (request) => {
      await auth.require(request, readPermission);
      return list(database, request.query);
    });
    app.get<{ Params: { id: string } }>(route(url + '/:id'), {
      ...noStore, schema: schema({ params, response: { 200: dataResponse(item) } }),
    }, async (request, reply) => {
      await auth.require(request, readPermission);
      return versioned(reply, await read(database, request.params.id));
    });
    if (create) app.post<{ Body: Input }>(route(url), {
      ...noStore, preValidation: async (request) => requireJson(request), schema: schema({ body: create.input, response: { 201: dataResponse(item) } }),
    }, async (request, reply) => {
      const input = request.body as Input;
      const actor = await auth.require(request, writePermission, true);
      const saved = await transaction(database, async (db) => {
        if (rbac) {
          await lockRbac(db);
          await auth.require(request, writePermission, true, db);
        }
        const result = await create.insert(db, input);
        await auditChange(db, { actorId: actor.id, requestId: request.id, permission: writePermission, resourceType: type,
          resourceId: result.id, action: 'CREATE', fields: input, before: null, after: result.revision });
        return result;
      });
      reply.code(201).header('Location', route(url) + '/' + saved.id);
      return versioned(reply, saved);
    });
    app.patch<{ Params: { id: string }; Body: Patch }>(route(url + '/:id'), {
      ...noStore, preValidation: async (request) => requireJson(request), schema: schema({ params, body: writeSchema, response: { 200: dataResponse(item) } }),
    }, async (request, reply) => {
      const patch = request.body as Patch;
      const actor = await auth.require(request, writePermission, true);
      const expected = expectedRevision(request);
      const saved = await transaction(database, async (db) => {
        if (rbac) {
          await lockRbac(db);
          await auth.require(request, writePermission, true, db);
        }
        const current = await read(db, request.params.id, true);
        checkRevision(expected, current.revision);
        const result = await write(db, current, patch);
        await auditChange(db, { actorId: actor.id, requestId: request.id, permission: writePermission, resourceType: type,
          resourceId: result.id, action: 'UPDATE', fields: patch, before: current.revision, after: result.revision });
        return result;
      });
      return versioned(reply, saved);
    });
  }

  collection({
    url: '/sites', type: 'site', item: siteSchema, readPermission: 'catalog:read', writePermission: 'site:write',
    list: listSites, read: readSite, write: (db, current, patch: Partial<SiteInput>) =>
      updateSite(db, { ...current, ...patch }),
    writeSchema: sitePatch, create: { input: siteInput, insert: createSite },
  });
  collection({
    url: '/environments', type: 'environment', item: environmentSchema, readPermission: 'catalog:read', writePermission: 'environment:write',
    list: listEnvironments, read: readEnvironment, write: (db, current, patch: Partial<EnvironmentInput>) =>
      updateEnvironment(db, { ...current, ...patch }),
    writeSchema: environmentPatch, create: { input: environmentInput, insert: createEnvironment },
  });
  collection({
    url: '/members', type: 'member', item: memberSchema, readPermission: 'rbac:write', writePermission: 'rbac:write',
    list: listMembers, read: readMember, write: updateMember, writeSchema: memberPatch,
    create: { input: memberInput, insert: createMember }, rbac: true,
  });
  collection({
    url: '/roles', type: 'role', item: roleSchema, readPermission: 'rbac:write', writePermission: 'rbac:write',
    list: listRoles, read: readRole, write: updateRole, writeSchema: rolePatch, rbac: true,
  });
  const defaultsRoute = route('/settings/execution-defaults');
  app.get(defaultsRoute, { ...noStore, schema: schema({ response: { 200: dataResponse(defaultsSchema) } }) },
    async (request, reply) => {
      await auth.require(request, 'catalog:read');
      return versioned(reply, await readDefaults(database));
    });
  app.patch<{ Body: Partial<DefaultsInput> }>(defaultsRoute, {
    ...noStore, preValidation: async (request) => requireJson(request), schema: schema({ body: defaultsPatch, response: { 200: dataResponse(defaultsSchema) } }),
  }, async (request, reply) => {
    const actor = await auth.require(request, 'environment:write', true);
    const expected = expectedRevision(request);
    const saved = await transaction(database, async (db) => {
      const current = await readDefaults(db, true);
      checkRevision(expected, current.revision);
      const result = await updateDefaults(db, { ...current, ...request.body });
      await auditChange(db, { actorId: actor.id, requestId: request.id, permission: 'environment:write', resourceType: 'execution_defaults',
        resourceId: 'global', action: 'UPDATE', fields: request.body, before: current.revision, after: result.revision });
      return result;
    });
    return versioned(reply, saved);
  });
  app.get<{ Querystring: PageQuery }>(route('/audit-events'), {
    ...noStore, schema: schema({ querystring: auditQuery, response: { 200: listSchema(auditSchema) } }),
  }, async (request) => {
    await auth.require(request, 'rbac:write');
    return listAudit(database, request.query);
  });
}
