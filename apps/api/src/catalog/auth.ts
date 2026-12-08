import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import type { Me, Permission } from '@openkylin/contracts';
import { HttpError, transaction } from './database.js';
import type { Database } from './database.js';

export const localIssuer = 'openkylin-development';
const sessionName = 'openkylin_dev_session';
const sessionMaxAge = 8 * 60 * 60;
const deriveKey = promisify(scrypt);
const dummySalt = 'openkylin-development-invalid-user';

export async function hashPassword(password: string) {
  const salt = randomBytes(24).toString('base64url');
  return salt + ':' + (await deriveKey(password, salt, 64) as Buffer).toString('hex');
}

async function validPassword(password: string, hash?: string | null) {
  const [salt, hex] = hash?.split(':') ?? [];
  const expected = hex ? Buffer.from(hex, 'hex') : Buffer.alloc(64);
  const candidate = await deriveKey(password, salt ?? dummySalt, 64) as Buffer;
  return candidate.length === expected.length && timingSafeEqual(candidate, expected) && Boolean(hash);
}

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function readCookie(request: FastifyRequest) {
  const token = request.headers.cookie?.split(';').map((field) => field.trim())
    .find((field) => field.startsWith(sessionName + '='))?.slice(sessionName.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
}

function writeCookie(reply: FastifyReply, token: string, maxAge: number) {
  reply.header('Set-Cookie', `${sessionName}=${token}; Path=/api/v1; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`);
}

export class LocalAuth {
  constructor(private readonly database: Pool, private readonly enabled: boolean, private readonly appOrigin?: string) {}

  guardOrigin(request: FastifyRequest) {
    const origin = request.headers.origin;
    if (!origin) return;
    const url = URL.parse(origin);
    if (!url || (this.appOrigin ? url.origin !== this.appOrigin : url.origin !== `${request.protocol}://${request.host}`)) {
      throw new HttpError(403, 'ORIGIN_DENIED', '该来源无权提交请求');
    }
  }

  async login(request: FastifyRequest, reply: FastifyReply, username: string, password: string) {
    if (!this.enabled) throw new HttpError(503, 'AUTH_UNAVAILABLE', '本地登录尚未启用');
    this.guardOrigin(request);
    const subject = username.toLowerCase();
    const { rows: [user] } = await this.database.query<{ id: string; password_hash: string | null; enabled: boolean }>(
      'SELECT id, password_hash, enabled FROM users WHERE issuer = $1 AND subject = $2',
      [localIssuer, subject],
    );
    if (!(await validPassword(password, user?.password_hash)) || !user?.enabled) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', '用户名或密码错误，或账号已停用');
    }
    const token = randomBytes(32).toString('base64url');
    const csrfToken = randomBytes(32).toString('base64url');
    const previous = readCookie(request);
    await transaction(this.database, async (client) => {
      // Serialize session creation with credential changes and account suspension.
      const { rowCount } = await client.query(`
        SELECT id FROM users WHERE id=$1 AND issuer=$2 AND subject=$3 AND enabled AND password_hash=$4 FOR SHARE
      `, [user.id, localIssuer, subject, user.password_hash]);
      if (!rowCount) throw new HttpError(401, 'INVALID_CREDENTIALS', '用户名或密码错误，或账号已停用');
      await client.query('DELETE FROM developer_sessions WHERE expires_at <= now() OR token_hash = $1', [previous ? tokenHash(previous) : null]);
      await client.query(`
        INSERT INTO developer_sessions (token_hash, user_id, csrf_token, expires_at)
        VALUES ($1, $2, $3, now() + ($4::int * interval '1 second'))
      `, [tokenHash(token), user.id, csrfToken, sessionMaxAge]);
    });
    writeCookie(reply, token, sessionMaxAge);
  }

  async require(request: FastifyRequest, required?: Permission, write = false, db: Database = this.database) {
    const token = this.enabled && readCookie(request);
    if (!token) throw new HttpError(401, 'AUTH_REQUIRED', '请先登录');
    const { rows: [identity] } = await db.query<Me>(`
      SELECT u.id, u.subject, u.display_name AS "displayName", s.csrf_token AS "csrfToken",
        COALESCE(array_agg(DISTINCT ur.role_id) FILTER (WHERE ur.role_id IS NOT NULL), '{}') AS "roleIds",
        COALESCE(array_agg(DISTINCT rp.permission) FILTER (WHERE rp.permission IS NOT NULL), '{}') AS permissions
      FROM developer_sessions s JOIN users u ON u.id = s.user_id
        LEFT JOIN user_roles ur ON ur.user_id = u.id LEFT JOIN role_permissions rp ON rp.role_id = ur.role_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND u.enabled AND u.issuer = $2
      GROUP BY u.id, s.csrf_token
    `, [tokenHash(token), localIssuer]);
    if (!identity) throw new HttpError(401, 'AUTH_REQUIRED', '登录已过期，请重新登录');
    if (required && !identity.permissions.includes(required)) throw new HttpError(403, 'FORBIDDEN', '当前角色无权执行此操作');
    if (write) {
      this.guardOrigin(request);
      if (request.headers['x-csrf-token'] !== identity.csrfToken) throw new HttpError(403, 'CSRF_INVALID', '会话校验失败，请重试');
    }
    return identity;
  }

  async logout(request: FastifyRequest, reply: FastifyReply) {
    await this.require(request, undefined, true);
    const token = readCookie(request)!;
    await this.database.query('DELETE FROM developer_sessions WHERE token_hash = $1', [tokenHash(token)]);
    writeCookie(reply, '', 0);
  }
}
