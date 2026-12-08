import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { chromium } from 'playwright';

const web = new URL(process.env.W1112_TEST_WEB_URL ?? 'http://127.0.0.1:5185');
assert.equal(web.hostname, '127.0.0.1');

test('admin configures and edits a rule and opens its real review and evidence', { timeout: 65000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const suffix = randomUUID().slice(0, 8);
    const repository = 'quality-fixture/browser-' + suffix;
    const expectedTitle = '浏览器验收规则 ' + suffix;
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(web.origin + '/?mode=live');
    await page.getByLabel('密码', { exact: true }).fill(process.env.DEV_ADMIN_PASSWORD ?? '123456');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.getByRole('button', { name: '任务调度与执行', exact: true }).click();
    await page.getByRole('button', { name: 'CI 质量门禁', exact: true }).click();
    await page.getByRole('button', { name: '配置门禁规则', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '配置门禁规则' });
    await dialog.getByLabel('规则名称').fill(expectedTitle);
    await dialog.getByLabel('仓库', { exact: true }).fill(repository);
    await dialog.getByRole('button', { name: '保存规则' }).click();
    await dialog.waitFor({ state: 'hidden' });
    const rule = page.getByRole('heading', { name: expectedTitle }).locator('../..');
    await rule.getByRole('button', { name: '编辑规则' }).click();
    const edit = page.getByRole('dialog', { name: '编辑门禁规则' });
    await edit.getByLabel('最大告警数').fill('100');
    await edit.getByRole('button', { name: '保存规则' }).click();
    await edit.waitFor({ state: 'hidden' });
    await rule.getByText(/v2/).waitFor();

    async function get(path) {
      const result = await page.request.get(web.origin + '/api/v1' + path);
      assert.equal(result.status(), 200, await result.text());
      return (await result.json()).data;
    }
    const me = await get('/me');
    const identity = { Origin: web.origin, 'X-CSRF-Token': me.csrfToken };
    async function post(path, data, headers = identity, expected = 201) {
      const result = await page.request.post(web.origin + '/api/v1' + path, { data, headers });
      assert.equal(result.status(), expected, await result.text());
      return (await result.json()).data;
    }
    const environmentId = (await get('/environments')).find(({ slug }) => slug === 'staging').id;
    const slug = 'ui-gate-' + suffix;
    const journey = await post('/journeys', { slug, name: slug, persona: '测试员' });
    const source = { schemaVersion: '1.0.0', meta: { id: slug, name: slug, persona: '测试员', readOnly: true }, allowedSites: ['fixture-home'],
      steps: [{ id: 'home', name: '查阅受控官网', action: 'goto', siteId: 'fixture-home', path: '/' }] };
    const version = await post('/journeys/' + journey.id + '/versions', { source: JSON.stringify(source), format: 'json',
      version: '1.0.0', schemaVersion: '1.0.0', validationEnvironmentId: environmentId },
    { ...identity, 'If-Match': '"r' + journey.revision + '"' });
    const token = await post('/tokens', { name: '浏览器验收', scopes: ['ci:trigger', 'run:read'], environmentIds: [environmentId], repository,
      expiresAt: new Date(Date.now() + 3600000).toISOString() });
    let batch;
    try {
      batch = await post('/run-batches', { trigger: 'CI', mode: 'STANDARD', environmentId, journeys: [{ journeyVersionId: version.id }],
        ci: { repository, commitSha: 'd'.repeat(40), ref: 'refs/pull/93/head', pullRequestNumber: 93 } },
      { Authorization: 'Bearer ' + token.secret, 'Idempotency-Key': randomUUID() }, 202);
    } finally { await post('/tokens/' + token.id + '/revoke', {}, identity, 200); }
    const filters = page.getByRole('region', { name: 'CI 评审记录' });
    await filters.getByLabel('仓库', { exact: true }).fill(repository);
    await filters.getByLabel('PR 编号').fill('93');
    await filters.getByRole('button', { name: '筛选评审' }).click();
    const match = filters.getByRole('row').filter({ hasText: repository });
    await match.getByRole('button', { name: '评审详情' }).click();
    const review = page.getByRole('dialog', { name: '评审详情' });
    await review.getByText(expectedTitle + ' · v2').waitFor();
    await review.getByText('告警数量', { exact: true }).waitFor();
    await review.getByRole('button', { name: batch.runIds[0] }).click();
    await page.getByRole('heading', { name: '全链路执行证据、视觉回归与无障碍分析' }).waitFor();
    await page.getByRole('img', { name: '当前采集截图' }).waitFor();
    assert.deepEqual(pageErrors, []);
  } finally { await browser.close(); }
});
