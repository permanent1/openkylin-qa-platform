import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApp } from '../dist/app.js';
import { registerReportRoutes, renderReportHtml } from '../dist/quality/reports.js';

test('run report HTML escapes labels, includes audit summaries and links only to available evidence', () => {
  const artifact = (id, availability) => ({ id, kind: 'TRACE', availability, sizeBytes: 13, expiresAt: null, sha256: null });
  const report = {
    generatedAt: '2026-01-01T00:00:00Z',
    run: {
      id: 'run-id', journeyName: '<img src=x onerror=attack()>', status: 'PASSED', batchId: 'batch-id',
      version: '1.0.0', trigger: 'CI', environmentName: '验收 & 测试', environmentRevisionId: 'env-id',
      sourceSha256: 'source-digest', planHash: 'plan-digest', durationMs: 100, retryCount: 1, timeoutReason: null,
      createdAt: '2026-01-01T00:00:00Z', startedAt: '2026-01-01T00:00:00Z', finishedAt: '2026-01-01T00:00:01Z',
      executionOptions: { maxRetries: 1 },
    },
    quality: { status: 'WARN', warningCount: 1, categories: ['A11Y'] },
    gate: { id: 'review-id', status: 'WARN', ruleVersion: 2, summary: { message: '<script>attack()</script>' } },
    variants: [{
      browser: 'chromium', viewport: { id: 'desktop', width: 1440, height: 900 }, runnerArch: 'x86_64', status: 'PASSED',
      artifacts: [artifact('available-id', 'AVAILABLE'), artifact('expired-id', 'EXPIRED')],
      quality: { status: 'WARN', warningCount: 1, categories: ['A11Y'] },
      steps: [{
        position: 1, name: '打开 <首页>', status: 'PASSED', finalUrl: 'https://example.test/?a="quoted"', durationMs: 95, retryCount: 1,
        attempts: [{ attemptNo: 1, status: 'FAILED', durationMs: 40, errorCode: 'TIMEOUT' },
          { attemptNo: 2, status: 'PASSED', durationMs: 55 }],
      }],
    }],
  };
  const html = renderReportHtml(report, 'https://reports.example.test');
  assert.match(html, /&lt;img src=x onerror=attack\(\)&gt;/);
  assert.match(html, /验收 &amp; 测试/);
  assert.match(html, /&lt;script&gt;attack\(\)&lt;\/script&gt;/);
  assert.match(html, /&quot;quoted&quot;/);
  assert.doesNotMatch(html, /<script|<img/);
  assert.match(html, /https:\/\/reports\.example\.test\/api\/v1\/artifacts\/available-id\/content/);
  assert.doesNotMatch(html, /expired-id\/content/);
  assert.match(html, /计划哈希[\s\S]*plan-digest/);
  assert.match(html, /TIMEOUT/);
});

test('report transport permits only an execution token’s own run and omits protected evidence', async (t) => {
  const id = 'bb0b4f50-a3ff-412a-b2a8-44f52a10ee74';
  const another = 'adf172f9-4aa8-469b-bf64-6ec709674d5d';
  const tokenId = 'token-stage';
  const variantId = 'variant-chrome';
  const variant = { id: variantId, browser: 'chromium', runnerArch: 'x86_64', viewport: { width: 1440, height: 900 }, status: 'PASSED' };
  const run = { id, batchId: 'batch-stage', journeyName: '验收报告', status: 'PASSED', variants: [variant], durationMs: 120, executionOptions: {} };
  const db = {
    async connect() { return { query: this.query, release() {} }; },
    async query(statement, values) {
      if (['BEGIN', 'COMMIT', 'ROLLBACK', 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY'].includes(statement)) return { rows: [] };
      if (statement.includes('FROM execution_tokens')) return { rows: [{ id: tokenId, scopes: ['run:read'], environmentIds: [] }] };
      if (statement.includes('b.execution_token_id=$2')) return { rows: values[0] === id && values[1] === tokenId ? [{ id }] : [] };
      if (statement.includes('AS variants')) return { rows: [run] };
      if (statement.includes('FROM variant_quality')) return { rows: [{ variantId, status: 'WARN', warningCount: 1, categories: ['A11Y'] }] };
      if (statement.includes('FROM step_runs s JOIN run_variants')) {
        assert.doesNotMatch(statement, /final_url/);
        return { rows: [{ variantId, id: 'step-1', position: 1, key: 'step', name: '检查标题', status: 'PASSED', durationMs: 18, attempts: [] }] };
      }
      if (statement.includes('FROM gate_reviews')) return { rows: [{ id: 'review', status: 'WARN', ruleVersion: 1, summary: {} }] };
      assert.fail('Unexpected SQL for a token report: ' + statement);
    },
  };
  const available = async () => {};
  const app = await buildApp({ probes: { postgres: available, redis: available, minio: available } });
  t.after(() => app.close());
  registerReportRoutes(app, { database: db, localAuth: true });
  const reportPath = (runId, format) => '/api/v1/runs/' + runId + '/report?format=' + format;
  const headers = { authorization: 'Bearer okexec_' + 'a'.repeat(43) };
  assert.equal((await app.inject(reportPath(id, 'json'))).statusCode, 401);
  assert.equal((await app.inject({ url: reportPath(another, 'json'), headers })).statusCode, 404);
  const response = await app.inject({ url: reportPath(id, 'json'), headers });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.headers['cache-control'], 'private, no-store');
  assert.equal(response.headers['content-disposition'], 'attachment; filename="run-' + id + '.json"');
  const report = response.json().data;
  assert.equal(report.gate.status, 'WARN');
  assert.equal(report.quality.warningCount, 1);
  assert.equal(report.variants[0].steps[0].name, '检查标题');
  assert.equal(Object.hasOwn(report.variants[0], 'artifacts'), false);
  assert.equal(Object.hasOwn(report.variants[0].steps[0], 'evidence'), false);
  assert.equal(Object.hasOwn(report.variants[0].steps[0], 'finalUrl'), false);
});
