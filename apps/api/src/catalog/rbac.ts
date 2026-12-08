import type { AuditEvent, Member, MemberInput, MemberPatch, Role, RolePatch } from '@openkylin/contracts';
import type { Database } from './database.js';
import { HttpError, one } from './database.js';
import { listPage } from './assets.js';
import { hashPassword, localIssuer } from './auth.js';

const roleSelect = `SELECT r.id, r.slug, r.name, r.description, r.revision, r.updated_at AS "updatedAt",
  ARRAY(SELECT permission FROM role_permissions WHERE role_id = r.id ORDER BY permission) AS permissions FROM roles r`;
const memberSelect = `SELECT u.id, u.subject, u.display_name AS "displayName", u.enabled, u.revision, u.updated_at AS "updatedAt",
  (u.issuer=$1) AS "localLogin",
  (u.password_hash IS NOT NULL) AS "canSignIn",
  ARRAY(SELECT role_id FROM user_roles WHERE user_id=u.id ORDER BY role_id) AS "roleIds" FROM users u`;

type PageQuery = { cursor?: string; limit?: number; q?: string };

export async function listRoles(db: Database, { cursor, limit = 25, q = '' }: PageQuery) {
  const { rows } = await db.query<Role>(`${roleSelect}
    WHERE ($1::uuid IS NULL OR r.id > $1) AND strpos(lower(r.name || ' ' || r.slug), lower($2)) > 0
    ORDER BY r.id LIMIT $3`, [cursor ?? null, q, limit + 1]);
  return listPage(rows, limit);
}

export async function listMembers(db: Database, { cursor, limit = 25, q = '' }: PageQuery) {
  const { rows } = await db.query<Member>(`${memberSelect}
    WHERE ($2::uuid IS NULL OR u.id > $2) AND strpos(lower(u.display_name || ' ' || u.subject), lower($3)) > 0
    ORDER BY u.id LIMIT $4`, [localIssuer, cursor ?? null, q, limit + 1]);
  return listPage(rows, limit);
}

export function readRole(db: Database, id: string, lock = false) {
  return one<Role>(db, `${roleSelect} WHERE r.id = $1 ${lock ? 'FOR UPDATE OF r' : ''}`, [id]);
}

export function readMember(db: Database, id: string, lock = false) {
  return one<Member>(db, `${memberSelect} WHERE u.id = $2 ${lock ? 'FOR UPDATE OF u' : ''}`, [localIssuer, id]);
}

export async function lockRbac(db: Database) {
  await db.query("SELECT pg_advisory_xact_lock(hashtext('openkylin:rbac'), 0)");
}

async function ensureAdministrator(db: Database) {
  const { rows: [result] } = await db.query<{ eligible: boolean }>(`
    SELECT EXISTS (SELECT 1 FROM users u JOIN user_roles ur ON ur.user_id=u.id
      JOIN role_permissions rp ON rp.role_id=ur.role_id
      WHERE u.enabled AND u.issuer=$1 AND u.password_hash IS NOT NULL AND rp.permission='rbac:write') AS eligible
  `, [localIssuer]);
  if (!result.eligible) throw new HttpError(409, 'LAST_ADMIN', '至少需要保留一个可登录的管理员');
}

async function assignRoles(db: Database, userId: string, ids: string[]) {
  const canonicalIds = new Set(ids.map((id) => id.toLowerCase()));
  const { rowCount } = await db.query('SELECT id FROM roles WHERE id=ANY($1::uuid[])', [ids]);
  if (rowCount !== ids.length || canonicalIds.size !== ids.length) throw new HttpError(422, 'INVALID_ROLES', '请选择有效且唯一的角色');
  await db.query('DELETE FROM user_roles WHERE user_id=$1', [userId]);
  await db.query('INSERT INTO user_roles (user_id, role_id) SELECT $1, unnest($2::uuid[])', [userId, ids]);
}

export async function createMember(db: Database, input: MemberInput) {
  const { id } = await one<{ id: string }>(db, 'INSERT INTO users (issuer,subject,display_name) VALUES ($1,$2,$3) RETURNING id',
    [localIssuer, input.subject.toLowerCase(), input.displayName.trim()]);
  await assignRoles(db, id, input.roleIds);
  return readMember(db, id);
}

export async function updateMember(db: Database, current: Member, patch: MemberPatch) {
  if (!current.localLogin && (patch.subject !== undefined || patch.password !== undefined)) {
    throw new HttpError(422, 'EXTERNAL_LOGIN', '该成员的登录信息由身份提供方管理');
  }
  const subject = patch.subject?.toLowerCase() ?? current.subject;
  const enabled = patch.enabled ?? current.enabled;
  const passwordHash = patch.password === undefined ? null : await hashPassword(patch.password);
  await db.query(`UPDATE users SET subject=$2,display_name=$3,enabled=$4,password_hash=COALESCE($5,password_hash),
    revision=revision+1,updated_at=now() WHERE id=$1`,
    [current.id, subject, (patch.displayName ?? current.displayName).trim(), enabled, passwordHash]);
  if (patch.roleIds) await assignRoles(db, current.id, patch.roleIds);
  if (!enabled || subject !== current.subject || passwordHash !== null) {
    await db.query('DELETE FROM developer_sessions WHERE user_id=$1', [current.id]);
  }
  await ensureAdministrator(db);
  return readMember(db, current.id);
}

export async function updateRole(db: Database, current: Role, patch: RolePatch) {
  const value = { ...current, ...patch };
  await db.query('UPDATE roles SET name=$2,description=$3,revision=revision+1,updated_at=now() WHERE id=$1',
    [current.id, value.name.trim(), value.description.trim()]);
  if (patch.permissions) {
    await db.query('DELETE FROM role_permissions WHERE role_id=$1', [current.id]);
    await db.query('INSERT INTO role_permissions (role_id,permission) SELECT $1, unnest($2::text[])', [current.id, patch.permissions]);
  }
  await ensureAdministrator(db);
  return readRole(db, current.id);
}

export async function listAudit(db: Database, { cursor, limit = 25 }: PageQuery) {
  const { rows } = await db.query<AuditEvent>(`
    SELECT id::text, actor_id AS "actorId", permission, request_id AS "requestId", action,
      resource_type AS "resourceType", resource_id AS "resourceId", changed_fields AS "changedFields",
      before_revision AS "beforeRevision", after_revision AS "afterRevision", created_at AS "createdAt"
    FROM audit_events WHERE ($1::bigint IS NULL OR id < $1) ORDER BY audit_events.id DESC LIMIT $2
  `, [cursor ?? null, limit + 1]);
  return listPage(rows, limit);
}
