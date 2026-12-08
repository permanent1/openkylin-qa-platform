import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { Queue } from 'bullmq';
import { Pool } from 'pg';

const api = new URL(process.env.W78_TEST_API_URL ?? 'http://127.0.0.1:4318');
const database = new URL(process.env.W78_TEST_DATABASE_URL ?? 'postgres://stage_owner@127.0.0.1:55438/w78_stage');
const redisUrl = process.env.W78_TEST_REDIS_URL ?? process.env.REDIS_URL;
const schema = /^-c search_path=(w1316_[a-z0-9]+_\d+)$/.exec(database.searchParams.get('options') ?? '')?.[1];
const queuePrefix = schema ?? 'openkylin-w78';
if (api.hostname !== '127.0.0.1' || database.hostname !== '127.0.0.1' || (!schema && database.pathname !== '/w78_stage')) {
  throw new Error('Use the isolated loopback W7–W8 database.');
}

async function request(path, { credentials, method = 'GET', body, key, revision } = {}) {
  const headers = new Headers(credentials);
  if (key) headers.set('Idempotency-Key', key);
  if (revision) headers.set('If-Match', '"r' + revision + '"');
  if (body) headers.set('Content-Type', 'application/json');
  const response = await fetch(new URL('/api/v1' + path, api), {
    headers, method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000),
  });
  return { response, payload: response.status === 204 ? {} : await response.json() };
}

function verify(result, status, code) {
  assert.equal(result.response.status, status, JSON.stringify(result.payload.error));
  if (code) assert.equal(result.payload.error?.code, code);
  return result.payload.data;
}

async function session(username, password) {
  const result = await request('/auth/login', { method: 'POST', body: { username, password } });
  verify(result, 204);
  const credentials = { Cookie: result.response.headers.get('set-cookie').split(';')[0] };
  const identity = verify(await request('/me', { credentials }), 200);
  return { ...credentials, 'X-CSRF-Token': identity.csrfToken };
}

async function waitFor(read, matches, timeout = 18000) {
  const deadline = Date.now() + timeout;
  let state;
  while (Date.now() < deadline) {
    state = await read();
    if (matches(state)) return state;
    await sleep(75);
  }
  assert.fail('Last state: ' + JSON.stringify(state));
}

