import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { readDatabaseUrl } from './config.js';
import { initialMigration } from './migration-status.js';

const migrationsDirectory = new URL('../migrations/', import.meta.url);

async function migrate() {
  const filenames = (await readdir(migrationsDirectory)).filter((name) => /^\d{3}_[a-z\d_]+\.sql$/.test(name)).sort();
  if (!filenames.includes(`${initialMigration}.sql`)) throw new Error('找不到初始数据库迁移');

  const migrations = await Promise.all(filenames.map(async (name) => {
    const sql = (await readFile(new URL(name, migrationsDirectory), 'utf8')).replace(/\r\n/g, '\n');
    return { id: name.slice(0, -4), sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));

  const client = new Client({ connectionString: readDatabaseUrl(), connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    // Closing the dedicated session releases this lock on both success and error.
    await client.query("SELECT pg_advisory_lock(hashtext('openkylin-platform:schema-migrations'), 0)");
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id text PRIMARY KEY,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const { rows } = await client.query<{ id: string; checksum: string }>('SELECT id, checksum FROM schema_migrations ORDER BY id');
    for (const [index, previous] of rows.entries()) {
      const migration = migrations[index];
      if (migration?.id !== previous.id || migration.checksum !== previous.checksum) {
        throw new Error(`已应用的迁移 ${previous.id} 与当前文件不一致，停止迁移`);
      }
    }

    const pending = migrations.slice(rows.length);
    for (const migration of pending) {
      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        await client.query('INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)', [migration.id, migration.checksum]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
      console.log(`Applied ${migration.id}`);
    }
    if (!pending.length) console.log('No pending migrations.');
  } finally {
    await client.end();
  }
}

migrate().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
