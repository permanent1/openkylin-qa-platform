import { randomBytes } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';
import { idSchema, repositorySchema } from '@openkylin/contracts';
import type { ExecutionToken, RunBatchInput } from '@openkylin/contracts';
import { HttpError, one } from '../catalog/database.js';
import type { Database } from '../catalog/database.js';
import { sha256 } from './compiler.js';
import type { RunActor } from './runs.js';

export const tokenInput = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 100, pattern: '\\S' }),
  scopes: Type.Array(Type.Union([Type.Literal('run:trigger'), Type.Literal('ci:trigger'), Type.Literal('run:read')]),
    { minItems: 1, maxItems: 3, uniqueItems: true }),
  environmentIds: Type.Array(idSchema, { minItems: 1, maxItems: 20, uniqueItems: true }),
  repository: Type.Optional(repositorySchema),
  expiresAt: Type.String({ format: 'date-time' }),
}, { additionalProperties: false });
export type TokenInput = Static<typeof tokenInput>;
const metadata = `id,name,scopes,environment_ids AS "environmentIds",repository,
  expires_at AS "expiresAt",revoked_at AS "revokedAt",created_at AS "createdAt",actor_id AS "actorId"`;
type Token = ExecutionToken;

export async function listTokens(db: Database) {
  return (await db.query<Token>('SELECT ' + metadata + ' FROM execution_tokens WHERE deleted_at IS NULL ORDER BY created_at DESC,id')).rows;
}

export function readToken(db: Database, id: string) {
  return one<Token>(db, `SELECT ${metadata} FROM execution_tokens WHERE id=$1 AND deleted_at IS NULL`, [id]);
}

export function deleteToken(db: Database, id: string, actorId: string) {
  return one<Token>(db, `UPDATE execution_tokens SET deleted_at=now(),deleted_by=$2,
    revoked_at=COALESCE(revoked_at,now()) WHERE id=$1 AND deleted_at IS NULL RETURNING ${metadata}`, [id, actorId]);
}

export async function createToken(db: Database, actor: RunActor, input: TokenInput) {
  if (input.scopes.includes('ci:trigger') && !input.repository) throw new HttpError(422, 'REPOSITORY_REQUIRED', 'CI 令牌必须指定仓库');
  if (input.repository && input.scopes.includes('run:trigger')) throw new HttpError(422, 'SCOPE_CONFLICT', '绑定仓库的令牌仅用于 CI 触发和读取');
  const expiry = Date.parse(input.expiresAt);
  if (expiry <= Date.now() || expiry - Date.now() > 365 * 86400000) {
    throw new HttpError(422, 'INVALID_EXPIRY', '令牌有效期须在未来一年内');
  }
  const { rows: [available] } = await db.query<{ total: number }>(
    "SELECT count(*)::int AS total FROM environments WHERE id=ANY($1::uuid[]) AND enabled AND kind<>'PRODUCTION'", [input.environmentIds],
  );
  if (available.total !== input.environmentIds.length) throw new HttpError(422, 'ENVIRONMENT_DENIED', '令牌只能绑定已启用的受控环境');
  const secret = 'okexec_' + randomBytes(32).toString('base64url');
  const row = await one<Token>(db, `INSERT INTO execution_tokens (name,actor_id,secret_hash,scopes,environment_ids,repository,expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING ${metadata}`,
  [input.name.trim(), actor.id, sha256(secret), input.scopes, input.environmentIds, input.repository?.toLowerCase() ?? null, input.expiresAt]);
  return { ...row, secret };
}

export function revokeToken(db: Database, id: string) {
  return one<Token>(db, `UPDATE execution_tokens SET revoked_at=COALESCE(revoked_at,now()) WHERE id=$1 AND deleted_at IS NULL RETURNING ${metadata}`, [id]);
}

export async function requireToken(db: Database, request: FastifyRequest, scope: TokenInput['scopes'][number], input?: RunBatchInput) {
  const secret = /^Bearer (okexec_[A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization ?? '')?.[1];
  if (!secret) throw new HttpError(401, 'EXECUTION_TOKEN_REQUIRED', '请提供有效的执行令牌');
  const { rows: [token] } = await db.query<Token & { actorId: string }>(`
    SELECT t.id,t.actor_id AS "actorId",t.repository,t.scopes,t.environment_ids AS "environmentIds"
    FROM execution_tokens t JOIN users u ON u.id=t.actor_id WHERE t.secret_hash=$1 AND t.revoked_at IS NULL
      AND t.expires_at > now() AND t.deleted_at IS NULL AND u.enabled
      AND EXISTS (SELECT 1 FROM user_roles ur JOIN role_permissions rp ON rp.role_id=ur.role_id
        WHERE ur.user_id=u.id AND rp.permission=$2)
  `, [sha256(secret), scope === 'run:read' ? 'run:read' : 'run:trigger']);
  if (!token) throw new HttpError(401, 'EXECUTION_TOKEN_INVALID', '执行令牌无效、已过期或已撤销');
  if (!token.scopes.includes(scope) || (input && (!token.environmentIds.includes(input.environmentId)
    || (input.trigger === 'CI' && token.repository !== input.ci?.repository.toLowerCase())))) {
    throw new HttpError(403, 'TOKEN_SCOPE_DENIED', '执行令牌未授权此操作、仓库或环境');
  }
  return token;
}
