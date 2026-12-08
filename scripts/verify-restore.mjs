import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { Client } from 'pg';
import { readStorageConfig } from '../apps/api/dist/config.js';
import { createStorageClient, initializeBucket } from '../apps/api/dist/storage.js';

assert.equal(process.argv.length, 3, 'Pass the directory containing verification.json');
const directory = resolve(process.argv[2]);
const { databaseSchema, evidenceBucket } = JSON.parse(await readFile(join(directory, 'verification.json'), 'utf8'));
assert.match(databaseSchema, /^w1316_[a-z0-9]+_\d+$/);
assert.equal(evidenceBucket, databaseSchema.replaceAll('_', '-'));
const database = new URL(process.env.DATABASE_URL);
const bootstrap = new URL(process.env.W1316_RESTORE_DATABASE_URL ?? database.href);
for (const url of [database, bootstrap]) {
  assert.ok(['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname), 'Restore drill requires local development databases');
}
const restoreName = 'restore_' + databaseSchema + '_' + Date.now().toString(36);
const target = new URL(bootstrap);
target.pathname = '/' + restoreName;
const output = join(directory, restoreName);
const dump = join(output, 'database.dump');
await mkdir(output);
const origin = new Client({ connectionString: database.href });
await origin.connect();
const storage = createStorageClient(readStorageConfig());
const restoredBucket = restoreName.replaceAll('_', '-');
const counts = `SELECT (SELECT count(*) FROM ${databaseSchema}.schema_migrations)::int AS migrations,
  (SELECT count(*) FROM ${databaseSchema}.journeys)::int AS journeys,
  (SELECT count(*) FROM ${databaseSchema}.runs)::int AS runs,
  (SELECT count(*) FROM ${databaseSchema}.artifacts)::int AS artifacts`;

async function postgres(command, url, args) {
  const env = { ...process.env, PGHOST: url.hostname.replace(/^\[|\]$/g, ''), PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1), PGOPTIONS: '' };
  const child = spawn(command, args, { env, stdio: 'inherit' });
  const [code] = await once(child, 'exit');
  assert.equal(code, 0, command);
}

async function checkObject(bucket, artifact) {
  const { Body } = await storage.send(new GetObjectCommand({ Bucket: bucket, Key: artifact.object_key }));
  assert.ok(Body);
  const contents = await Body.transformToByteArray();
  assert.equal(contents.byteLength, Number(artifact.size_bytes));
  assert.equal(createHash('sha256').update(contents).digest('hex'), artifact.sha256);
  return contents;
}

try {
  const { rows: [source] } = await origin.query(counts);
  assert.ok(source.runs && source.artifacts, 'Run community acceptance before recovery');
  await postgres('pg_dump', database, ['--format=custom', '--no-owner', '--no-privileges', '--schema=' + databaseSchema, '--file=' + dump]);
  const administrator = new Client({ connectionString: bootstrap.href });
  await administrator.connect();
  try {
    await administrator.query(`CREATE DATABASE ${restoreName}`);
  } finally {
    await administrator.end();
  }
  await postgres('pg_restore', target, ['--dbname=' + restoreName, '--exit-on-error', '--single-transaction', '--no-owner', '--no-privileges', dump]);
  const restored = new Client({ connectionString: target.href });
  await restored.connect();
  try {
    const { rows: [actual] } = await restored.query(counts);
    assert.deepEqual(actual, source);
    const { rows: artifacts } = await restored.query(`SELECT DISTINCT ON (kind) kind, object_key, sha256, size_bytes
      FROM ${databaseSchema}.artifacts WHERE availability='AVAILABLE' AND expires_at>now()
        AND kind IN ('TRACE','SCREENSHOT_CURRENT','DOM') ORDER BY kind, id`);
    assert.equal(artifacts.length, 3, 'Need a live copy of the three evidence types');
    assert.equal(await initializeBucket(storage, restoredBucket), true);
    const r = await Promise.all(artifacts.map(async (artifact) => {
      const backup = await checkObject(evidenceBucket, artifact);
      const file = artifact.kind + '.backup';
      await writeFile(join(output, file), backup);
      await storage.send(new PutObjectCommand({ Bucket: restoredBucket, Key: artifact.object_key, Body: await readFile(join(output, file)) }));
      await checkObject(restoredBucket, artifact);
      const response = await fetch(new URL('/' + restoredBucket + '/' + artifact.object_key, process.env.S3_ENDPOINT));
      await response.body?.cancel();
      assert.ok([401, 403, 404].includes(response.status), 'Anonymous evidence must stay private');
      return { kind: artifact.kind, size: Number(artifact.size_bytes), sha256: artifact.sha256, anonymousStatus: response.status };
    }));
    await writeFile(join(output, 'restore.json'), JSON.stringify({ verifiedAt: new Date().toISOString(), sourceSchema: databaseSchema,
      restoredDatabase: restoreName, restoredBucket, counts: actual, artifacts: r }, null, 2) + '\n');
    console.log('Restore drill passed:', output);
  } finally {
    await restored.end();
  }
} finally {
  storage.destroy();
  await origin.end();
}
