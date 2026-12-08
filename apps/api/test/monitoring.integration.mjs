import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Pool } from 'pg';
const api = process.env.W78_TEST_API_URL;
const url = new URL(process.env.W78_TEST_DATABASE_URL);
if (url.hostname !== '127.0.0.1' || !url.searchParams.get('options')?.includes('search_path=w1316_')) throw Error('Use isolated stage database');
test('monitors persist retries, confirmation, recovery, scheduling, authorization, cooldown and idempotence', { timeout: 180000 }, async () => {
  const db = new Pool({ connectionString: url.href });
  const headers = {};
  const call = async (path, method = 'GET', body, extra = {}, expected = 200) => {
    const r = await fetch(api + '/api/v1' + path, { method, headers: { ...headers, ...extra, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
    const data = r.status === 204 ? {} : await r.json(); assert.equal(r.status, expected, JSON.stringify(data)); return { data: data.data, response: r };
  };
  const get = async path => (await call(path)).data;
  const post = async (path, body, extra = {}, expected = 201) => (await call(path, 'POST', body, extra, expected)).data;
  const until = async (read, predicate) => { let value; for (let i = 0; i < 180; i++) { value = await read(); if (predicate(value)) return value; await sleep(150); } assert.fail(JSON.stringify(value)); };
  try {
    const login = await call('/auth/login', 'POST', { username: 'admin', password: process.env.DEV_ADMIN_PASSWORD }, {}, 204);
    headers.Cookie = login.response.headers.get('set-cookie').split(';')[0]; headers['X-CSRF-Token'] = (await get('/me')).csrfToken;
    const env = (await get('/environments')).find(e => e.slug === 'staging');
    const anonymous = await fetch(api + '/api/v1/monitor-policies'); assert.equal(anonymous.status, 401);
    const viewerLogin = await call('/auth/login', 'POST', { username: 'viewer', password: process.env.DEV_VIEWER_PASSWORD ?? 'viewer-preview' }, { Cookie: '' }, 204);
    const viewerCookie = viewerLogin.response.headers.get('set-cookie').split(';')[0];
    const viewerMe = (await call('/me', 'GET', undefined, { Cookie: viewerCookie })).data;
    await call('/monitor-policies/' + randomUUID() + '/run', 'POST', {}, { Cookie: viewerCookie, 'X-CSRF-Token': viewerMe.csrfToken, 'Idempotency-Key': randomUUID() }, 403);
    async function version(kind, retry = 0, timeout = 5000) {
      const suffix = randomUUID().slice(0, 8); const path = kind === 'missing' ? '/missing' : '/' + kind + '/' + suffix;
      const site = (await get('/sites?q=fixture-docs')).find(s => s.slug === 'fixture-docs');
      if (!site.allowedReadPaths.includes(path)) await call('/sites/' + site.id, 'PATCH', { allowedReadPaths: [...site.allowedReadPaths, path] }, { 'If-Match': '"r' + site.revision + '"' });
      const slug = 'a1-' + suffix;
      const j = await post('/journeys', { slug, name: slug, persona: '开发者' });
      const v = await post('/journeys/' + j.id + '/versions', { source: JSON.stringify({ schemaVersion: '1.0.0', meta: { id: slug, name: slug, persona: '开发者', readOnly: true },
        allowedSites: ['fixture-docs'], runtime: { maxRetries: retry, stepTimeoutMs: timeout }, steps: [{ id: 'open', name: '打开页面', action: 'goto', siteId: 'fixture-docs', path }] }),
        format: 'json', version: '1.0.0', schemaVersion: '1.0.0', validationEnvironmentId: env.id }, { 'If-Match': '"r' + j.revision + '"' });
      return v;
    }
    const once = await version('retry-once', 2);
    const config = { name: 'A1 运行恢复', environmentId: env.id, journeyVersionId: once.id, enabled: true,
      intervalMinutes: 30, maxRetries: 2, failureThreshold: 3, recoveryThreshold: 2 };
    let policy = await post('/monitor-policies', config);
    await call('/monitor-policies', 'POST', { ...config, intervalMinutes: 1 }, {}, 400);
    await call('/monitor-policies/' + policy.id, 'PATCH', { name: '冲突' }, { 'If-Match': '"r999"' }, 412);
    async function start(p, key = randomUUID()) { return post('/monitor-policies/' + p.id + '/run', {}, { 'Idempotency-Key': key }, 202); }
    async function finished(batch) { return until(() => get('/runs/' + batch.runIds[0]), r => r.finishedAt); }
    async function observed(p, batch) { return until(() => get('/monitor-policies/' + p.id + '/observations'), list => list.some(o => o.batchId === batch.batchId && o.observedAt)); }
    const key = randomUUID(); const first = await start(policy, key); assert.equal((await start(policy, key)).batchId, first.batchId);
    await call('/monitor-policies/' + policy.id + '/run', 'POST', {}, { 'Idempotency-Key': randomUUID() }, 409);
    const recovered = await finished(first); assert.equal(recovered.status, 'PASSED'); assert.equal(recovered.retryCount, 1);
    const steps = await get('/runs/' + recovered.id + '/variants/' + recovered.variants[0].id + '/steps');
    assert.deepEqual(steps[0].attempts.map(a => a.status), ['FAILED', 'PASSED']);
    assert.ok(new Date(steps[0].attempts[1].startedAt) - new Date(steps[0].attempts[0].finishedAt) >= 2000);
    await observed(policy, first); assert.equal((await get('/monitor-policies/' + policy.id)).state, 'HEALTHY');
    const sequence = await version('retry-sequence'); const sequencePolicy = await post('/monitor-policies', { ...config, name: 'A1 故障恢复', journeyVersionId: sequence.id, maxRetries: 0 });
    let last;
    for (const state of ['SUSPECT', 'SUSPECT', 'DOWN', 'RECOVERING', 'HEALTHY']) {
      const b = await start(sequencePolicy); last = b; await finished(b); await observed(sequencePolicy, b);
      assert.equal((await get('/monitor-policies/' + sequencePolicy.id)).state, state);
    }
    const incidents = (await get('/monitor-incidents')).filter(i => i.policyId === sequencePolicy.id);
    assert.equal(incidents.length, 1); assert.equal(incidents[0].status, 'RESOLVED'); assert.ok(incidents[0].confirmedAt && incidents[0].resolvedAt);
    const detail = await get('/monitor-incidents/' + incidents[0].id); assert.equal(detail.observations.length, 5);
    assert.ok(detail.observations.every(o => o.runIds.length === 1));
    await sleep(1800); assert.equal((await get('/monitor-policies/' + sequencePolicy.id + '/observations')).length, 5);
    policy = await get('/monitor-policies/' + policy.id);
    await call('/monitor-policies/' + policy.id, 'PATCH', { enabled: false }, { 'If-Match': '"r' + policy.revision + '"' });
    await call('/monitor-policies/' + policy.id + '/run', 'POST', {}, { 'Idempotency-Key': randomUUID() }, 422);
    policy = await get('/monitor-policies/' + policy.id);
    await call('/monitor-policies/' + policy.id, 'PATCH', { enabled: true, name: 'A1 已启用', intervalMinutes: 60 }, { 'If-Match': '"r' + policy.revision + '"' });
    await db.query("UPDATE monitor_policies SET next_run_at=now() WHERE id=$1", [policy.id]);
    await until(() => get('/monitor-policies/' + policy.id), p => p.lastBatchId !== first.batchId);
    const planned = await get('/run-batches/' + (await get('/monitor-policies/' + policy.id)).lastBatchId);
    assert.equal((await finished(planned)).triggerMode, 'PLANNED'); await observed(policy, planned);
    const timeoutVersion = await version('retry-timeout', 1, 1000);
    const timed = await post('/monitor-policies', { ...config, name: 'A1 超时恢复', journeyVersionId: timeoutVersion.id, maxRetries: 1 });
    const timedBatch = await start(timed); assert.equal((await finished(timedBatch)).status, 'PASSED'); await observed(timed, timedBatch);
    const missing = await version('missing', 2); const missingPolicy = await post('/monitor-policies', { ...config, journeyVersionId: missing.id, name: 'A1 404' });
    const missingBatch = await start(missingPolicy); const missingRun = await finished(missingBatch); assert.equal(missingRun.retryCount, 0); assert.equal(missingRun.status, 'FAILED'); await observed(missingPolicy, missingBatch);
    const always = await version('retry-always', 2); const cancelPolicy = await post('/monitor-policies', { ...config, journeyVersionId: always.id, name: 'A1 取消' });
    const cb = await start(cancelPolicy); const cr = await until(() => get('/runs/' + cb.runIds[0]), r => r.variants.length && r.status === 'RUNNING');
    await until(() => get('/runs/' + cr.id + '/variants/' + cr.variants[0].id + '/steps'), s => s[0].nextRetryAt);
    await post('/runs/' + cr.id + '/cancel', {}, {}, 200); const cancelled = await finished(cb); assert.equal(cancelled.status, 'CANCELLED'); assert.equal(cancelled.retryCount, 0); await observed(cancelPolicy, cb);
    const limited = await version('rate-limited'); const lp = await post('/monitor-policies', { ...config, journeyVersionId: limited.id, name: 'A1 限流' });
    const lb = await start(lp); const lr = await finished(lb); assert.equal(lr.retryCount, 0); await observed(lp, lb);
    await call('/monitor-policies/' + lp.id + '/run', 'POST', {}, { 'Idempotency-Key': randomUUID() }, 429);
    const { rows: [cool] } = await db.query('SELECT next_at>now()+interval \'90 seconds\' AS waiting FROM execution_rate_limits WHERE origin=$1', [process.env.FIXTURE_DOCS_ORIGIN ?? 'http://127.0.0.1:4176']); assert.equal(cool.waiting, true);
    await db.query("UPDATE monitor_policies SET next_run_at=now() WHERE id=$1", [lp.id]);
    await until(() => get('/monitor-policies/' + lp.id), p => p.lastError === 'MONITOR_RATE_DEFERRED');
    await db.query('DELETE FROM execution_rate_limits WHERE origin=$1', [process.env.FIXTURE_DOCS_ORIGIN ?? 'http://127.0.0.1:4176']);
    const { rows: [viewer] } = await db.query("SELECT id FROM users WHERE subject='viewer'");
    await db.query('UPDATE monitor_policies SET actor_id=$2,next_run_at=now() WHERE id=$1', [lp.id, viewer.id]);
    await until(() => get('/monitor-policies/' + lp.id), p => !p.enabled); assert.equal((await get('/monitor-policies/' + lp.id)).nextRunAt, null);
    assert.ok((await get('/monitor-policies')).length >= 5);
  } finally { await db.end(); }
});
