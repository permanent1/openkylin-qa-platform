import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { publicCommunityPaths, publicCommunitySites } from '@openkylin/contracts';

const base = new URL(process.env.W1112_TEST_API_URL ?? 'http://127.0.0.1:4331');
assert.equal(base.hostname, '127.0.0.1');
const publicRun = process.env.W1316_COMMUNITY_PROFILE === 'public';
const fullMatrix = process.env.W1316_MATRIX === 'full' && !publicRun;
const profileFile = publicRun ? 'community-public.json' : 'community-journeys.json';
const matrix = {
  browsers: fullMatrix ? ['chromium', 'firefox', 'webkit'] : ['chromium'],
  viewports: [{ id: 'desktop', width: 1440, height: 900 },
    ...(fullMatrix ? [{ id: 'mobile', width: 390, height: 844 }] : [])],
  runnerArch: process.env.W1316_RUNNER_ARCH ?? 'x86_64',
};
const finalStates = new Set(['PASSED', 'FAILED', 'TIMED_OUT', 'CANCELLED']);

test((publicRun ? 'public' : 'controlled') + ' community journeys match the published sources and capture evidence',
  { timeout: 360_000 }, async () => {
    const { journeys } = JSON.parse(await readFile(new URL('../../../fixtures/' + profileFile, import.meta.url), 'utf8'));
    let identity = {};
    async function request(path, body, expectedStatus = 200, extraHeaders = {}) {
      const response = await fetch(new URL('/api/v1' + path, base), {
        headers: body === undefined ? identity : { ...identity, ...extraHeaders, 'Content-Type': 'application/json' },
        method: body === undefined ? 'GET' : 'POST',
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(10000),
      });
      assert.equal(response.status, expectedStatus, response.status !== expectedStatus ? await response.text() : undefined);
      return response;
    }
    const get = async (path) => (await (await request(path)).json()).data;
    const login = await request('/auth/login', { username: 'admin', password: process.env.DEV_ADMIN_PASSWORD ?? '123456' }, 204);
    const sessionCookie = login.headers.get('set-cookie');
    assert.ok(sessionCookie);
    identity = { Cookie: sessionCookie.split(';')[0] };
    identity['X-CSRF-Token'] = (await get('/me')).csrfToken;

    const environment = (await get('/environments?limit=100')).find(({ slug }) => slug === (publicRun ? 'community-public' : 'community-fixtures'));
    assert.ok(environment?.enabled, 'Publish the selected community profile first');
    const published = await get('/journeys?limit=100&q=' + (publicRun ? 'public-' : 'community-'));
    const planned = await Promise.all(journeys.map(async (entry) => {
      const journey = published.find(({ slug }) => slug === entry.document.meta.id);
      assert.ok(journey?.currentVersionId, entry.id);
      const version = await get('/journeys/' + journey.id + '/versions/' + journey.currentVersionId);
      assert.equal(version.version, entry.version);
      assert.equal(version.sourceSha256, createHash('sha256').update(JSON.stringify(entry.document, null, 2)).digest('hex'));
      return { ...entry, journeyId: journey.id, journeyVersionId: version.id, sourceSha256: version.sourceSha256 };
    }));
    if (publicRun) {
      const template = { environmentId: environment.id, journeys: [{ journeyVersionId: planned[0].journeyVersionId }] };
      const headers = { 'Idempotency-Key': randomUUID() };
      const matrixDenied = await request('/run-batches', {
        ...template, trigger: 'MANUAL', mode: 'STANDARD', matrix: { ...matrix, browsers: ['chromium', 'firefox'] },
      }, 422, headers);
      assert.equal((await matrixDenied.json()).error.code, 'COMMUNITY_PUBLIC_SINGLE_ONLY');
      await request('/schedules', {
        name: '公开旅程调度限制验证', cron: '0 3 * * *', timeZone: 'Asia/Shanghai', enabled: false, template,
      }, 201);
    }
    const results = [];
    const chunkSize = publicRun ? 1 : fullMatrix ? 3 : 5;
    for (let offset = 0; offset < planned.length; offset += chunkSize) {
      const group = planned.slice(offset, offset + chunkSize);
      const created = await request('/run-batches', {
        trigger: 'MANUAL', mode: 'STANDARD', environmentId: environment.id, matrix,
        journeys: group.map(({ journeyVersionId }) => ({ journeyVersionId })),
      }, 202, { 'Idempotency-Key': randomUUID() });
      const { data: batch } = await created.json();
      const batchResults = await Promise.all(batch.runIds.map(async (runId) => {
        const runPath = '/runs/' + runId;
        let run;
        for (let count = 0; count < 150; count++) {
          run = await get(runPath);
          if (finalStates.has(run.status)) break;
          await sleep(800);
        }
        const entry = group.find(({ journeyId }) => journeyId === run.journeyId);
        assert.equal(run.journeyVersionId, entry.journeyVersionId);
        assert.equal(run.variants.length, matrix.browsers.length * matrix.viewports.length);
        const variants = await Promise.all(run.variants.map(async (variant) => {
          const stepsPath = runPath + '/variants/' + variant.id + '/steps';
          const records = await get(stepsPath);
          const steps = records.map(({ step, status, finalUrl, reason }) => ({ id: step.id, status, finalUrl, reason }));
          assert.deepEqual(steps.map(({ id }) => id), entry.document.steps.map(({ id }) => id));
          for (const step of steps.filter(({ status }) => status === 'PASSED')) {
            const url = new URL(step.finalUrl);
            if (publicRun) {
              const site = Object.keys(publicCommunitySites).find((key) =>
                publicCommunityPaths(key, url.origin).includes(url.pathname));
              assert.ok(site && publicCommunityPaths(site, url.origin).includes(url.pathname), url.href);
            } else assert.equal(url.hostname, '127.0.0.1');
          }
          const detail = await get(stepsPath + '/' + records.at(-1).id);
          const screenshot = detail.evidence?.at(-1)?.artifacts.find(({ kind, availability }) =>
            kind === 'SCREENSHOT_CURRENT' && availability === 'AVAILABLE');
          const trace = variant.artifacts?.find(({ kind, availability }) => kind === 'TRACE' && availability === 'AVAILABLE');
          return { id: variant.id, browser: variant.browser, viewport: variant.viewport, arch: variant.runnerArch,
            status: variant.status, reason: variant.reason, steps, screenshotId: screenshot?.id ?? null, traceId: trace?.id ?? null };
        }));
        return { id: entry.id, slug: entry.document.meta.id, version: run.version, sourceSha256: entry.sourceSha256,
          runId, status: run.status, quality: run.quality, report: '/api/v1' + runPath + '/report?format=json', variants, facilities: entry.facilities };
      }));
      results.push(...batchResults);
      for (const result of batchResults) {
        console.log(result.id + ' ' + result.status + ' ' + result.runId + ' (' + result.variants.length + ' variants)');
      }
    }
    if (process.env.W1316_RESULT_DIR) {
      await mkdir(process.env.W1316_RESULT_DIR, { recursive: true });
      await writeFile(join(process.env.W1316_RESULT_DIR, publicRun ? 'community-public.json' : 'community-controlled.json'),
        JSON.stringify({ verifiedAt: new Date().toISOString(), matrix, results }, null, 2) + '\n');
    }
    for (const run of results) {
      assert.equal(run.status, 'PASSED', JSON.stringify(run));
      for (const variant of run.variants) {
        assert.ok(variant.steps.every(({ status }) => status === 'PASSED'), JSON.stringify(variant));
        assert.ok(variant.screenshotId && variant.traceId, 'Missing screenshot or Trace: ' + variant.id);
      }
    }
    assert.equal(new Set(results.flatMap(({ variants }) => variants.flatMap(({ steps }) => steps.map(({ id }) => id)))).size,
      journeys.reduce((count, entry) => count + entry.document.steps.length, 0));
    if (publicRun) assert.ok(new Set(results.flatMap(({ facilities }) => facilities)).size >= 6);
  });
