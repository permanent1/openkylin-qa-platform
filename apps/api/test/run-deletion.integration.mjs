import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { Client, Pool } from 'pg';
import { buildApp } from '../dist/app.js';
import { hashPassword } from '../dist/catalog/auth.js';

// Always create a private schema; this test never changes a deployment's records.
test('administrator deletes terminal tasks without losing baseline or monitoring history', { timeout: 30000 }, async (context) => {
  const database = new URL(process.env.RUN_DELETION_TEST_DATABASE_URL ?? process.env.DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname));
  const schema = 'run_deletion_' + randomUUID().replaceAll('-', '');
  const control = new Client({ connectionString: database.href });
  await control.connect();
  await control.query(`CREATE SCHEMA ${schema}`);
  database.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: database.href });
  context.after(async () => {
    await pool.end();
    assert.match(schema, /^run_deletion_[a-f0-9]{32}$/);
    await control.query(`DROP SCHEMA ${schema} CASCADE`);
    await control.end();
  });
  const migrations = new URL('../migrations/', import.meta.url);
  for (const file of (await readdir(migrations)).filter((name) => /^\d{3}_.*\.sql$/.test(name)).sort()) {
    await pool.query(await readFile(new URL(file, migrations), 'utf8'));
  }
  const password = 'run-deletion-test';
  for (const [subject, role] of [['admin', 'administrator'], ['qa', 'qa'], ['viewer', 'viewer']]) {
    const { rows: [user] } = await pool.query(`INSERT INTO users(issuer,subject,display_name,password_hash)
      VALUES ('openkylin-development',$1,$1,$2) RETURNING id`, [subject, await hashPassword(password)]);
    await pool.query('INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE slug=$2', [user.id, role]);
  }
  const noop = async () => {};
  const app = await buildApp({ probes: { postgres: noop, redis: noop, minio: noop },
    catalog: { database: pool, localAuth: true }, fixtureOrigins: ['http://127.0.0.1:4175'],
    evidenceStorage: { bucket: 'test', client: { send: async () => ({ ContentLength: 3,
      Body: { transformToByteArray: async () => new Uint8Array([1, 2, 3]) } }) } },
  });
  context.after(() => app.close());
  async function call(path, session, method = 'GET', payload) {
    return app.inject({ url: '/api/v1' + path, method, headers: session ? {
      cookie: session.cookie, ...(session.csrf ? { 'x-csrf-token': session.csrf } : {}),
    } : {}, ...(payload ? { payload } : {}) });
  }
  async function login(username) {
    const response = await call('/auth/login', null, 'POST', { username, password });
    assert.equal(response.statusCode, 204, response.body);
    const cookie = response.headers['set-cookie'].split(';')[0];
    const identity = (await call('/me', { cookie })).json().data;
    return { cookie, csrf: identity.csrfToken, id: identity.id };
  }
  const admin = await login('admin');
  const qa = await login('qa');
  const viewer = await login('viewer');
  const { rows: [environment] } = await pool.query(`INSERT INTO environments(slug,name,kind) VALUES('test','test','TEST') RETURNING id`);
  const { rows: [revision] } = await pool.query('INSERT INTO environment_revisions(environment_id,revision) VALUES($1,1) RETURNING id', [environment.id]);
  const { rows: [journey] } = await pool.query(`INSERT INTO journeys(slug,name,persona) VALUES('delete-test','delete-test','test') RETURNING id`);
  async function fixture(status = 'PASSED', batchId) {
    if (!batchId) batchId = (await pool.query(`INSERT INTO run_batches(trigger_type,mode,actor_id,status) VALUES('MANUAL','TRIAL',$1,$2) RETURNING id`, [admin.id, status])).rows[0].id;
    const { rows: [run] } = await pool.query(`INSERT INTO runs(batch_id,journey_id,journey_name,draft_source,source_format,source_sha256,
      environment_id,environment_revision_id,environment_name,plan,plan_hash,status,finished_at)
      VALUES($1,$2,'delete-test','{}','json','hash',$3,$4,'test','{}','hash',$5,CASE WHEN $5 IN ('PENDING','QUEUED','RUNNING') THEN NULL ELSE now() END) RETURNING id`,
    [batchId, journey.id, environment.id, revision.id, status]);
    const { rows: [variant] } = await pool.query(`INSERT INTO run_variants(run_id,browser,viewport,runner_arch,status)
      VALUES($1,'chromium','{"id":"desktop","width":1440,"height":900}','x86_64',$2) RETURNING id`, [run.id, status]);
    const { rows: [step] } = await pool.query(`INSERT INTO step_runs(variant_id,step_key,position,step,status) VALUES($1,'home',1,'{"id":"home","name":"home","action":"goto"}',$2) RETURNING id`, [variant.id, status]);
    return { ...run, batchId, variantId: variant.id, stepId: step.id };
  }
  const run = await fixture();
  const sibling = await fixture('FAILED', run.batchId);
  const active = await fixture('RUNNING');
  assert.equal((await call('/runs/' + run.id, null, 'DELETE')).statusCode, 401);
  assert.equal((await call('/runs/' + run.id, viewer, 'DELETE')).statusCode, 403);
  assert.equal((await call('/runs/' + run.id, qa, 'DELETE')).statusCode, 403);
  assert.equal((await call('/runs/' + run.id, { cookie: admin.cookie }, 'DELETE')).statusCode, 403);
  const conflict = await call('/runs/' + active.id, admin, 'DELETE');
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(conflict.json().error.code, 'RUN_ACTIVE');
  // Baseline evidence is deliberately kept: future visual comparisons still rely on it.
  await pool.query(`INSERT INTO step_attempts(step_run_id,attempt_no,status,started_at,finished_at,duration_ms,timeout_ms,retryable)
    VALUES($1,1,'PASSED',now(),now(),1,1000,false)`, [run.stepId]);
  await pool.query(`INSERT INTO attempt_evidence(step_run_id,attempt_no,rules,visual,network,console,baseline_scope,page_url)
    VALUES($1,1,'[]','{}','[]','[]','test-scope','http://127.0.0.1:4175/')`, [run.stepId]);
  const artifactId = randomUUID();
  await pool.query(`INSERT INTO artifacts(id,variant_id,step_run_id,attempt_no,kind,availability,object_key,size_bytes)
    VALUES($1,$2,$3,1,'SCREENSHOT_CURRENT','AVAILABLE','test.png',3)`, [artifactId, run.variantId, run.stepId]);
  await pool.query(`INSERT INTO visual_baselines(scope,artifact_id,created_by,status) VALUES('test-scope',$1,$2,'APPROVED')`, [artifactId, admin.id]);
  const removed = await call('/runs/' + run.id, admin, 'DELETE');
  assert.equal(removed.statusCode, 200, removed.body);
  assert.equal(removed.json().data.id, run.id);
  assert.ok(removed.json().data.deletedAt);
  for (const path of ['/runs/' + run.id, `/runs/${run.id}/variants/${run.variantId}/steps`,
    `/runs/${run.id}/variants/${run.variantId}/steps/${run.stepId}/network`, '/runs/' + run.id + '/report?format=json']) {
    assert.equal((await call(path, admin)).statusCode, 404, path);
  }
  const listed = (await call('/runs', admin)).json().data;
  assert.equal(listed.some(({ id }) => id === run.id), false);
  assert.ok(listed.some(({ id }) => id === sibling.id));
  const batch = (await call('/run-batches/' + run.batchId, admin)).json().data;
  assert.deepEqual(batch.runIds, [sibling.id]);
  assert.equal((await call('/artifacts/' + artifactId + '/content', admin)).statusCode, 200);
  assert.equal((await call('/baselines', admin)).json().data.length, 1);
  const dashboard = await call('/dashboard?q=delete-test', admin);
  assert.equal(dashboard.statusCode, 200, dashboard.body);
  assert.equal(dashboard.json().data.summary.sampleCount, 1);
  assert.equal(dashboard.json().data.summary.runCount, 2);
  assert.equal((await call('/runs/' + run.id, admin, 'DELETE')).statusCode, 404);
  assert.equal((await call('/runs/' + sibling.id, admin, 'DELETE')).statusCode, 200);
  assert.equal((await call('/run-batches/' + run.batchId, admin)).statusCode, 404);
  const audit = await pool.query(`SELECT action FROM audit_events WHERE resource_type='run' AND resource_id=$1`, [run.id]);
  assert.deepEqual(audit.rows, [{ action: 'DELETE' }]);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM journeys')).rows[0].count, 1);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM users')).rows[0].count, 3);
});
