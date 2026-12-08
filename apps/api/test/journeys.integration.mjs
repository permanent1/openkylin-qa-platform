import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';

const base = new URL(process.env.W56_TEST_API_URL ?? 'http://127.0.0.1:4300');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) throw new Error('Use an isolated loopback API and database.');
const api = base.origin + '/api/v1';
const slug = 'journey-' + randomUUID().slice(0, 8);
function yaml(name = '打开社区首页') {
  return `schemaVersion: "1.0.0"
meta:
  id: ${slug}
  name: 受控双站点
  persona: 社区小白
  readOnly: true
allowedSites: [fixture-home, fixture-docs]
steps:
  - id: open-home
    name: ${name}
    action: goto
    siteId: fixture-home
    path: /
  - id: find-docs
    name: 检查安装指南入口
    action: assertVisible
    siteId: fixture-home
    locator: { role: link, name: 阅读安装指南, exact: true }
  - id: open-docs
    name: 跨站进入文档
    action: clickNavigation
    siteId: fixture-home
    destinationSiteId: fixture-docs
    locator: { role: link, name: 阅读安装指南, exact: true }
    expectedPathPrefix: /guide
  - id: assert-heading
    name: 检查文档标题
    action: assertText
    siteId: fixture-docs
    locator: { role: heading, name: 安装指南, exact: true }
    expectedText: 安装指南
    match: equals
  - id: assert-url
    name: 核查文档路径
    action: assertUrl
    siteId: fixture-docs
    expectedPathPrefix: /guide
`;
}

async function call(path, { session, method = 'GET', body, headers = {} } = {}) {
  const sent = new Headers(headers);
  if (session) {
    sent.set('Cookie', session.cookie);
    if (session.csrf) sent.set('X-CSRF-Token', session.csrf);
  }
  if (body) sent.set('Content-Type', 'application/json');
  const response = await fetch(api + path, { method, headers: sent, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(6000) });
  const payload = response.status === 204 ? null : await response.json();
  return { status: response.status, headers: response.headers, data: payload?.data, error: payload?.error, etag: response.headers.get('etag') };
}

function verify(result, status) {
  assert.equal(result.status, status, JSON.stringify(result.error));
  return result.data;
}

async function login(username, password) {
  const response = await call('/auth/login', { method: 'POST', body: { username, password } });
  verify(response, 204);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  return { cookie, csrf: verify(await call('/me', { session: { cookie } }), 200).csrfToken };
}

async function waitRun(id, session) {
  for (let retry = 0; retry < 65; retry++) {
    const run = verify(await call('/runs/' + id, { session }), 200);
    if (['PASSED', 'FAILED', 'TIMED_OUT', 'CANCELLED'].includes(run.status)) return run;
    await sleep(400);
  }
  throw new Error('Waiting for terminal run status exceeded 26 seconds');
}

