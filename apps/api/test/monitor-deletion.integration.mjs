import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { Client, Pool } from 'pg';
import { buildApp } from '../dist/app.js';
import { hashPassword } from '../dist/catalog/auth.js';

test('only administrators delete paused, settled monitor policies while observations and incidents remain readable', { timeout: 30000 }, async context => {
  const database = new URL(process.env.DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname));
  const schema = 'monitor_delete_' + randomUUID().replaceAll('-', '');
  const control = new Client({ connectionString: database.href }); await control.connect();
  await control.query(`CREATE SCHEMA ${schema}`);
  database.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: database.href });
  context.after(async () => { await pool.end(); assert.match(schema, /^monitor_delete_[a-f0-9]{32}$/); await control.query(`DROP SCHEMA ${schema} CASCADE`); await control.end(); });
  const directory = new URL('../migrations/', import.meta.url);
  for (const file of (await readdir(directory)).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await pool.query(await readFile(new URL(file, directory), 'utf8'));
  for (const [subject, role] of [['admin', 'administrator'], ['qa', 'qa'], ['viewer', 'viewer']]) {
    const user = (await pool.query(`INSERT INTO users(issuer,subject,display_name,password_hash) VALUES('openkylin-development',$1,$1,$2) RETURNING id`, [subject, await hashPassword('monitor-delete-test')])).rows[0];
    await pool.query('INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE slug=$2', [user.id, role]);
  }
  const noop = async () => {};
  const app = await buildApp({ probes: { postgres: noop, redis: noop, minio: noop }, catalog: { database: pool, localAuth: true }, fixtureOrigins: [] });
  context.after(() => app.close());
  async function login(username) {
    const response = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username, password: 'monitor-delete-test' } });
    assert.equal(response.statusCode, 204, response.body);
    const cookie = response.headers['set-cookie'].split(';')[0], me = (await app.inject({ url: '/api/v1/me', headers: { cookie } })).json().data;
    return { cookie, csrf: me.csrfToken, id: me.id };
  }
  const admin = await login('admin'), qa = await login('qa'), viewer = await login('viewer');
  const environment = (await pool.query("INSERT INTO environments(slug,name,kind) VALUES('test','test','TEST') RETURNING id")).rows[0];
  const journey = (await pool.query("INSERT INTO journeys(slug,name,persona) VALUES('test','test','开发者') RETURNING id")).rows[0];
  const version = (await pool.query(`INSERT INTO journey_versions(journey_id,version,schema_version,source,format,source_sha256,semantic_sha256,compiled_plan,author_id,author)
    VALUES($1,'1.0.0','1.0.0','{}','json','hash','hash','{}',$2,'admin') RETURNING id`, [journey.id, admin.id])).rows[0];
  async function policy(enabled = false) { return (await pool.query(`INSERT INTO monitor_policies(name,environment_id,journey_version_id,enabled,interval_minutes,max_retries,failure_threshold,recovery_threshold,actor_id)
    VALUES('旧版本',$1,$2,$3,30,2,3,2,$4) RETURNING id`, [environment.id, version.id, enabled, admin.id])).rows[0]; }
  const old = await policy(), active = await policy(true), busy = await policy();
  const batch = (await pool.query("INSERT INTO run_batches(trigger_type,mode,actor_id,status) VALUES('SCHEDULE','STANDARD',$1,'PASSED') RETURNING id", [admin.id])).rows[0];
  const incident = (await pool.query("INSERT INTO monitor_incidents(policy_id,status,attribution,last_reason) VALUES($1,'SUSPECT','NETWORK_UNCONFIRMED','NETWORK_ERROR') RETURNING id", [old.id])).rows[0];
  await pool.query("INSERT INTO monitor_observations(policy_id,batch_id,config,policy_revision,outcome,observed_at,incident_id) VALUES($1,$2,'{}',1,'PASSED',now(),$3)", [old.id, batch.id, incident.id]);
  const pending = (await pool.query("INSERT INTO run_batches(trigger_type,mode,actor_id,status) VALUES('SCHEDULE','STANDARD',$1,'RUNNING') RETURNING id", [admin.id])).rows[0];
  await pool.query("INSERT INTO monitor_observations(policy_id,batch_id,config,policy_revision) VALUES($1,$2,'{}',1)", [busy.id, pending.id]);
  const call = (id, actor, revision = '"r1"') => app.inject({ method: 'DELETE', url: '/api/v1/monitor-policies/' + id, headers: {
    ...(actor?.cookie ? { cookie: actor.cookie } : {}), ...(actor?.csrf ? { 'x-csrf-token': actor.csrf } : {}), ...(revision ? { 'if-match': revision } : {}),
  } });
  assert.equal((await call(old.id)).statusCode, 401);
  for (const actor of [qa, viewer, { cookie: admin.cookie }]) assert.equal((await call(old.id, actor)).statusCode, 403);
  assert.equal((await call(old.id, admin, '')).statusCode, 428);
  assert.equal((await call(old.id, admin, '"r99"')).statusCode, 412);
  assert.equal((await call(active.id, admin)).json().error.code, 'MONITOR_ENABLED');
  assert.equal((await call(busy.id, admin)).json().error.code, 'MONITOR_BUSY');
  const response = await call(old.id, admin); assert.equal(response.statusCode, 200, response.body); assert.ok(response.json().data.deletedAt);
  assert.equal((await call(old.id, admin)).statusCode, 404);
  const headers = { cookie: admin.cookie, 'x-csrf-token': admin.csrf };
  const get = async path => app.inject({ url: '/api/v1' + path, headers });
  assert.equal((await get('/monitor-policies')).json().data.some(p => p.id === old.id), false);
  assert.equal((await get('/monitor-policies/' + old.id)).statusCode, 404);
  assert.equal((await app.inject({ method: 'PATCH', url: '/api/v1/monitor-policies/' + old.id, headers: { ...headers, 'if-match': '"r2"' }, payload: { enabled: true } })).statusCode, 404);
  assert.equal((await get('/monitor-policies/' + old.id + '/observations')).json().data.length, 1);
  const history = (await get('/monitor-incidents/' + incident.id)).json().data;
  assert.equal(history.status, 'SUSPECT'); assert.match(history.policyName, /策略已删除/); assert.equal(history.observations.length, 1);
  assert.equal((await pool.query("SELECT count(*)::int AS count FROM audit_events WHERE resource_type='monitor_policy' AND resource_id=$1 AND action='DELETE'", [old.id])).rows[0].count, 1);
  assert.ok((await pool.query('SELECT deleted_at FROM monitor_policies WHERE id=$1', [old.id])).rows[0].deleted_at);
  const remove = (path, actor=admin, revision) => app.inject({ method:'DELETE', url:'/api/v1'+path, headers:{
    ...(actor?.cookie?{cookie:actor.cookie}:{}),...(actor?.csrf?{'x-csrf-token':actor.csrf}:{}),...(revision?{'if-match':revision}:{}) } });
  for(const actor of [qa,viewer,{cookie:admin.cookie}])assert.equal((await remove('/monitor-incidents/'+incident.id,actor)).statusCode,403);
  assert.equal((await remove('/monitor-incidents/'+incident.id,undefined)).statusCode,200);
  assert.equal((await get('/monitor-incidents/'+incident.id)).statusCode,404);
  assert.equal((await remove('/monitor-incidents/'+incident.id)).statusCode,404);
  assert.ok(!(await get('/monitor-incidents')).json().data.some(i=>i.id===incident.id));
  assert.equal((await pool.query('SELECT status,resolved_at FROM monitor_incidents WHERE id=$1',[incident.id])).rows[0].resolved_at,null);
  assert.equal((await get('/monitor-policies/'+old.id+'/observations')).json().data.length,1);
  // Archiving an open incident permits a new observation event without fabricating recovery.
  await pool.query("INSERT INTO monitor_incidents(policy_id,status,attribution) VALUES($1,'SUSPECT','NETWORK_UNCONFIRMED')",[old.id]);
  for(const actor of [qa,viewer,{cookie:admin.cookie}])assert.equal((await remove('/journeys/'+journey.id,actor,'"r1"')).statusCode,403);
  assert.equal((await remove('/journeys/'+journey.id)).statusCode,428);
  assert.equal((await remove('/journeys/'+journey.id,admin,'"r999"')).statusCode,412);
  assert.equal((await remove('/journeys/'+journey.id,admin,'"r1"')).json().error.code,'JOURNEY_IN_USE');
  const free=(await pool.query("INSERT INTO journeys(slug,name,persona) VALUES('unused','unused','开发者') RETURNING id")).rows[0];
  const archived=(await pool.query(`INSERT INTO journey_versions(journey_id,version,schema_version,source,format,source_sha256,semantic_sha256,compiled_plan,author_id,author)
    VALUES($1,'1.0.0','1.0.0','{}','json','hash','hash','{}',$2,'admin') RETURNING id`,[free.id,admin.id])).rows[0];
  const gateInput={repository:'test/deletion',name:'删除依赖测试',enabled:true,requiredJourneyIds:[free.id],requiredChecks:['DOM'],maxWarningCount:0,maxDurationMs:20000,requireApprovedVisualBaseline:false};
  const gate=await app.inject({method:'POST',url:'/api/v1/gate-rules',headers,payload:gateInput});assert.equal(gate.statusCode,201,gate.body);
  assert.equal((await remove('/journeys/'+free.id,admin,'"r1"')).statusCode,409);
  const disabled=await app.inject({method:'PATCH',url:'/api/v1/gate-rules/'+gate.json().data.id,headers:{...headers,'if-match':'"r1"'},payload:{enabled:false}});assert.equal(disabled.statusCode,200,disabled.body);
  assert.equal((await remove('/journeys/'+free.id,admin,'"r1"')).statusCode,200);
  assert.equal((await get('/journeys/'+free.id)).statusCode,404);
  assert.equal((await remove('/journeys/'+free.id,admin,'"r2"')).statusCode,404);
  assert.equal((await get('/journeys')).json().data.some(j=>j.id===free.id),false);
  assert.equal((await get('/journeys/'+free.id+'/versions/'+archived.id)).statusCode,200);
  assert.equal((await pool.query('SELECT enabled,deleted_at FROM journeys WHERE id=$1',[free.id])).rows[0].enabled,false);
  const deletedGate=await app.inject({method:'POST',url:'/api/v1/gate-rules',headers,payload:{...gateInput,repository:'test/deleted'}});assert.equal(deletedGate.statusCode,422,deletedGate.body);
});
