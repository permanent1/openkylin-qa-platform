import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const origin = new URL(process.env.W1112_TEST_API_URL ?? 'http://127.0.0.1:4320');
assert.equal(origin.hostname, '127.0.0.1');

test('dashboard endpoints and weekly export share one filtered execution model', async () => {
  const api = new URL('/api/v1/', origin);
  const response = await fetch(new URL('auth/login', api), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'viewer', password: process.env.DEV_VIEWER_PASSWORD ?? 'viewer-preview' }),
  });
  assert.equal(response.status, 204);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  async function request(path, status = 200) {
    const result = await fetch(new URL(path, api), { headers: { Cookie: cookie } });
    assert.equal(result.status, status, await result.clone().text());
    return result;
  }

  await request('dashboard?timeZone=Europe/Fake', 422);
  await request('dashboard?from=2026-05-01T00:00:00Z', 422);
  const now = Date.now();
  const filter = new URLSearchParams({
    from: new Date(now - 86400000).toISOString(), to: new Date(now + 1000).toISOString(),
    timeZone: 'Asia/Shanghai', granularity: 'hour',
  });
  const { data: dashboard } = await (await request('dashboard?' + filter)).json();
  assert.equal(dashboard.summary.sampleCount, dashboard.trend.reduce((total, point) => total + point.sampleCount, 0));
  assert.equal(dashboard.summary.passed, dashboard.trend.reduce((total, point) => total + point.passed, 0));
  for (const site of dashboard.sites) {
    assert.equal(site.availabilityRate, site.sampleCount ? Math.round(10000 * (site.sampleCount - site.failedCount) / site.sampleCount) / 100 : null);
    for (const value of [site.linkIssueCount, site.a11yIssueCount]) assert.ok(value === null || Number.isInteger(value) && value >= 0);
  }
  assert.ok(dashboard.trend.some((point) => point.sampleCount === 0 && point.passRate === null && point.avgDurationMs === null));
  const { data: summary } = await (await request('dashboard/summary?' + filter)).json();
  assert.deepEqual(summary, dashboard.summary);
  const week = await request('reports/quality?format=json&' + filter);
  assert.match(week.headers.get('content-disposition'), /^attachment/);
  const exported = await week.json();
  assert.deepEqual(exported.summary, summary);
  assert.deepEqual(exported.trend, dashboard.trend);
  assert.deepEqual(exported.sites, dashboard.sites);
  const narrowed = await (await request('dashboard?q=__w1112_no_such_run__&' + filter)).json();
  assert.equal(narrowed.data.summary.variantCount, 0);
  assert.ok(narrowed.data.trend.every(({ sampleCount }) => sampleCount === 0));
  assert.deepEqual(narrowed.data.summary.runsLast24h, { MANUAL: 0, SCHEDULE: 0, API: 0, CI: 0 });
  const fortnight = (await (await request('dashboard?period=14d')).json()).data;
  assert.equal(Date.parse(fortnight.filters.to) - Date.parse(fortnight.filters.from), 14 * 86400000);
  const recentSiteId = '00000000-0000-4000-8000-000000000000';
  const site = (await (await request('dashboard?recentSiteId=' + recentSiteId + '&' + filter)).json()).data;
  assert.deepEqual(site.recentRuns, []);
  assert.deepEqual(site.summary, dashboard.summary);
  assert.deepEqual(site.journeys, dashboard.journeys);
});

