import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';

const origin = new URL(process.env.W1112_TEST_API_URL ?? 'http://127.0.0.1:4320');
assert.equal(origin.hostname, '127.0.0.1');

test('CI job polls WARN, BLOCK and PASS with immutable policies, reports and scoped access', { timeout: 110000 }, async (context) => {
  async function request(path, { identity, method = 'GET', body, headers = {}, expected = 200 } = {}) {
    const result = await fetch(new URL(path.startsWith('/api/v1') ? path : '/api/v1' + path, origin), {
      method, headers: { ...identity, ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    assert.equal(result.status, expected, result.status !== expected ? await result.text() : undefined);
    return expected === 204 ? result : (await result.json());
  }
  async function login(username, password) {
    const result = await request('/auth/login', { method: 'POST', body: { username, password }, expected: 204 });
    const Cookie = result.headers.get('set-cookie').split(';')[0];
    const { data } = await request('/me', { identity: { Cookie } });
    return { Cookie, 'X-CSRF-Token': data.csrfToken };
  }
  const identity = await login('admin', process.env.DEV_ADMIN_PASSWORD ?? '123456');
  const viewer = await login('viewer', process.env.DEV_VIEWER_PASSWORD ?? 'viewer-preview');
  const get = async (path, as = identity) => (await request(path, { identity: as })).data;
  const write = async (path, body, { method = 'POST', expected = 201, headers = {}, as = identity } = {}) =>
    (await request(path, { method, body, identity: as, headers, expected })).data;
  const environmentId = (await get('/environments')).find(({ slug }) => slug === 'staging').id;
  const tag = randomUUID().slice(0, 8);
  const repository = 'quality-fixture/pr-' + tag;
  const slug = 'w1112-gate-' + tag;
  const journey = await write('/journeys', { slug, name: '门禁验收 ' + tag, persona: '测试员' });
  const source = {
    schemaVersion: '1.0.0', meta: { id: slug, name: journey.name, persona: journey.persona, readOnly: true }, allowedSites: ['fixture-home'],
    steps: [{ id: 'home', name: '受控官网', action: 'goto', siteId: 'fixture-home', path: '/' }],
  };
  const version = await write('/journeys/' + journey.id + '/versions', {
    source: JSON.stringify(source), format: 'json', version: '1.0.0', schemaVersion: '1.0.0', validationEnvironmentId: environmentId,
  }, { headers: { 'If-Match': '"r' + journey.revision + '"' } });
  const ruleData = { repository, name: '仓库门禁', enabled: true, requiredJourneyIds: [journey.id], requiredChecks: ['DOM'],
    maxWarningCount: 20, maxDurationMs: 60000, requireApprovedVisualBaseline: false };
  await write('/gate-rules', ruleData, { as: viewer, expected: 403 });
  const rule = await write('/gate-rules', ruleData);
  assert.equal(rule.version, 1);
  const tokenPayload = { name: '本地门禁验收', scopes: ['ci:trigger', 'run:read'], environmentIds: [environmentId], repository,
    expiresAt: new Date(Date.now() + 3600000).toISOString() };
  const token = await write('/tokens', tokenPayload);
  const anotherRepo = await write('/tokens', { ...tokenPayload, repository: 'quality-fixture/another-' + tag });
  context.after(async () => {
    for (const item of [anotherRepo, token]) await write('/tokens/' + item.id + '/revoke', {}, { expected: 200 });
  });
  const bearer = { Authorization: 'Bearer ' + token.secret };
  const base = { trigger: 'CI', mode: 'STANDARD', environmentId, journeys: [{ journeyVersionId: version.id }] };
  const pr = { ...base, ci: { repository, commitSha: 'a'.repeat(40), ref: 'refs/pull/12/head', pullRequestNumber: 12, gateRuleId: rule.id } };
  const release = { ...base, ci: { repository, commitSha: 'b'.repeat(40), ref: 'refs/tags/v1.0.0' } };
  const submit = (body, key = randomUUID()) => write('/run-batches', body, {
    as: bearer, expected: 202, headers: { 'Idempotency-Key': key },
  });
  async function poll(batch) {
    for (let retry = 0; retry < 100; retry++) {
      const latest = await get(batch.statusUrl, bearer);
      if (latest.gate.status !== 'PENDING') return { latest, review: await get(latest.gate.reviewUrl, bearer) };
      await sleep(350);
    }
    assert.fail('CI evaluation did not reach a terminal status');
  }
  const key = randomUUID();
  const first = await submit(pr, key);
  assert.equal(first.gate.ruleVersion, 1);
  assert.equal((await submit(pr, key)).batchId, first.batchId);
  const rulePath = '/gate-rules/' + rule.id;
  const revision = await write(rulePath, { maxWarningCount: 0 }, { method: 'PATCH', expected: 200, headers: { 'If-Match': '"r1"' } });
  assert.equal(revision.version, 2);
  await write(rulePath, { maxWarningCount: 4 }, { method: 'PATCH', expected: 412, headers: { 'If-Match': '"r1"' } });
  const warning = await poll(first);
  assert.equal(warning.review.status, 'WARN');
  assert.equal(warning.review.ruleVersion, 1);
  assert.equal(warning.review.rule.maxWarningCount, 20);
  const unrelatedBearer = { Authorization: 'Bearer ' + anotherRepo.secret };
  await request(warning.latest.gate.reviewUrl, { identity: unrelatedBearer, expected: 404 });
  await request('/runs/' + first.runIds[0] + '/report?format=json', { identity: unrelatedBearer, expected: 404 });
  assert.ok((await get('/gate-reviews?repository=' + encodeURIComponent(repository) + '&pullRequestNumber=12', viewer))
    .some(({ id, status }) => id === warning.review.id && status === 'WARN'));

  const releaseKey = randomUUID();
  const blocked = await poll(await submit(release, releaseKey));
  assert.equal(blocked.review.status, 'BLOCK');
  assert.equal(blocked.review.ruleVersion, 2);
  assert.ok(blocked.review.summary.checks.some(({ code, status }) => code === 'WARNING_LIMIT' && status === 'BLOCK'));
  assert.equal((await get('/runs/' + blocked.latest.runIds[0] + '/report?format=json', bearer)).gate.status, 'BLOCK');
  const completed = await get('/runs/' + warning.latest.runIds[0]);
  await sleep(30);
  const cancelledAgain = await write('/runs/' + completed.id + '/cancel', {}, { expected: 200 });
  assert.equal(cancelledAgain.durationMs, completed.durationMs);
  assert.equal(cancelledAgain.status, 'PASSED');
  const steps = '/runs/' + completed.id + '/variants/' + completed.variants[0].id + '/steps';
  const [step] = await get(steps);
  const evidence = (await get(steps + '/' + step.id)).evidence[0];
  const screenshot = evidence.artifacts.find(({ kind }) => kind === 'SCREENSHOT_CURRENT');
  const candidate = await write('/baselines/candidates', { artifactId: screenshot.id });
  await write('/baselines/' + candidate.id + '/approve', { reason: '验证门禁通过场景' }, { expected: 200 });

  const temp = await mkdtemp(join(tmpdir(), 'openkylin-ci-'));
  context.after(() => rm(temp, { recursive: true, force: true }));
  const manifest = join(temp, 'run.json');
  async function cli(payload, idempotencyKey) {
    await writeFile(manifest, JSON.stringify(payload));
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['scripts/ci-quality-gate.mjs', manifest], {
        env: { ...process.env, OPENKYLIN_API_URL: origin.origin, OPENKYLIN_CI_TOKEN: token.secret,
          OPENKYLIN_CI_TIMEOUT_MS: '30000', OPENKYLIN_CI_IDEMPOTENCY_KEY: idempotencyKey },
      });
      let output = '';
      let errors = '';
      child.stdout.on('data', (chunk) => { output += chunk; });
      child.stderr.on('data', (chunk) => { errors += chunk; });
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output, errors }));
    });
  }
  const warn = await cli(pr, key);
  assert.equal(warn.code, 0, warn.errors);
  assert.equal(JSON.parse(warn.output).gate, 'WARN');
  const block = await cli(release, releaseKey);
  assert.equal(block.code, 1, block.errors);
  assert.equal(JSON.parse(block.output).gate, 'BLOCK');
  const execution = await cli({ ...release, ci: { ...release.ci, commitSha: 'c'.repeat(40), ref: 'refs/tags/v1.1.0' } }, randomUUID());
  assert.equal(execution.code, 0, execution.errors);
  const result = JSON.parse(execution.output);
  assert.equal(result.gate, 'PASS');
  assert.equal(result.ruleVersion, 2);
  assert.ok(result.reports[0].url.endsWith('/report?format=json'));
  assert.equal((await get('/gate-reviews/' + warning.review.id)).status, 'WARN');
});
