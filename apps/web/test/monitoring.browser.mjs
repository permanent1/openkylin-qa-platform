import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
const web = process.env.W78_TEST_WEB_URL;
test('admin configures, pauses and runs a monitor and follows its observation', { timeout: 65000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); page.setDefaultTimeout(15000);
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(web + '/'); await page.getByLabel('密码', { exact: true }).fill(process.env.DEV_ADMIN_PASSWORD);
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.getByRole('button', { name: '任务调度与执行', exact: true }).click();
    await page.getByRole('button', { name: '持续巡检与恢复', exact: true }).click();
    await page.getByRole('heading', { name: '持续巡检与故障恢复', exact: true }).waitFor();
    const data = async path => (await (await page.request.get(web + '/api/v1' + path)).json()).data;
    const env = (await data('/environments')).find(e => e.slug === 'community-fixtures');
    const journey = (await data('/journeys?limit=100')).find(j => j.slug.startsWith('community-') && j.currentVersionId);
    const name = '页面巡检 ' + randomUUID().slice(0, 8);
    await page.getByRole('button', { name: '新增巡检策略', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '新增持续巡检策略' });
    await dialog.getByLabel('策略名称').fill(name); await dialog.getByLabel('巡检环境').selectOption(env.id);
    await dialog.getByLabel('已发布旅程版本').selectOption(journey.currentVersionId);
    await dialog.getByLabel('巡检间隔（分钟）').fill('60'); await dialog.getByLabel('最大重试次数').fill('1');
    await dialog.getByRole('button', { name: '保存巡检策略', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
    let row = page.getByRole('table', { name: '持续巡检策略列表' }).getByRole('row').filter({ hasText: name });
    await row.getByText('每 60 分钟', { exact: false }).waitFor();
    await row.getByRole('switch', { name: /^暂停巡检策略/ }).click(); await row.getByText('已暂停', { exact: true }).waitFor();
    await row.getByRole('switch', { name: /^启用巡检策略/ }).click(); await row.getByText('已启用', { exact: true }).waitFor();
    await row.getByRole('button', { name: '编辑策略', exact: true }).click();
    const edit = page.getByRole('dialog', { name: '编辑持续巡检策略' });
    assert.equal(await edit.getByLabel('巡检环境').isDisabled(), true);
    await edit.getByLabel('策略名称').fill(name + '已编辑'); await edit.getByRole('button', { name: '保存巡检策略' }).click(); await edit.waitFor({ state: 'hidden' });
    row = page.getByRole('table', { name: '持续巡检策略列表' }).getByRole('row').filter({ hasText: name + '已编辑' });
    await row.getByRole('button', { name: '立即巡检', exact: true }).click();
    await page.getByRole('button', { name: '持续巡检与恢复', exact: true }).click();
    await row.getByText('可用', { exact: true }).waitFor({ timeout: 30000 });
    await row.getByRole('button', { name: '观测历史', exact: true }).click();
    const history = page.getByRole('dialog', { name: name + '已编辑 · 最近观测' });
    await history.getByRole('button', { name: /查看运行与节点证据/ }).waitFor();
    await history.getByRole('button', { name: '关闭弹窗' }).click();
    const event = page.getByRole('region', { name: '巡检故障事件' }).getByRole('button', { name: '查看事件详情' }).first();
    if (await event.count()) {
      await event.click(); await page.getByRole('dialog').getByRole('button', { name: /查看运行与节点证据/ }).first().waitFor();
      await page.getByRole('dialog').getByRole('button', { name: '关闭弹窗' }).click();
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