test('versions, drafts, real Chromium results and idempotent run batches', { timeout: 90000 }, async () => {
  const admin = await login('admin', process.env.DEV_ADMIN_PASSWORD ?? '123456');
  const viewer = await login('viewer', process.env.DEV_VIEWER_PASSWORD ?? 'viewer-preview');
  const envs = verify(await call('/environments', { session: admin }), 200);
  const environmentId = envs.find((item) => item.slug === 'staging').id;
  const production = envs.find((item) => item.slug === 'prod').id;
  const schema = verify(await call('/dsl/schemas/1.0.0', { session: admin }), 200);
  assert.equal(schema.properties.schemaVersion.const, '1.0.0');
  const input = { slug, name: '受控双站点', persona: '社区小白' };
  assert.equal((await call('/journeys', { session: viewer, method: 'POST', body: input })).status, 403);
  const created = await call('/journeys', { session: admin, method: 'POST', body: input });
  const journey = verify(created, 201);
  const path = '/journeys/' + journey.id;
  const invalid = yaml().replace('action: goto', 'action: unsupported');
  const validated = verify(await call(path + '/validate', { session: admin, method: 'POST', body: { source: invalid, format: 'yaml', environmentId } }), 200);
  assert.equal(validated.valid, false);
  assert.ok(validated.diagnostics.some((item) => item.path === '/steps/0/action' && item.line > 1 && item.column > 0));
  const bodyDraft = { source: invalid, format: 'yaml', environmentId };
  const draft = await call(path + '/draft', { session: admin, method: 'PUT', headers: { 'If-None-Match': '*' }, body: bodyDraft });
  assert.equal(verify(draft, 201).validation.valid, false);
  assert.equal((await call(path + '/draft', { session: admin, method: 'PUT', headers: { 'If-None-Match': '*' }, body: bodyDraft })).status, 412);
  const publish = (source, version, match) => call(path + '/versions', { session: admin, method: 'POST', headers: { 'If-Match': match },
    body: { source, version, format: 'yaml', schemaVersion: '1.0.0', validationEnvironmentId: environmentId } });
  assert.equal((await publish(invalid, '1.0.0', created.etag)).status, 422);
  const valid = verify(await call(path + '/validate', { session: admin, method: 'POST', body: { source: yaml(), format: 'yaml', environmentId } }), 200);
  assert.equal(valid.valid, true);
  assert.equal(valid.compiledSummary.stepCount, 5);
  const first = verify(await publish(yaml(), '1.0.0', created.etag), 201);

  const runInput = { trigger: 'MANUAL', mode: 'STANDARD', environmentId, journeys: [{ journeyVersionId: first.id }] };
  const key = randomUUID();
  const start = (config, requestKey = randomUUID(), session = admin) => call('/run-batches', {
    session, method: 'POST', headers: { 'Idempotency-Key': requestKey }, body: config,
  });
  assert.equal((await start(runInput, randomUUID(), viewer)).status, 403);
  assert.equal((await start({ ...runInput, environmentId: production })).status, 422);
  const [one, two] = await Promise.all([start(runInput, key), start(runInput, key)]);
  const batch = verify(one, 202);
  assert.equal(verify(two, 202).batchId, batch.batchId);
  assert.equal(one.headers.get('location'), batch.statusUrl);
  assert.equal((await start({ ...runInput, runtimeOverrides: { maxRetries: 0 } }, key)).status, 409);
  const oldRun = await waitRun(batch.runIds[0], admin);
  assert.equal(oldRun.status, 'PASSED', JSON.stringify(oldRun.variants));
  assert.equal(oldRun.version, first.version);
  const nodePath = '/runs/' + oldRun.id + '/variants/' + oldRun.variants[0].id + '/steps';
  const steps = verify(await call(nodePath, { session: viewer }), 200);
  assert.equal(steps.length, 5);
  assert.ok(steps.every((step) => step.status === 'PASSED' && step.attempts.length === 1));
  assert.match(steps[2].finalUrl, /:4176\/guide$/);
  assert.equal(verify(await call(nodePath + '/' + steps[2].id, { session: viewer }), 200).step.action, 'clickNavigation');
  const current = await call(path, { session: admin });
  const second = verify(await publish(yaml('新版首节点'), '1.1.0', current.etag), 201);
  const diff = verify(await call(path + '/diff?fromVersionId=' + first.id + '&toVersionId=' + second.id, { session: viewer }), 200);
  assert.deepEqual(diff.changed, ['open-home']);
  assert.equal((verify(await call(nodePath, { session: viewer }), 200))[0].step.name, '打开社区首页');
  assert.equal((verify(await call('/runs/' + oldRun.id, { session: viewer }), 200)).journeyVersionId, first.id);

  const jsonDraft = JSON.stringify({
    schemaVersion: '1.0.0', meta: { id: slug, name: '试运行', persona: '社区小白', readOnly: true },
    allowedSites: ['fixture-home'], steps: [{ id: 'trial-home', name: '试运行首页', action: 'goto', siteId: 'fixture-home', path: '/' }],
  });
  const trial = verify(await start({ ...runInput, mode: 'TRIAL', journeys: [
    { draft: { journeyId: journey.id, source: jsonDraft, format: 'json', schemaVersion: '1.0.0' } },
  ] }), 202);
  const trialRun = await waitRun(trial.runIds[0], admin);
  assert.equal(trialRun.status, 'PASSED');
  assert.equal(trialRun.journeyVersionId, null);
  assert.equal((verify(await call(path, { session: admin }), 200)).currentVersionId, second.id);

  const docs = verify(await call('/sites?q=fixture-docs', { session: admin }), 200)[0];
  const sitePath = '/sites/' + docs.id;
  const updated = await call(sitePath, { session: admin, method: 'PATCH', headers: { 'If-Match': '"r' + docs.revision + '"' },
    body: { allowedReadPaths: [...new Set([...docs.allowedReadPaths, '/out-of-scope', '/slow-guide'])] } });
  verify(updated, 200);
  try {
    const redirectSource = JSON.stringify({
      schemaVersion: '1.0.0', meta: { id: slug, name: '受控跳转校验', persona: '社区小白', readOnly: true },
      allowedSites: ['fixture-docs'],
      steps: [{ id: 'redirect', name: '跨范围重定向', action: 'goto', siteId: 'fixture-docs', path: '/out-of-scope' }],
    });
    const blocked = verify(await start({ ...runInput, mode: 'TRIAL', journeys: [
      { draft: { journeyId: journey.id, source: redirectSource, format: 'json', schemaVersion: '1.0.0' } },
    ] }), 202);
    const result = await waitRun(blocked.runIds[0], admin);
    assert.equal(result.status, 'FAILED');
    assert.equal(result.variants[0].reason, 'REDIRECT_DENIED');
    const slow = verify(await start({ ...runInput, mode: 'TRIAL', journeys: [
      { draft: { journeyId: journey.id, source: redirectSource.replace('/out-of-scope', '/slow-guide').replace('"path":',
        '"timeoutMs":1000,"maxRetries":1,"path":'), format: 'json', schemaVersion: '1.0.0' } },
    ] }), 202);
    const timedOut = await waitRun(slow.runIds[0], admin);
    assert.equal(timedOut.status, 'TIMED_OUT');
    assert.equal(timedOut.retryCount, 1);
    const timeouts = verify(await call('/runs/' + timedOut.id + '/variants/' + timedOut.variants[0].id + '/steps', { session: admin }), 200);
    assert.deepEqual(timeouts[0].attempts.map(({ status }) => status), ['TIMED_OUT', 'TIMED_OUT']);
  } finally {
    verify(await call(sitePath, { session: admin, method: 'PATCH', headers: { 'If-Match': updated.etag }, body: { allowedReadPaths: docs.allowedReadPaths } }), 200);
  }
});
