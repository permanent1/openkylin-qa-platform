import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type { Permission } from '@openkylin/contracts';

export type Database = Pool | PoolClient;

export class HttpError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message);
  }
}

export async function transaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function one<T extends QueryResultRow>(db: Database, sql: string, args: unknown[] = []) {
  const { rows } = await db.query<T>(sql, args);
  const row = rows[0];
  if (!row) throw new HttpError(404, 'NOT_FOUND', '请求的资源不存在');
  return row;
}

export function checkRevision(expected: number, actual: number) {
  if (expected !== actual) throw new HttpError(412, 'STALE_REVISION', '配置已被更新，请重读最新版本后再保存');
}

export type AuditChange = {
  actorId: string; requestId: string; permission: Permission; resourceType: string;
  resourceId: string; action: 'CREATE' | 'UPDATE' | 'DELETE'; fields: object; before: number | null; after: number;
};

export async function auditChange(db: Database, change: AuditChange) {
  await db.query(`
    INSERT INTO audit_events (actor_id, request_id, permission, resource_type, resource_id, action, changed_fields, before_revision, after_revision)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
  `, [change.actorId, change.requestId, change.permission, change.resourceType, change.resourceId,
    change.action, Object.keys(change.fields), change.before, change.after]);
}
