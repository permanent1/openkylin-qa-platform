import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { chromium } from 'playwright';

const web = new URL(process.env.W78_TEST_WEB_URL ?? 'http://127.0.0.1:5183');
if (web.hostname !== '127.0.0.1') throw new Error('Use an isolated loopback deployment.');

test('configure a matrix task and manage a real Cron schedule from the browser', { timeout: 65000 }, async () => {
  const browser = await chromium.launch();
  const suffix = randomUUID().slice(0, 8);
  const name = '浏览器 W78 ' + suffix;
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(13000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(web.origin + '/?mode=live');
    await page.getByLabel('密码', { exact: true }).fill(process.env.DEV_ADMIN_PASSWORD ?? '123456');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    const tasks = page.getByRole('button', { name: '任务调度与执行', exact: true });
    await tasks.waitFor();
    async function get(path) {
      const response = await page.request.get(web.origin + '/api/v1' + path);
      assert.equal(response.status(), 200, await response.text());
      return (await response.json()).data;
    }
    const identity = await get('/me');
    const environment = (await get('/environments')).find(({ slug }) => slug === 'staging');
    const headers = { 'X-CSRF-Token': identity.csrfToken, Origin: web.origin };
    const slug = 'w78-ui-' + suffix;
    const persona = '社区小白';
    const created = await page.request.post(web.origin + '/api/v1/journeys', { headers, data: { name, slug, persona } });
    assert.equal(created.status(), 201, await created.text());
    const { data: journey } = await created.json();
    const published = await page.request.post(web.origin + '/api/v1/journeys/' + journey.id + '/versions', {
      headers: { ...headers, 'If-Match': '"r' + journey.revision + '"' },
      data: { format: 'json', version: '1.0.0', schemaVersion: '1.0.0', validationEnvironmentId: environment.id, source: JSON.stringify({
        schemaVersion: '1.0.0', meta: { id: slug, name, persona, readOnly: true },
        allowedSites: ['fixture-home'], steps: [{ id: 'home', action: 'goto', name: '浏览受控官网', siteId: 'fixture-home', path: '/' }],
      }) },
    });
    assert.equal(published.status(), 201, await published.text());
    const { data: version } = await published.json();
    await tasks.click();
    await page.getByRole('button', { name: '新建测试任务', exact: true }).click();
    const task = page.getByRole('dialog', { name: '新建测试任务', exact: true });
    await task.getByLabel('执行环境').selectOption(environment.id);
    await task.getByLabel('已发布旅程版本').selectOption(version.id);
    await task.getByLabel('自定义浏览器与视口').check();
    await task.getByLabel('Firefox', { exact: true }).check();
    await task.getByRole('button', { name: '触发任务' }).click();
    await task.waitFor({ state: 'hidden' });
    const detail = page.getByRole('region', { name: '节点详情' });
    const variant = detail.getByLabel('浏览器 / 视口');
    await variant.getByRole('option', { name: /Firefox.*告警/ }).waitFor({ state: 'attached' });
    await variant.selectOption({ label: 'Firefox · 1440×900 · 告警' });
    await detail.getByRole('button', { name: /浏览受控官网.*告警/ }).waitFor();
    await detail.getByText(/已重试 0 次/).waitFor();
    await page.getByRole('button', { name: '定时任务 Cron', exact: true }).click();
    await page.getByRole('button', { name: '新建定时策略', exact: true }).click();
    const schedule = page.getByRole('dialog', { name: '新建定时策略', exact: true });
    await schedule.getByLabel('策略名称').fill(name);
    await schedule.getByLabel('Cron 表达式').fill('0 3 * * *');
    await schedule.getByLabel('执行环境').selectOption(environment.id);
    await schedule.getByLabel('已发布旅程版本').selectOption(version.id);
    await schedule.getByRole('button', { name: '预览下次运行' }).click();
    const occurrences = schedule.getByRole('list', { name: '接下来三次运行' });
    await occurrences.waitFor();
    assert.equal(await occurrences.getByRole('listitem').count(), 3);
    await schedule.getByRole('button', { name: '保存策略' }).click();
    await schedule.waitFor({ state: 'hidden' });
    await page.route('**/api/v1/journeys/*/versions', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      await route.continue();
    });
    await page.getByRole('row').filter({ hasText: name }).getByRole('button', { name: '编辑', exact: true }).click();
    const edit = page.getByRole('dialog', { name: '编辑定时策略', exact: true });
    await edit.getByLabel('策略名称').fill(name + '（已编辑）');
    await edit.getByText('正在读取执行环境和旅程版本…', { exact: true }).waitFor();
    assert.equal(await edit.getByRole('button', { name: '保存策略' }).isDisabled(), true);
    await edit.getByRole('button', { name: '保存策略' }).click();
    await edit.waitFor({ state: 'hidden' });
    await page.unroute('**/api/v1/journeys/*/versions');
    const row = page.getByRole('row').filter({ hasText: name + '（已编辑）' });
    await row.getByRole('button', { name: '立即执行' }).click();
    await detail.locator('xpath=ancestor::tr/preceding-sibling::tr[1]').getByText(/定时调度 · 立即执行/).waitFor();
    await detail.getByRole('button', { name: /浏览受控官网.*告警/ }).waitFor();
    await page.getByRole('button', { name: '定时任务 Cron', exact: true }).click();
    await row.getByRole('button', { name: '编辑', exact: true }).click();
    await edit.getByRole('switch', { name: '启用定时策略', exact: true }).click();
    await edit.getByRole('button', { name: '保存策略' }).click();
    await row.getByText('已停用', { exact: true }).waitFor();
    assert.equal(await row.getByRole('button', { name: '立即执行' }).isDisabled(), true);
    await row.getByRole('switch').click();
    await row.getByText('已启用', { exact: true }).waitFor();
    assert.equal(await row.getByRole('switch').getAttribute('aria-checked'), 'true');
    await row.getByRole('button', { name: '查看最近运行', exact: true }).waitFor();
    assert.match(await row.getByRole('button', { name: '查看最近运行', exact: true }).getAttribute('class'), /border/);
    await page.route('**/api/v1/schedules/*', route => route.request().method() === 'PATCH' ? route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'REVISION_CONFLICT', message: '测试并发修改冲突' } }) }) : route.continue());
    await row.getByRole('switch').click();
    await page.getByRole('alert').filter({ hasText: '测试并发修改冲突' }).first().waitFor();
    assert.equal(await row.getByRole('switch').getAttribute('aria-checked'), 'true');
    await page.unroute('**/api/v1/schedules/*');
    await page.route('**/api/v1/me', async route => {
      const response = await route.fetch(); const body = await response.json();
      body.data.permissions = body.data.permissions.filter(permission => !['schedule:write','run:trigger'].includes(permission));
      await route.fulfill({ response, json: body });
    });
    await page.reload();
    await page.getByRole('button', { name: '任务调度与执行', exact: true }).click();
    await page.getByRole('button', { name: '定时任务 Cron', exact: true }).click();
    await row.getByRole('switch').waitFor();
    assert.equal(await row.getByRole('switch').isDisabled(), true);
    assert.equal(await row.getByRole('button', { name: '编辑', exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
