import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';

const base = new URL(process.env.W910_TEST_API_URL ?? 'http://127.0.0.1:4319');
assert.equal(base.hostname, '127.0.0.1');

test('captures evidence for a real run and preserves its comparison after approval', { timeout: 90000 }, async (context) => {
  async function request(path, { identity, method = 'GET', body, headers = {}, raw = false, status = 200 } = {}) {
    const response = await fetch(new URL('/api/v1' + path, base), {
      method, headers: { ...identity, ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, status, response.status !== status ? await response.text() : undefined);
    return raw ? response : response.status === 204 ? undefined : (await response.json()).data;
  }
  async function signIn(username, password) {
    const session = await request('/auth/login', { method: 'POST', body: { username, password }, raw: true, status: 204 });
    const Cookie = session.headers.get('set-cookie').split(';')[0];
    const who = await request('/me', { identity: { Cookie } });
    return { Cookie, 'X-CSRF-Token': who.csrfToken };
  }
  const identity = await signIn('admin', process.env.DEV_ADMIN_PASSWORD ?? '123456');
  const viewer = await signIn('viewer', process.env.DEV_VIEWER_PASSWORD ?? 'viewer-preview');
  const get = (path) => request(path, { identity });
  const post = (path, body, status = 201, headers = {}) => request(path, { identity, method: 'POST', body, status, headers });
  const staging = (await get('/environments')).find((item) => item.slug === 'staging');
  const [docs] = await get('/sites?q=fixture-docs');
  if (!['/missing', '/slow-guide'].every((path) => docs.allowedReadPaths.includes(path))) {
    const updated = await request('/sites/' + docs.id, {
      identity, method: 'PATCH', headers: { 'If-Match': '"r' + docs.revision + '"' },
      body: { allowedReadPaths: [...new Set([...docs.allowedReadPaths, '/missing', '/slow-guide'])] },
    });
    context.after(() => request('/sites/' + docs.id, {
      identity, method: 'PATCH', headers: { 'If-Match': '"r' + updated.revision + '"' }, body: { allowedReadPaths: docs.allowedReadPaths },
    }));
  }
  const slug = 'evidence-' + randomUUID().slice(0, 8);
  const journey = await post('/journeys', { slug, name: 'W9–W10 证据验收', persona: '社区小白' });
  const source = JSON.stringify({
    schemaVersion: '1.0.0', meta: { id: slug, name: journey.name, persona: journey.persona, readOnly: true },
    allowedSites: ['fixture-docs'], steps: [
      { id: 'open', name: '打开指南', action: 'goto', siteId: 'fixture-docs', path: '/guide' },
      { id: 'verify', name: '核查标题', action: 'assertVisible', siteId: 'fixture-docs', locator: { role: 'heading', name: '安装指南' } },
    ],
  });
  const version = await post('/journeys/' + journey.id + '/versions', {
    source, format: 'json', version: '1.0.0', schemaVersion: '1.0.0', validationEnvironmentId: staging.id,
  }, 201, { 'If-Match': '"r' + journey.revision + '"' });
  const firstMatrix = { browsers: ['chromium', 'firefox', 'webkit'], viewports: [{ id: 'mobile', width: 390, height: 844 }] };
  async function run(matrix, expected = 'PASSED', draft) {
    const batch = await post('/run-batches', { trigger: 'MANUAL', mode: draft ? 'TRIAL' : 'STANDARD', environmentId: staging.id,
      journeys: draft ? [{ draft }] : [{ journeyVersionId: version.id }], matrix }, 202, { 'Idempotency-Key': randomUUID() });
    const path = '/runs/' + batch.runIds[0];
    for (let count = 0; count < 100; count++) {
      const result = await get(path);
      if (result.finishedAt) {
        assert.equal(result.status, expected, JSON.stringify(result));
        return { path, result };
      }
      await sleep(350);
    }
    assert.fail('Run did not reach a terminal state');
  }
  const first = await run(firstMatrix);
  let evidencePath;
  let candidate;
  for (const variant of first.result.variants) {
    const stepsPath = first.path + '/variants/' + variant.id + '/steps';
    const [step] = await get(stepsPath);
    const captured = await get(stepsPath + '/' + step.id);
    const fullPage = captured.evidence.at(-1).artifacts.find(a => a.kind === 'SCREENSHOT_FULL');
    assert.equal(fullPage?.availability, 'AVAILABLE');
    await request('/artifacts/' + fullPage.id + '/content', { status: 401 });
    const imageResponse = await request('/artifacts/' + fullPage.id + '/content', { identity, raw: true });
    assert.equal(imageResponse.status, 200);
    const detailPath = stepsPath + '/' + step.id;
    const detail = await get(detailPath);
    assert.ok(detail.evidence?.length, 'A recorded attempt should expose evidence');
    const [evidence] = detail.evidence;
    assert.equal(evidence.visual.status, 'NO_BASELINE');
    assert.ok(evidence.rules.some(({ rule, status }) => rule === 'A11Y' && status !== 'NOT_CAPTURED'));
    assert.ok(evidence.rules.some(({ rule, findings }) => rule === 'LINK' && findings.some(({ code }) => code === 'HTTP_404')));
    assert.ok(evidence.rules.some(({ rule, status }) => rule === 'DOM' && status === 'PASS'));
    const byKind = (kind) => evidence.artifacts.find((artifact) => artifact.kind === kind);
    const screenshot = byKind('SCREENSHOT_CURRENT');
    const dom = byKind('DOM');
    assert.ok(screenshot?.id && dom?.id);
    for (const artifact of [screenshot, dom]) {
      assert.equal(artifact.availability, 'AVAILABLE');
      await request('/artifacts/' + artifact.id + '/content', { status: 401 });
    }
    const image = await request('/artifacts/' + screenshot.id + '/content', { identity: viewer, raw: true });
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.match(image.headers.get('cache-control'),/private/);
    assert.ok(image.headers.get('etag'));
    const cached = await request('/artifacts/' + screenshot.id + '/content', {identity:viewer,headers:{'If-None-Match':image.headers.get('etag')},raw:true,status:304});
    assert.equal((await cached.arrayBuffer()).byteLength,0);
    await request('/artifacts/' + screenshot.id + '/content', {headers:{'If-None-Match':image.headers.get('etag')},status:401});
    const html = await request('/artifacts/' + dom.id + '/content', { identity: viewer, raw: true });
    assert.match(html.headers.get('content-type'), /^text\/plain/);
    assert.match(await html.text(), /安装指南/);
    const trace = variant.artifacts.find(({ kind }) => kind === 'TRACE');
    const zip = await request('/artifacts/' + trace.id + '/content', { identity: viewer, raw: true });
    assert.equal(Buffer.from(await zip.arrayBuffer()).subarray(0, 2).toString(), 'PK');
    const network = await get(detailPath + '/network?attempt=1');
    assert.ok(network.some(({ method, status }) => method === 'GET' && status === 200));
    assert.ok(network.some(({ method, status }) => method === 'HEAD' && status === 404));
    assert.ok(Array.isArray(await get(detailPath + '/console?attempt=1')));
    if (variant.browser === 'chromium') {
      evidencePath = detailPath;
      const body = { artifactId: screenshot.id };
      await request('/baselines/candidates', { method: 'POST', identity: viewer, body, status: 403 });
      candidate = await post('/baselines/candidates', body);
      assert.equal(candidate.status, 'CANDIDATE');
      assert.equal((await post('/baselines/' + candidate.id + '/approve', { reason: '确认测试截图' }, 200)).status, 'APPROVED');
    }
  }
  assert.equal((await get(evidencePath)).evidence[0].visual.status, 'NO_BASELINE');
  const next = await run({ ...firstMatrix, browsers: ['chromium'] });
  const nextPath = next.path + '/variants/' + next.result.variants[0].id + '/steps';
  const [step] = await get(nextPath);
  const [comparison] = (await get(nextPath + '/' + step.id)).evidence;
  assert.equal(comparison.visual.baselineId, candidate.id);
  assert.equal(comparison.visual.status, 'MATCH');
  assert.equal(comparison.visual.differenceBps, 0);
  assert.ok(comparison.artifacts.some((artifact) => artifact.kind === 'SCREENSHOT_DIFF' && artifact.availability === 'AVAILABLE'));
  assert.ok(comparison.artifacts.some((artifact) => artifact.kind === 'DOM_DIFF' && artifact.availability === 'AVAILABLE'));
  await post('/baselines/candidates', { artifactId: comparison.artifacts.find(({ kind }) => kind === 'SCREENSHOT_CURRENT').id }, 409);
  const history = await get('/baselines?artifactId=' + candidate.artifactId);
  assert.equal(history.find(({ id }) => id === candidate.id).status, 'APPROVED');
  assert.equal((await get(nextPath + '/' + step.id)).evidence[0].visual.baselineId, candidate.id);
  const revised = await run({ ...firstMatrix, browsers: ['chromium'] });
  const revisedStepsPath = revised.path + '/variants/' + revised.result.variants[0].id + '/steps';
  const [revisedStep] = await get(revisedStepsPath);
  assert.equal((await get(revisedStepsPath + '/' + revisedStep.id)).evidence[0].visual.baselineId, candidate.id);

  const trial = JSON.parse(source);
  trial.steps = [{ id: 'slow', name: '超时节点', siteId: 'fixture-docs', action: 'goto', path: '/slow-guide', timeoutMs: 1000, maxRetries: 1 }];
  const retried = await run({ ...firstMatrix, browsers: ['chromium'] }, 'TIMED_OUT', {
    journeyId: journey.id, format: 'json', source: JSON.stringify(trial), schemaVersion: '1.0.0',
  });
  const retryPath = retried.path + '/variants/' + retried.result.variants[0].id + '/steps';
  const [failed] = await get(retryPath);
  const failures = await get(retryPath + '/' + failed.id);
  assert.deepEqual(failures.attempts.map(({ status }) => status), ['TIMED_OUT', 'TIMED_OUT']);
  assert.deepEqual(failures.evidence.map(({ attemptNo, visual }) => [attemptNo, visual.status]), [[1, 'NOT_CAPTURED'], [2, 'NOT_CAPTURED']]);
  assert.notEqual(failures.evidence[0].artifacts.find(({ kind }) => kind === 'NETWORK').id,
    failures.evidence[1].artifacts.find(({ kind }) => kind === 'NETWORK').id);
});
