import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

const web = new URL(process.env.W56_TEST_WEB_URL ?? 'http://127.0.0.1:5173');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(web.hostname)) throw new Error('Use an isolated loopback deployment.');
const output = process.env.W56_SCREENSHOT_DIR;
const slug = 'web-journey-' + randomUUID().slice(0, 8);
const name = '浏览器编排 ' + slug;

test('edit, diagnose, publish, run and reopen the original version in the browser', { timeout: 95000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(web.origin + '/?mode=live');
    await page.getByLabel('密码', { exact: true }).fill(process.env.DEV_ADMIN_PASSWORD ?? '123456');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.getByRole('button', { name: '用户旅程与 DSL', exact: true }).click();
    await page.getByRole('heading', { name: '用户旅程与 DSL 工作台' }).waitFor();
    const roles = page.getByRole('group', { name: '按目标角色筛选' });
    for (const role of ['社区小白', '社区爱好者', '开发者', '企业成员', '高校成员']) {
      await roles.getByRole('button', { name: new RegExp('^' + role) }).waitFor();
    }
    await page.getByRole('button', { name: '新建用户旅程', exact: true }).click();
    await page.getByRole('heading', { name: '新建用户旅程', exact: true }).waitFor();
    await page.getByLabel('旅程名称', { exact: true }).fill(name);
    await page.getByLabel('旅程标识', { exact: true }).fill(slug);
    await page.getByRole('combobox', { name: '用户角色', exact: true }).selectOption('高校成员');
    const home = process.env.FIXTURE_HOME_ORIGIN ?? 'http://127.0.0.1:4175';
    const docs = process.env.FIXTURE_DOCS_ORIGIN ?? 'http://127.0.0.1:4176';
    await page.getByLabel('起始站点 URL').fill(home + '/');
    await page.getByRole('group', { name: '步骤 1', exact: true }).getByLabel('步骤名称').fill('打开社区首页');
    for (const [index, [action, label, fields]] of [
      ['assertVisible', '检查安装指南入口', { 'CSS 选择器': 'a[href$="/guide"]' }],
      ['clickNavigation', '跨站进入文档', { 'CSS 选择器': 'a[href$="/guide"]', '目标 URL': docs + '/guide' }],
      ['assertText', '检查文档标题', { 'CSS 选择器': 'h1', '预期文本': '安装指南' }],
      ['assertUrl', '核查文档路径', { '预期路径前缀': '/guide' }],
    ].entries()) {
      await page.getByRole('button', { name: '添加步骤', exact: true }).click();
      const group = page.getByRole('group', { name: `步骤 ${index + 2}`, exact: true });
      await group.getByLabel('步骤类型').selectOption(action);
      await group.getByLabel('步骤名称').fill(label);
      for (const [field, value] of Object.entries(fields)) await group.getByLabel(field, { exact: true }).fill(value);
    }
    const preview = page.getByLabel('实时生成的 YAML DSL');
    const generated = await preview.inputValue();
    assert.match(generated, /destinationSiteId: fixture-docs/);
    assert.match(generated, /action: assertUrl/);
    await page.getByLabel('起始站点 URL').fill(home + '/not-permitted');
    await page.getByRole('button', { name: '保存旅程', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: /目标 URL 必须使用当前环境中已登记的站点|旅程校验失败/ }).waitFor();
    await page.getByLabel('起始站点 URL').fill(home + '/');
    await page.getByRole('button', { name: '保存旅程', exact: true }).click();
    await page.getByRole('heading', { name, exact: true }).waitFor();
    const workbench = page.getByRole('region', { name: '旅程节点详情', exact: true });
    const readonly = workbench.getByRole('textbox', { name: 'DSL 源码', exact: true });
    const publish = page.getByRole('button', { name: '发布新版本', exact: true });
    const trial = workbench.getByRole('button', { name: '试运行（Playwright）', exact: true });
    await readonly.waitFor();
    const sample = await readonly.inputValue();
    assert.match(sample, /persona: 高校成员/);
    assert.equal(sample, generated);
    assert.equal(await readonly.getAttribute('readonly'), '');
    assert.equal(await publish.count(), 0);
    assert.equal(await trial.isEnabled(), true);
    await workbench.getByRole('button', { name: /跨站进入文档/ }).click();
    assert.match(await readonly.evaluate((element) => element.value.slice(element.selectionStart, element.selectionEnd)), /id: step-03/);
    assert.ok(sample.includes('id: ' + slug));
    assert.match(sample, /安装指南/);
    await workbench.getByRole('button', { name: '编辑 DSL', exact: true }).click();
    await page.getByRole('heading', { name: '编辑 DSL', exact: true }).waitFor();
    assert.equal(await page.getByRole('table', { name: '用户旅程列表' }).count(), 0);
    assert.equal(await page.getByRole('group', { name: '步骤 3', exact: true }).getByLabel('目标 URL').inputValue(), docs + '/guide');
    await page.getByRole('button', { name: '编辑源码' }).click();
    const source = page.getByRole('textbox', { name: 'DSL 源码', exact: true });
    await source.fill(sample.replace('action: goto', 'action: invalid'));
    await page.getByRole('button', { name: '校验 DSL', exact: true }).click();
    const issue = page.getByRole('region', { name: 'DSL 校验诊断' }).getByRole('button').first();
    await issue.waitFor();
    await issue.click();
    assert.ok(await source.evaluate((element) => element.selectionStart) > 0);
    await page.getByRole('button', { name: '保存编辑草稿', exact: true }).click();
    await page.getByRole('region', { name: 'DSL 校验诊断' }).waitFor();
    assert.equal(await workbench.count(), 0);
    const updatedDraft = sample.replace('css: h1', 'role: heading\n      name: 安装指南\n    timeoutMs: 5000\n    maxRetries: 1');
    await source.fill(updatedDraft);
    await page.getByRole('button', { name: '保存编辑草稿', exact: true }).click();
    await page.getByText('编辑草稿已保存', { exact: true }).waitFor();
    assert.equal(await readonly.inputValue(), updatedDraft);
    await workbench.getByRole('button', { name: '编辑 DSL', exact: true }).click();
    if (output) await page.screenshot({ path: join(output, 'live-editor.png'), animations: 'disabled' });
    await publish.click();
    await page.getByText('已发布版本 1.0.0', { exact: true }).waitFor();
    assert.equal(await readonly.getAttribute('readonly'), '');
    await trial.click();
    const details = page.getByRole('region', { name: '节点详情', exact: true });
    const oldTask = await details.locator('p.font-mono').first().textContent();
    assert.match(oldTask, /^[0-9a-f-]{36}$/);
    await details.getByRole('button', { name: /5\. 核查文档路径.*告警/ }).waitFor();
    await details.getByRole('button', { name: /3\. 跨站进入文档/ }).click();
    await details.getByText('http://127.0.0.1:4176/guide', { exact: true }).waitFor();
    await details.getByText(/已重试 0 次/).waitFor();
    if (output) await page.screenshot({ path: join(output, 'live-run.png'), animations: 'disabled' });

    await page.getByRole('button', { name: '用户旅程与 DSL', exact: true }).click();
    await roles.getByRole('button', { name: /^高校成员/ }).click();
    const journeyTable = page.getByRole('table', { name: '用户旅程列表' });
    const journeyRow = journeyTable.getByRole('row').filter({ hasText: slug });
    await journeyRow.getByText('高校成员', { exact: true }).waitFor();
    await journeyRow.getByText('5 节点', { exact: false }).waitFor();
    await page.getByRole('searchbox', { name: '搜索旅程' }).fill('受控文档');
    await journeyRow.waitFor();
    await page.getByRole('searchbox', { name: '搜索旅程' }).fill('');
    const widths = await journeyTable.getByRole('columnheader').evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().width));
    assert.ok(Math.max(...widths) - Math.min(...widths) < 2);
    await journeyRow.getByRole('cell').nth(3).click();
    await workbench.getByRole('heading', { name, exact: true }).waitFor();
    await workbench.getByLabel('旅程 DSL 版本').locator('option:checked').filter({ hasText: /v1.0.0/ }).waitFor({ state: 'attached' });
    await journeyRow.getByRole('button', { name: '编辑 DSL' }).click();
    const locator = page.getByRole('group', { name: '步骤 4', exact: true }).getByLabel('定位器（JSON）');
    assert.deepEqual(JSON.parse(await locator.inputValue()), { role: 'heading', name: '安装指南' });
    await page.getByRole('group', { name: '步骤 1', exact: true }).getByLabel('步骤名称').fill('浏览器新版首节点');
    await page.getByRole('button', { name: '添加步骤' }).click();
    const added = page.getByRole('group', { name: '步骤 6', exact: true });
    await added.getByLabel('步骤类型').selectOption('assertTitle');
    await added.getByLabel('步骤名称').fill('确认文档页面标题');
    await added.getByLabel('预期标题').fill('安装指南');
    assert.match(await preview.inputValue(), /timeoutMs: 5000\s+maxRetries: 1/);
    await page.getByRole('button', { name: '校验 DSL', exact: true }).click();
    await page.getByText(/^校验通过 · 6 个节点/).waitFor();
    await page.getByLabel('发布版本号').fill('1.1.0');
    await publish.click();
    await page.getByText('已发布版本 1.1.0', { exact: true }).waitFor();
    await workbench.getByRole('button', { name: '版本对比 Diff', exact: true }).click();
    await page.getByText(/新增 step-06.*变更 step-01/).waitFor();
    await page.getByRole('button', { name: '任务调度与执行', exact: true }).click();
    const oldRow = page.getByRole('row').filter({ has: page.getByText(oldTask.slice(0, 12), { exact: true }) });
    const toggle = oldRow.getByRole('button', { name: /^(查看|收起)节点$/ });
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    await details.getByRole('button', { name: /1\. 打开社区首页.*告警/ }).waitFor();
    assert.ok((await oldRow.innerText()).includes('1.0.0'));
    assert.deepEqual(errors, []);

    const demo = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await demo.goto(web.origin + '/?mode=preview');
    await demo.getByRole('button', { name: '登录', exact: true }).click();
    await demo.getByRole('button', { name: '用户旅程与 DSL', exact: true }).click();
    await demo.mouse.move(0, 0);
    assert.equal(await demo.getByText(name, { exact: true }).count(), 0);
    const demoRow = demo.getByRole('row').filter({ hasText: 'JRN-003' });
    const demoDetails = demo.getByRole('region', { name: '旅程节点详情' });
    await demoRow.getByRole('cell').nth(2).click();
    await demoDetails.getByRole('heading', { name: /社区论坛检索/ }).waitFor();
    assert.equal(await demoDetails.getByLabel('旅程 YAML').getAttribute('readonly'), '');
    await demoDetails.getByRole('button', { name: '编辑 DSL', exact: true }).click();
    const legacy = demo.getByRole('group', { name: '步骤 2', exact: true });
    await legacy.getByLabel('步骤名称').fill('编辑既有搜索节点');
    assert.match(await legacy.getByLabel('步骤参数（YAML）').inputValue(), /input#search-term/);
    await demo.getByRole('button', { name: '保存旅程', exact: true }).click();
    assert.match(await demoDetails.getByLabel('旅程 YAML').inputValue(), /action: fillAndEnter/);
    await demoRow.getByRole('button', { name: '编辑 DSL' }).click();
    assert.equal(await legacy.getByLabel('步骤名称').inputValue(), '编辑既有搜索节点');
    await demo.getByRole('button', { name: '取消', exact: true }).click();
    if (output) await demo.screenshot({ path: join(output, 'demo-after.png'), animations: 'disabled' });
  } finally {
    await browser.close();
  }
});
