import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright';

const web = new URL(process.env.W1112_TEST_WEB_URL ?? 'http://127.0.0.1:5187');

test('published journey uses STANDARD mode and a single public browser and viewport', { timeout: 35000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    // Exercise public-mode controls using the isolated fixture environment; the backend still visits loopback only.
    await page.route(/\/api\/v1\/environments(?:\?.*)?$/, async route => {
      const response = await route.fetch();
      const payload = await response.json();
      payload.data = payload.data.map(env => env.slug === 'community-fixtures' ? { ...env, slug: 'community-public' } : env);
      await route.fulfill({ response, json: payload });
    });
    await page.goto(web.origin);
    await page.getByLabel('密码', { exact: true }).fill(process.env.DEV_ADMIN_PASSWORD ?? '123456');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.getByRole('button', { name: '用户旅程与 DSL', exact: true }).click();
    const { journeys } = JSON.parse(await readFile(new URL('../../../fixtures/community-journeys.json', import.meta.url), 'utf8'));
    await page.getByRole('searchbox', { name: '搜索旅程' }).fill(journeys[0].document.meta.id);
    await page.getByRole('table', { name: '用户旅程列表' }).getByRole('row').nth(1).click();
    const details = page.getByRole('region', { name: '旅程节点详情' });
    await details.getByText(/运行所选已发布版本/).waitFor();
    assert.equal(await details.getByLabel('临时异常重试').inputValue(), '2');
    await details.getByLabel('临时异常重试').selectOption('1');
    await details.getByRole('checkbox', { name: '自定义浏览器与视口' }).check();
    await details.getByRole('radio', { name: 'Firefox', exact: true }).check();
    await details.getByRole('radio', { name: '390×844', exact: true }).check();
    assert.equal(await details.locator('input[type=radio]:checked').count(), 2);
    const submitted = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/api/v1/run-batches'));
    await details.getByRole('button', { name: '试运行（Playwright）', exact: true }).click();
    const response = await submitted;
    assert.equal(response.status(), 202, await response.text());
    const body = response.request().postDataJSON();
    assert.equal(body.mode, 'STANDARD');
    assert.equal(body.trigger, 'MANUAL');
    assert.equal(body.runtimeOverrides.maxRetries, 1);
    assert.equal(body.journeys.length, 1);
    assert.ok(body.journeys[0].journeyVersionId);
    assert.deepEqual(body.matrix.browsers, ['firefox']);
    assert.equal(body.matrix.viewports.length, 1);
  } finally { await browser.close(); }
});