test('schedule, API and CI triggers, live browser matrix, cancellation and execution limits', { timeout: 100000 }, async () => {
  const db = new Pool({ connectionString: database.href });
  let schedule;
  let savedSite;
  let previousPaths;
  const admin = await session('admin', process.env.DEV_ADMIN_PASSWORD ?? '123456');
  const viewer = await session('viewer', process.env.DEV_VIEWER_PASSWORD ?? 'viewer-preview');
  const get = async (path, credentials = admin) => verify(await request(path, { credentials }), 200);
  const post = (path, body, credentials = admin, key) => request(path, { method: 'POST', credentials, body, key });
  const patch = (path, body, revision) => request(path, { method: 'PATCH', credentials: admin, body, revision });
  const readRun = (id) => get('/runs/' + id);
  const done = (run) => ['PASSED', 'FAILED', 'TIMED_OUT', 'CANCELLED'].includes(run.status);
  const waitRun = (id) => waitFor(() => readRun(id), done);
  const readSteps = (run, variant = run.variants[0]) => get('/runs/' + run.id + '/variants/' + variant.id + '/steps');
  const start = (body, credentials = admin, key = randomUUID()) => post('/run-batches', body, credentials, key);
  const createToken = async (body) => verify(await post('/tokens', body), 201);
  async function publish(name, steps) {
    const slug = 'w78-' + randomUUID().slice(0, 8);
    const persona = '社区小白';
    const journey = verify(await post('/journeys', { slug, name, persona }), 201);
    const allowedSites = [...new Set(steps.flatMap((step) => [step.siteId, step.destinationSiteId].filter(Boolean)))];
    const source = JSON.stringify({ schemaVersion: '1.0.0', meta: { id: slug, name, persona, readOnly: true }, allowedSites, steps });
    return verify(await request('/journeys/' + journey.id + '/versions', {
      method: 'POST', credentials: admin, revision: journey.revision, body: {
        source, format: 'json', schemaVersion: '1.0.0', version: '1.0.0', validationEnvironmentId: environmentId,
      },
    }), 201);
  }
  const environments = await get('/environments');
  const environmentId = environments.find(({ slug }) => slug === 'staging').id;
  const otherEnvironmentId = environments.find(({ slug }) => slug === 'ci-preview').id;
  try {
    const version = await publish('W7–W8 跨站测试', [
      { id: 'home', name: '访问官网', action: 'goto', siteId: 'fixture-home', path: '/' },
      { id: 'guide', name: '跨站进入指南', action: 'clickNavigation', siteId: 'fixture-home', destinationSiteId: 'fixture-docs',
        locator: { role: 'link', name: '阅读安装指南', exact: true }, expectedPathPrefix: '/guide' },
      { id: 'heading', name: '验证安装指南', action: 'assertVisible', siteId: 'fixture-docs', locator: { role: 'heading', name: '安装指南', exact: true } },
    ]);
    const template = { environmentId, journeys: [{ journeyVersionId: version.id }] };
    const manual = { ...template, trigger: 'MANUAL', mode: 'STANDARD' };
    const matrix = { browsers: ['chromium', 'firefox', 'webkit'], runnerArch: process.env.W1316_RUNNER_ARCH ?? 'x86_64',
      viewports: [{ id: 'desktop', width: 1440, height: 900 }, { id: 'mobile', width: 390, height: 844 }] };
    verify(await start({ ...manual, matrix: { ...matrix, runnerArch: 'riscv64' } }), 422, 'RUNNER_UNAVAILABLE');
    verify(await start({ ...manual, matrix: { ...matrix, viewports: [matrix.viewports[0], { ...matrix.viewports[0], width: 1200 }] } }),
      422, 'DUPLICATE_VIEWPORT');
    const key = randomUUID();
    const results = await Promise.all([start({ ...manual, matrix }, admin, key), start({ ...manual, matrix }, admin, key)]);
    const batch = verify(results[0], 202);
    assert.equal(verify(results[1], 202).batchId, batch.batchId);
    const matrixRun = await waitRun(batch.runIds[0]);
    assert.equal(matrixRun.status, 'PASSED', JSON.stringify(matrixRun.variants));
    assert.equal(matrixRun.variants.length, 6);
    assert.equal(matrixRun.trigger, 'MANUAL');
    assert.deepEqual([...new Set(matrixRun.variants.map(({ browser }) => browser))].sort(), ['chromium', 'firefox', 'webkit']);
    for (const variant of matrixRun.variants) {
      const steps = await readSteps(matrixRun, variant);
      assert.equal(steps.length, 3);
      assert.ok(steps.every(({ status, attempts }) => status === 'PASSED' && attempts.length === 1));
      assert.match(steps[1].finalUrl, /:4176\/guide$/);
    }
    if (redisUrl) {
      const redis = new URL(redisUrl);
      assert.equal(redis.hostname, '127.0.0.1');
      const queue = new Queue('openkylin-journeys-v1', { prefix: queuePrefix, connection: {
        host: redis.hostname, port: Number(redis.port || 6379), db: Number(redis.pathname.slice(1) || 0),
        username: decodeURIComponent(redis.username) || undefined, password: decodeURIComponent(redis.password) || undefined,
      } });
      try {
        const variant = matrixRun.variants.find(({ browser }) => browser === 'chromium');
        await waitFor(() => queue.getJob(variant.id), (job) => !job);
        const replay = await queue.add('execute', { schemaVersion: 1, runId: matrixRun.id, variantId: variant.id }, { jobId: variant.id });
        await waitFor(() => replay.getState(), (state) => state === 'completed');
        assert.ok((await readSteps(matrixRun, variant)).every(({ attempts }) => attempts.length === 1));
        await replay.remove();
      } finally { await queue.close(); }
    }
    verify(await post('/runs/' + matrixRun.id + '/cancel', {}, viewer), 403);
    assert.equal(verify(await post('/runs/' + matrixRun.id + '/cancel', {}), 200).status, 'PASSED');
    const rerun = verify(await post('/runs/' + matrixRun.id + '/rerun', {}, admin, randomUUID()), 202);
    const repeat = await waitRun(rerun.runIds[0]);
    assert.equal(repeat.status, 'PASSED');
    assert.equal(repeat.previousRunId, matrixRun.id);
    assert.equal(repeat.variants.length, 6);

    const expiresAt = new Date(Date.now() + 86400000).toISOString();
    const apiToken = await createToken({ name: 'API 验证', scopes: ['run:trigger', 'run:read'], environmentIds: [environmentId], expiresAt });
    const ci = { repository: 'openkylin/qa-fixture', commitSha: 'a'.repeat(40), ref: 'refs/heads/main', pullRequestNumber: 42 };
    const ciToken = await createToken({ name: 'CI 验证', scopes: ['ci:trigger', 'run:read'], environmentIds: [environmentId], expiresAt, repository: ci.repository });
    const apiAuth = { Authorization: 'Bearer ' + apiToken.secret };
    const ciAuth = { Authorization: 'Bearer ' + ciToken.secret };
    assert.ok((await get('/tokens')).every((token) => !Object.hasOwn(token, 'secret') && !Object.hasOwn(token, 'secretHash')));
    verify(await request('/tokens', { credentials: viewer }), 403);
    verify(await start({ ...manual, trigger: 'API' }), 401);
    verify(await start({ ...manual, trigger: 'API', environmentId: otherEnvironmentId }, apiAuth), 403, 'TOKEN_SCOPE_DENIED');
    verify(await start({ ...manual, trigger: 'CI', ci: { ...ci, repository: 'another/repo' } }, ciAuth), 403, 'TOKEN_SCOPE_DENIED');
    const apiBatch = verify(await start({ ...manual, trigger: 'API' }, apiAuth, key), 202);
    const ciBatch = verify(await start({ ...manual, trigger: 'CI', ci }, ciAuth, key), 202);
    assert.notEqual(apiBatch.batchId, ciBatch.batchId);
    assert.equal((await get(apiBatch.statusUrl.replace('/api/v1', ''), apiAuth)).batchId, apiBatch.batchId);
    verify(await request('/runs/' + ciBatch.runIds[0], { credentials: apiAuth }), 404);
    const [apiRun, ciRun] = await Promise.all([waitRun(apiBatch.runIds[0]), waitRun(ciBatch.runIds[0])]);
    assert.equal(apiRun.trigger, 'API');
    assert.equal(ciRun.trigger, 'CI');
    assert.deepEqual(ciRun.ci, ci);
    const detail = await get('/tokens/' + apiToken.id);
    assert.equal(detail.name, 'API 验证');
    assert.ok(detail.actorId && detail.createdAt);
    assert.ok(!JSON.stringify(detail).includes(apiToken.secret));
    verify(await request('/tokens/' + apiToken.id, { credentials: viewer }), 403);
    verify(await request('/tokens/' + apiToken.id, { method: 'DELETE', credentials: viewer }), 403);
    verify(await request('/tokens/' + apiToken.id, { method: 'DELETE', credentials: { Cookie: admin.Cookie } }), 403);
    assert.ok((await get('/runs?trigger=CI')).every(({ trigger }) => trigger === 'CI'));
    verify(await post('/tokens/' + apiToken.id + '/revoke', {}), 200);
    verify(await start({ ...manual, trigger: 'API' }, apiAuth), 401, 'EXECUTION_TOKEN_INVALID');
    verify(await request('/tokens/' + apiToken.id, { method: 'DELETE', credentials: admin }), 200);
    // Deletion also revokes an active token without deleting historical batches.
    verify(await request('/tokens/' + ciToken.id, { method: 'DELETE', credentials: admin }), 200);
    verify(await start({ ...manual, trigger: 'CI', ci }, ciAuth), 401, 'EXECUTION_TOKEN_INVALID');
    assert.ok(!(await get('/tokens')).some(token => [apiToken.id, ciToken.id].includes(token.id)));
    verify(await request('/tokens/' + ciToken.id, { credentials: admin }), 404);
    verify(await post('/tokens/' + ciToken.id + '/revoke', {}), 404);
    assert.equal((await get(ciBatch.statusUrl.replace('/api/v1', ''))).batchId, ciBatch.batchId);
    const deletionAudit = await db.query("SELECT action,changed_fields FROM audit_events WHERE resource_type='execution_token' AND resource_id=$1 ORDER BY created_at", [ciToken.id]);
    assert.ok(deletionAudit.rows.some(event => event.action === 'DELETE'));
    assert.ok(!JSON.stringify(deletionAudit.rows).includes(ciToken.secret));

    const timing = { cron: '0 3 * * *', timeZone: 'Asia/Shanghai' };
    const { nextRuns } = verify(await post('/schedules/preview', timing), 200);
    assert.equal(nextRuns.length, 3);
    assert.ok(nextRuns.every((time) => time.includes('T19:00:00.')));
    verify(await post('/schedules/preview', { ...timing, timeZone: 'Asia/Unknown' }), 422, 'INVALID_SCHEDULE');
    verify(await post('/schedules/preview', { ...timing, cron: '0 0 * * * *' }), 422, 'INVALID_SCHEDULE');
    verify(await post('/schedules', { ...timing, template, name: '无权创建', enabled: true }, viewer), 403);
    schedule = verify(await post('/schedules', { ...timing, template, name: 'W78 定时验证', enabled: true }), 201);
    const schedulePath = '/schedules/' + schedule.id;
    const edited = verify(await patch(schedulePath, { name: 'W78 编辑后的策略' }, schedule.revision), 200);
    assert.equal(edited.nextRunAt, schedule.nextRunAt);
    verify(await patch(schedulePath, { enabled: false }, schedule.revision), 412, 'STALE_REVISION');
    schedule = edited;
    const plannedKey = randomUUID();
    const immediate = verify(await post(schedulePath + '/trigger', {}, admin, plannedKey), 202);
    assert.equal(verify(await post(schedulePath + '/trigger', {}, admin, plannedKey), 202).batchId, immediate.batchId);
    assert.equal((await get(schedulePath)).nextRunAt, schedule.nextRunAt);
    const immediateRun = await waitRun(immediate.runIds[0]);
    assert.equal(immediateRun.trigger, 'SCHEDULE');
    assert.equal(immediateRun.triggerMode, 'IMMEDIATE');

    async function due(offset) {
      const { rows: [row] } = await db.query("UPDATE run_schedules SET next_run_at=date_trunc('milliseconds',now()-$2::int*interval '1 millisecond') WHERE id=$1 RETURNING next_run_at",
        [schedule.id, offset]);
      return row.next_run_at.toISOString();
    }
    const stamp = await due(100);
    const planned = await waitFor(() => get(schedulePath), (item) => item.lastPlannedAt === stamp);
    assert.equal(planned.lastOutcome, 'ENQUEUED');
    const scheduledBatch = await get('/run-batches/' + planned.lastBatchId);
    assert.equal((await waitRun(scheduledBatch.runIds[0])).triggerMode, 'PLANNED');
    await db.query('UPDATE run_schedules SET next_run_at=$2 WHERE id=$1', [schedule.id, stamp]);
    await waitFor(() => get(schedulePath), (item) => item.nextRunAt !== stamp);
    const { rows: [occurrences] } = await db.query('SELECT count(*)::int AS count FROM schedule_occurrences WHERE schedule_id=$1 AND scheduled_for=$2',
      [schedule.id, stamp]);
    assert.equal(occurrences.count, 1);
    const past = await due(90000);
    const missed = await waitFor(() => get(schedulePath), (item) => item.lastPlannedAt === past);
    assert.equal(missed.lastOutcome, 'SKIPPED_MISSED');

    const [site] = await get('/sites?q=fixture-docs');
    previousPaths = site.allowedReadPaths;
    savedSite = verify(await patch('/sites/' + site.id, { allowedReadPaths: [...new Set([...previousPaths, '/slow-guide', '/out-of-scope'])], maxConcurrent: 1 },
      site.revision), 200);
    const slow = await publish('W7–W8 慢速节点', [
      { id: 'slow', name: '等待受控文档', action: 'goto', siteId: 'fixture-docs', path: '/slow-guide', timeoutMs: 3000 },
      { id: 'second', name: '第二个慢速节点', action: 'goto', siteId: 'fixture-docs', path: '/slow-guide', timeoutMs: 3000 },
    ]);
    const slowManual = { ...manual, journeys: [{ journeyVersionId: slow.id }] };
    const activeBatch = verify(await start(slowManual), 202);
    const active = await waitFor(() => readRun(activeBatch.runIds[0]), (run) => run.status === 'RUNNING');
    await waitFor(() => readSteps(active), (steps) => steps[0].status === 'RUNNING');
    const waiting = verify(await start({ ...slowManual, matrix: { ...matrix, browsers: ['firefox'], viewports: [matrix.viewports[0]] } }), 202);
    const queued = await waitFor(() => readRun(waiting.runIds[0]), (run) => run.status === 'QUEUED');
    assert.equal(queued.variants[0].status, 'QUEUED');
    assert.equal((await readRun(active.id)).status, 'RUNNING');
    await db.query('UPDATE run_schedules SET last_batch_id=$2 WHERE id=$1', [schedule.id, activeBatch.batchId]);
    verify(await post(schedulePath + '/trigger', {}, admin, randomUUID()), 409, 'SCHEDULE_BUSY');
    const overlapping = await due(100);
    assert.equal((await waitFor(() => get(schedulePath), (item) => item.lastPlannedAt === overlapping)).lastOutcome, 'SKIPPED_OVERLAP');
    verify(await post('/runs/' + active.id + '/cancel', {}), 200);
    const cancelled = await waitRun(active.id);
    assert.equal(cancelled.status, 'CANCELLED');
    assert.equal(cancelled.variants[0].reason, 'CANCEL_REQUESTED');
    assert.equal((await readSteps(cancelled))[1].status, 'SKIPPED');
    verify(await post('/runs/' + waiting.runIds[0] + '/cancel', {}), 200);
    assert.equal((await waitRun(waiting.runIds[0])).status, 'CANCELLED');

    const timeout = await publish('W7–W8 超时和重试', [
      { id: 'slow', name: '慢速受控文档', action: 'goto', siteId: 'fixture-docs', path: '/slow-guide', timeoutMs: 1000, maxRetries: 1 },
    ]);
    const timeoutBatch = verify(await start({ ...manual, journeys: [{ journeyVersionId: timeout.id }] }), 202);
    const timed = await waitRun(timeoutBatch.runIds[0]);
    assert.equal(timed.status, 'TIMED_OUT');
    assert.equal(timed.retryCount, 1);
    assert.equal(timed.timeoutReason, 'NAVIGATION_TIMEOUT');
    assert.deepEqual((await readSteps(timed))[0].attempts.map(({ status }) => status), ['TIMED_OUT', 'TIMED_OUT']);
    const absoluteBatch = verify(await start({ ...manual, journeys: [{ journeyVersionId: timeout.id }],
      runtimeOverrides: { runTimeoutMs: 1000, stepTimeoutMs: 1000 } }), 202);
    const absolute = await waitRun(absoluteBatch.runIds[0]);
    assert.equal(absolute.status, 'TIMED_OUT');
    assert.equal(absolute.timeoutReason, 'RUN_TIMEOUT');

    const queueBlocker = verify(await start(slowManual), 202);
    await waitFor(() => readRun(queueBlocker.runIds[0]), (run) => run.status === 'RUNNING');
    const expiring = verify(await start(slowManual), 202);
    await db.query("UPDATE run_variants SET queue_deadline_at=now()-interval '1 second' WHERE run_id=$1", [expiring.runIds[0]]);
    const retried = await waitFor(() => readRun(expiring.runIds[0]), run => run.variants[0].queueRetryCount === 1);
    assert.equal(retried.status, 'QUEUED');
    assert.equal(retried.variants[0].reason, 'QUEUE_RETRY');
    assert.ok((await readSteps(retried)).every(({ attempts }) => attempts.length === 0));
    await db.query("UPDATE run_variants SET queue_deadline_at=now()-interval '1 second' WHERE run_id=$1", [expiring.runIds[0]]);
    const queueTimeout = await waitRun(expiring.runIds[0]);
    assert.equal(queueTimeout.variants[0].queueRetryCount, 1);
    assert.equal(queueTimeout.timeoutReason, 'QUEUE_TIMEOUT');
    assert.ok((await readSteps(queueTimeout)).every(({ status }) => status === 'SKIPPED'));
    verify(await post('/runs/' + queueBlocker.runIds[0] + '/cancel', {}), 200);
    await waitRun(queueBlocker.runIds[0]);
    const { rows: limits } = await db.query('SELECT origin FROM execution_rate_limits ORDER BY origin');
    assert.ok(limits.some(({ origin }) => origin === 'http://127.0.0.1:4175'));
    assert.ok(limits.some(({ origin }) => origin === 'http://127.0.0.1:4176'));
    await db.query("UPDATE execution_rate_limits SET next_at=now()+interval '12 seconds' WHERE origin='http://127.0.0.1:4175'");
    try {
      const throttled = verify(await start({ ...manual, runtimeOverrides: { stepTimeoutMs: 1000, maxRetries: 0 } }), 202);
      const rateLimited = await waitRun(throttled.runIds[0]);
      assert.equal(rateLimited.status, 'TIMED_OUT');
      assert.equal(rateLimited.timeoutReason, 'NAVIGATION_TIMEOUT');
    } finally {
      await db.query("UPDATE execution_rate_limits SET next_at=now() WHERE origin='http://127.0.0.1:4175'");
    }
    verify(await patch('/sites/' + savedSite.id, { allowedReadPaths: previousPaths, maxConcurrent: site.maxConcurrent }, savedSite.revision), 200);
    savedSite = undefined;
    schedule = verify(await patch(schedulePath, { enabled: false }, schedule.revision), 200);
    assert.equal(schedule.nextRunAt, null);
    verify(await post(schedulePath + '/trigger', {}, admin, randomUUID()), 422, 'SCHEDULE_DISABLED');
    assert.equal(verify(await post(schedulePath + '/trigger', {}, admin, plannedKey), 202).batchId, immediate.batchId);
  } finally {
    if (schedule?.enabled) await patch('/schedules/' + schedule.id, { enabled: false }, schedule.revision);
    if (savedSite) await patch('/sites/' + savedSite.id, { allowedReadPaths: previousPaths, maxConcurrent: 2 }, savedSite.revision);
    await db.end();
  }
});
