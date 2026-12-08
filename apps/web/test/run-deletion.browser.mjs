import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';

const web = new URL(process.env.W56_TEST_WEB_URL ?? 'http://127.0.0.1:5175');
assert.equal(web.hostname, '127.0.0.1');

test('administrator confirms task deletion, sees failures, and keeps active tasks protected', { timeout: 25000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(4000);
    const baseRun = { id: '12345678-1234-4234-8234-123456789abc', journeyName: '待删除的任务', environmentName: '测试环境',
      version: '1.0.0', trigger: 'MANUAL', mode: 'STANDARD', status: 'PASSED', quality: 'PASS',
      createdAt: '2026-12-02T02:00:00Z', startedAt: null, durationMs: 20,
      matrix: { browsers: ['chromium'], viewports: [{ id: 'desktop', width: 1440, height: 900 }], runnerArchitectures: ['x86_64'] },
      progress: { total: 1, passed: 1, warnings: 0, missingBaselines: 0, failed: 0, timedOut: 0, skipped: 0, cancelled: 0 } };
    const active = { ...baseRun, id: '22345678-1234-4234-8234-123456789abc', journeyName: '正在执行的任务', status: 'RUNNING' };
    let runs = [baseRun, active];
    let deleteCalls = 0;
    let fail = true;
    let admin = true;
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/v1/me') return route.fulfill({ json: { data: { id: 'admin', subject: 'admin', displayName: '测试管理员',
        csrfToken: 'test-csrf', roleIds: [], permissions: ['run:read', 'run:cancel', ...(admin ? ['rbac:write'] : [])] } } });
      if (path === '/api/v1/runs') return route.fulfill({ json: { data: runs, page: { nextCursor: null } } });
      if (path === '/api/v1/runs/' + baseRun.id && request.method() === 'DELETE') {
        deleteCalls++;
        assert.equal(request.headers()['x-csrf-token'], 'test-csrf');
        if (fail) return route.fulfill({ status: 409, json: { error: { code: 'RUN_REVIEW_PENDING', message: '任务结果正在归档，请稍后再删除' } } });
        runs = [active];
        return route.fulfill({ json: { data: { id: baseRun.id, deletedAt: new Date().toISOString() } } });
      }
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: '无测试数据' } } });
    });
    await page.goto(web.origin + '/?mode=live');
    await page.getByRole('button', { name: '任务调度与执行', exact: true }).click();
    const target = page.getByRole('row').filter({ hasText: baseRun.journeyName });
    const running = page.getByRole('row').filter({ hasText: active.journeyName });
    await target.getByRole('button', { name: '删除任务', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '删除执行任务', exact: true });
    await dialog.getByText(baseRun.id, { exact: true }).waitFor();
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(deleteCalls, 0);
    assert.equal(await running.getByRole('button', { name: '删除任务', exact: true }).isDisabled(), true);
    await target.getByRole('button', { name: '删除任务', exact: true }).click();
    await dialog.getByRole('button', { name: '确认删除', exact: true }).click();
    await dialog.locator('p[role="alert"]').getByText('任务结果正在归档，请稍后再删除').waitFor();
    assert.equal(await target.count(), 1);
    fail = false;
    await dialog.getByRole('button', { name: '确认删除', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
    await target.waitFor({ state: 'detached' });
    assert.equal(deleteCalls, 2);
    admin = false;
    await page.reload();
    await page.getByRole('button', { name: '任务调度与执行', exact: true }).click();
    await running.waitFor();
    assert.equal(await page.getByRole('button', { name: '删除任务', exact: true }).count(), 0);
  } finally { await browser.close(); }
});
