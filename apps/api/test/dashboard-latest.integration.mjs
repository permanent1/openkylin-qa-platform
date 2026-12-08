import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { Client, Pool } from 'pg';
import { buildApp } from '../dist/app.js';
import { hashPassword } from '../dist/catalog/auth.js';

test('current journey health replaces old alerts without rewriting historical statistics', { timeout: 30000 }, async (context) => {
  const database = new URL(process.env.DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname));
  const schema = 'dashboard_latest_' + randomUUID().replaceAll('-', '');
  const control = new Client({ connectionString: database.href });
  await control.connect();
  await control.query(`CREATE SCHEMA ${schema}`);
  database.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: database.href });
  context.after(async () => {
    await pool.end();
    assert.match(schema, /^dashboard_latest_[a-f0-9]{32}$/);
    await control.query(`DROP SCHEMA ${schema} CASCADE`);
    await control.end();
  });
  const migrations = new URL('../migrations/', import.meta.url);
  for (const file of (await readdir(migrations)).filter((name) => /^\d{3}_.*\.sql$/.test(name)).sort()) {
    await pool.query(await readFile(new URL(file, migrations), 'utf8'));
  }
  const password = 'dashboard-private-test';
  const { rows: [user] } = await pool.query(`INSERT INTO users(issuer,subject,display_name,password_hash)
    VALUES('openkylin-development','admin','admin',$1) RETURNING id`, [await hashPassword(password)]);
  await pool.query(`INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE slug='administrator'`, [user.id]);
  const noop = async () => {};
  const app = await buildApp({ probes: { postgres: noop, redis: noop, minio: noop }, catalog: { database: pool, localAuth: true } });
  context.after(() => app.close());
  const auth = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'admin', password } });
  assert.equal(auth.statusCode, 204, auth.body);
  const cookie = auth.headers['set-cookie'].split(';')[0];
  const { rows: [journey] } = await pool.query(`INSERT INTO journeys(slug,name,persona) VALUES('latest-test','latest-test','test') RETURNING id`);
  async function environment(slug) {
    const { rows: [env] } = await pool.query(`INSERT INTO environments(slug,name,kind) VALUES($1,$1,'TEST') RETURNING id`, [slug]);
    env.revision = (await pool.query('INSERT INTO environment_revisions(environment_id,revision) VALUES($1,1) RETURNING id', [env.id])).rows[0].id;
    return env;
  }
  const primary = await environment('primary');
  const second = await environment('second');
  const start = Date.now() - 7200000;
  let sequence = 0;
  async function fixture({ status = 'PASSED', visual = 'MATCH', env = primary, browsers = ['chromium'] } = {}) {
    const created = new Date(start + ++sequence * 60000).toISOString();
    const terminal = !['PENDING','QUEUED','RUNNING'].includes(status);
    const batch = (await pool.query(`INSERT INTO run_batches(trigger_type,mode,actor_id,status) VALUES('MANUAL','TRIAL',$1,$2) RETURNING id`, [user.id,status])).rows[0];
    const run = (await pool.query(`INSERT INTO runs(batch_id,journey_id,journey_name,draft_source,source_format,source_sha256,
      environment_id,environment_revision_id,environment_name,plan,plan_hash,status,created_at,finished_at)
      VALUES($1,$2,'latest-test','{}','json','hash',$3,$4,'test','{}','hash',$5,$6,$7) RETURNING id`,
      [batch.id,journey.id,env.id,env.revision,status,created,terminal ? created : null])).rows[0];
    for (const [index,browser] of browsers.entries()) {
      const variant = (await pool.query(`INSERT INTO run_variants(run_id,browser,viewport,runner_arch,status,started_at,finished_at)
        VALUES($1,$2,'{"id":"desktop","width":1440,"height":900}','x86_64',$3,$4,$5) RETURNING id`, [run.id,browser,status,created,terminal ? created : null])).rows[0];
      const step = (await pool.query(`INSERT INTO step_runs(variant_id,step_key,position,step,status)
        VALUES($1,'home',1,'{"id":"home","name":"home","action":"goto"}',$2) RETURNING id`, [variant.id,status])).rows[0];
      if (status === 'PASSED') {
        await pool.query(`INSERT INTO step_attempts(step_run_id,attempt_no,status,started_at,finished_at,duration_ms,timeout_ms,retryable)
          VALUES($1,1,'PASSED',$2,$2,1,1000,false)`, [step.id,created]);
        await pool.query(`INSERT INTO attempt_evidence(step_run_id,attempt_no,rules,visual,network,console)
          VALUES($1,1,'[{"rule":"DOM","status":"PASS","findings":[]}]',$2,'[]','[]')`,
          [step.id,JSON.stringify({ status: index ? 'DIFFERENT' : visual, differenceBps: 200, thresholdBps: 100 })]);
      }
    }
    return run.id;
  }
  async function dashboard(query = '') {
    const response = await app.inject({ url: '/api/v1/dashboard' + query, headers: { cookie } });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().data;
  }
  const old = await fixture({ visual: 'DIFFERENT' });
  const latest = await fixture();
  await fixture({ status: 'RUNNING' });
  await fixture({ status: 'CANCELLED' });
  let data = await dashboard();
  assert.equal(data.currentHealth.passRate, 100);
  assert.equal(data.currentHealth.alertCount, 0);
  assert.deepEqual(data.currentHealth.runIds, [latest]);
  assert.deepEqual(data.currentHealth.alertRunIds, []);
  assert.equal(data.journeys[0].passRate, 100);
  assert.equal(data.journeys[0].warningCount, 0);
  assert.deepEqual(data.recentRuns.map(({id}) => id), [latest]);
  assert.equal(data.summary.passRate, 50);
  assert.equal(data.summary.alertCount, 1);
  assert.equal((await pool.query('SELECT count(*)::int AS count FROM runs WHERE id=$1', [old])).rows[0].count, 1);
  const narrow = await dashboard('?from=' + encodeURIComponent(new Date(Date.now()-60000).toISOString()) + '&to=' + encodeURIComponent(new Date().toISOString()));
  assert.equal(narrow.summary.sampleCount, 0);
  assert.equal(narrow.currentHealth.passRate, 100);
  const other = await fixture({ env: second, visual: 'DIFFERENT' });
  data = await dashboard();
  assert.equal(data.currentHealth.journeyCount, 2);
  assert.equal(data.currentHealth.passRate, 50);
  assert.deepEqual(data.currentHealth.alertRunIds, [other]);
  assert.equal((await dashboard('?environmentId=' + primary.id)).currentHealth.passRate, 100);
  const matrix = await fixture({ browsers: ['chromium','firefox'] });
  data = await dashboard('?environmentId=' + primary.id);
  assert.deepEqual(data.currentHealth.runIds, [matrix]);
  assert.equal(data.currentHealth.passRate, 0);
  assert.equal(data.journeys[0].passRate, 50);
  assert.equal(data.recentRuns[0].variantCount, 2);
  await pool.query('UPDATE runs SET deleted_at=now(),deleted_by=$2 WHERE id=$1', [matrix,user.id]);
  assert.equal((await dashboard('?environmentId=' + primary.id)).currentHealth.passRate, 100);
  await fixture({ status: 'FAILED' });
  assert.equal((await dashboard('?environmentId=' + primary.id)).currentHealth.alertCount, 1);
  await pool.query('UPDATE journeys SET enabled=false WHERE id=$1', [journey.id]);
  data = await dashboard();
  assert.equal(data.currentHealth.journeyCount, 0);
  assert.equal(data.currentHealth.passRate, null);
});