test('site health includes missing baselines across all relevant nodes and respects site-specific approvals', { timeout: 90000 }, async () => {
  let identity = {};
  async function request(path, body, status = 200) {
    const response = await fetch(new URL('/api/v1/' + path, origin), {
      method: body ? 'POST' : 'GET', headers: { ...identity, ...(body && { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }) },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, status, response.status !== status ? await response.text() : undefined);
    return response;
  }
  const get = async (path) => (await (await request(path)).json()).data;
  const post = async (path, body, status = 201) => (await (await request(path, body, status)).json()).data;
  const login = await request('auth/login', { username: 'admin', password: process.env.DEV_ADMIN_PASSWORD ?? '123456' }, 204);
  identity.Cookie = login.headers.get('set-cookie').split(';')[0];
  identity['X-CSRF-Token'] = (await get('me')).csrfToken;
  const sites = await get('sites');
  const home = sites.find(({ slug }) => slug === 'fixture-home');
  const docs = sites.find(({ slug }) => slug === 'fixture-docs');
  const env = (await get('environments')).find(({ slug }) => slug === 'staging');
  const slug = 'matrix-health-' + randomUUID().slice(0, 8);
  const journey = await post('journeys', { slug, name: slug, persona: '开发者' });
  const steps = [home, docs].flatMap((site, index) => [
    { id: 'open-' + index, name: '访问平台', siteId: site.slug, action: 'goto', path: '/' },
    { id: 'title-' + index, name: '核对标题', siteId: site.slug, action: 'assertTitle', expectedText: '受控', match: 'contains' },
  ]);
  const source = JSON.stringify({ schemaVersion: '1.0.0', meta: { id: slug, name: slug, persona: '开发者', readOnly: true },
    allowedSites: [home.slug, docs.slug], steps });
  const batch = await post('run-batches', { trigger: 'MANUAL', mode: 'TRIAL', environmentId: env.id,
    journeys: [{ draft: { journeyId: journey.id, source, format: 'json', schemaVersion: '1.0.0' } }],
    matrix: { browsers: ['chromium'], viewports: [{ id: 'desktop', width: 1440, height: 900 }] } }, 202);
  let run;
  for (let attempt = 0; attempt < 120; attempt++) {
    run = await get('runs/' + batch.runIds[0]);
    if (run.finishedAt) break;
    await sleep(250);
  }
  assert.equal(run.status, 'PASSED', JSON.stringify(run));
  const path = 'runs/' + run.id + '/variants/' + run.variants[0].id + '/steps';
  const nodes = await get(path);
  const approvals = [];
  for (const node of nodes) {
    const detail = await get(path + '/' + node.id);
    const evidence = detail.evidence.at(-1);
    assert.equal(evidence.visual.status, 'NO_BASELINE');
    assert.ok(evidence.rules.every(({ status }) => !['WARN', 'FAIL'].includes(status)), JSON.stringify(evidence.rules));
    approvals.push(evidence.artifacts.find(({ kind }) => kind === 'SCREENSHOT_CURRENT').id);
  }
  const snapshot = () => get('dashboard?q=' + slug);
  let dashboard = await snapshot();
  for (const site of [home, docs]) {
    const actual = dashboard.sites.find(({ id }) => id === site.id);
    assert.equal(actual.status, 'DEGRADED');
    assert.equal(actual.warningCount, 2);
    assert.equal(actual.failedCount, 0);
  }
  async function approve(index) {
    const candidate = await post('baselines/candidates', { artifactId: approvals[index] });
    await post('baselines/' + candidate.id + '/approve', { reason: '隔离测试的已确认截图' }, 200);
  }
  // The final node passing review must not hide an earlier warning on the same site.
  await approve(3);
  assert.equal((await snapshot()).sites.find(({ id }) => id === docs.id).status, 'DEGRADED');
  await approve(0);
  await approve(1);
  dashboard = await snapshot();
  assert.equal(dashboard.sites.find(({ id }) => id === home.id).status, 'HEALTHY');
  assert.equal(dashboard.sites.find(({ id }) => id === docs.id).status, 'DEGRADED');
  assert.equal(dashboard.summary.passRate, 0);
  await approve(2);
  dashboard = await snapshot();
  assert.equal(dashboard.sites.find(({ id }) => id === docs.id).status, 'HEALTHY');
  assert.equal(dashboard.summary.passRate, 100);
  assert.equal(dashboard.sites.find(({ id }) => id === docs.id).warningCount, 0);
});
