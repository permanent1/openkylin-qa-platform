import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';

export const permissions = [
  'catalog:read', 'run:read', 'site:write', 'environment:write', 'rbac:write',
  'journey:write', 'journey:publish', 'run:trigger', 'run:cancel', 'schedule:write',
  'evidence:read', 'baseline:write', 'gate:write', 'token:manage',
] as const;
export type Permission = typeof permissions[number];
const permission = Type.Unsafe<Permission>({ type: 'string', enum: [...permissions] });
export const idSchema = Type.String({ pattern: '^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$' });
const clean = { additionalProperties: false } as const;
const name = Type.String({ minLength: 1, maxLength: 100, pattern: '\\S' });
const slug = Type.String({ maxLength: 64, pattern: '^[a-z0-9]+(-[a-z0-9]+)*$' });
const origin = Type.String({ minLength: 1, maxLength: 253 });
const path = Type.String({ minLength: 1, maxLength: 500, pattern: '^/(?!/)[^\\s\\\\#]*$' });
const integer = (min: number, max: number) => Type.Integer({ minimum: min, maximum: max });
const revision = Type.Integer({ minimum: 1 });
const timestamp = Type.String();
const domainTemplate = Type.Union([Type.Null(), Type.String({ minLength: 1, maxLength: 253 })]);
const variable = Type.String({ minLength: 1, maxLength: 500, pattern: '^[^\\r\\n]+$' });
const variableKey = Type.String({ pattern: '^[A-Z][A-Z0-9_]{0,63}$' });
const variables = Type.Record(variableKey, variable, { ...clean, maxProperties: 50 });
const reference = Type.String({ pattern: '^(?:env://[A-Z][A-Z0-9_]{0,63}|vault://[A-Za-z0-9_/-]{1,160})$' });
const roleIds = Type.Array(idSchema, { minItems: 1, maxItems: 16, uniqueItems: true });

const executionFields = {
  stepTimeoutMs: integer(1000, 120000), runTimeoutMs: integer(1000, 3600000),
  maxRetries: integer(0, 5), maxConcurrent: integer(1, 16), rateLimitPerSec: integer(1, 60),
  visualThresholdBps: integer(0, 10000),
};
export const defaultsInput = Type.Object(executionFields, clean);
export const defaultsPatch = Type.Partial(defaultsInput, { ...clean, minProperties: 1 });
export const defaultsSchema = Type.Object({ ...executionFields, revision, updatedAt: timestamp }, clean);
export type DefaultsInput = Static<typeof defaultsInput>;
export type ExecutionDefaults = Static<typeof defaultsSchema>;

const siteFields = {
  slug, name, facilityKind: name, owner: name, origin,
  enabled: Type.Boolean(), healthPath: path, slaMs: integer(1, 600000),
  allowedReadPaths: Type.Array(path, { maxItems: 50, uniqueItems: true }),
  rateLimitPerSec: integer(1, 60), maxConcurrent: integer(1, 16),
};
export const siteInput = Type.Object(siteFields, clean);
export const sitePatch = Type.Partial(siteInput, { ...clean, minProperties: 1 });
export const siteSchema = Type.Object({
  ...siteFields, origin: Type.Union([origin, Type.Null()]), id: idSchema, revision, createdAt: timestamp, updatedAt: timestamp,
}, clean);
export type SiteInput = Static<typeof siteInput>;
export type Site = Static<typeof siteSchema>;

const environmentFields = {
  slug, name,
  kind: Type.Unsafe<'PRODUCTION' | 'STAGING' | 'CI_PREVIEW' | 'TEST'>({
    type: 'string', enum: ['PRODUCTION', 'STAGING', 'CI_PREVIEW', 'TEST'],
  }),
  enabled: Type.Boolean(), domainTemplate, variables,
  siteOrigins: Type.Record(idSchema, origin, { ...clean, maxProperties: 100 }),
  credentialRefs: Type.Record(variableKey, reference, { ...clean, maxProperties: 30 }),
  defaults: Type.Partial(defaultsInput, clean),
  timeZone: Type.String({ minLength: 1, maxLength: 100 }),
};
export const environmentInput = Type.Object(environmentFields, clean);
export const environmentPatch = Type.Partial(environmentInput, { ...clean, minProperties: 1 });
export const environmentSchema = Type.Object({
  ...environmentFields, id: idSchema, revisionId: idSchema, revision, createdAt: timestamp, updatedAt: timestamp,
}, clean);
export type EnvironmentInput = Static<typeof environmentInput>;
export type Environment = Static<typeof environmentSchema>;

const subject = Type.String({ minLength: 1, maxLength: 128, pattern: '^[A-Za-z0-9][A-Za-z0-9_.@-]*$' });
const roleFields = { name, description: Type.String({ maxLength: 500 }), permissions: Type.Array(permission, { uniqueItems: true, maxItems: permissions.length }) };
export const rolePatch = Type.Partial(Type.Object(roleFields, clean), { ...clean, minProperties: 1 });
export const roleSchema = Type.Object({ ...roleFields, id: idSchema, slug, revision, updatedAt: timestamp }, clean);
export type Role = Static<typeof roleSchema>;
export type RolePatch = Static<typeof rolePatch>;
export const memberInput = Type.Object({ subject, displayName: name, roleIds }, clean);
export const memberPatch = Type.Partial(Type.Object({
  subject, displayName: name, roleIds, enabled: Type.Boolean(),
  password: Type.String({ minLength: 6, maxLength: 128, pattern: '\\S', writeOnly: true }),
}, clean), { ...clean, minProperties: 1 });
export const memberSchema = Type.Object({
  id: idSchema, subject, displayName: name, roleIds, enabled: Type.Boolean(), canSignIn: Type.Boolean(),
  localLogin: Type.Boolean(), revision, updatedAt: timestamp,
}, clean);
export type Member = Static<typeof memberSchema>;
export type MemberInput = Static<typeof memberInput>;
export type MemberPatch = Static<typeof memberPatch>;
export const meSchema = Type.Object({
  id: idSchema, displayName: name, subject, roleIds, permissions: Type.Array(permission), csrfToken: Type.String(),
}, clean);
export type Me = Static<typeof meSchema>;
export const loginInput = Type.Object({ username: subject, password: Type.String({ minLength: 1, maxLength: 128 }) }, clean);
export type LoginInput = Static<typeof loginInput>;
export const auditSchema = Type.Object({
  id: Type.String(), actorId: idSchema, action: Type.String(), resourceType: Type.String(),
  resourceId: Type.String(), requestId: Type.String(), permission, changedFields: Type.Array(Type.String()),
  beforeRevision: Type.Union([revision, Type.Null()]), afterRevision: revision, createdAt: timestamp,
}, clean);
export type AuditEvent = Static<typeof auditSchema>;
