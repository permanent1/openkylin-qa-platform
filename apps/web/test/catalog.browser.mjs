import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

const origin = new URL(process.env.W34_TEST_WEB_URL ?? 'http://127.0.0.1:5173');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) throw new Error('Run on an isolated loopback web app.');
const password = process.env.DEV_ADMIN_PASSWORD ?? '123456';
const viewerPassword = process.env.DEV_VIEWER_PASSWORD ?? 'viewer-preview';
const output = process.env.W34_SCREENSHOT_DIR;
const suffix = randomUUID().slice(0, 8);
const siteName = '浏览器站点 ' + suffix;
const siteCellName = new RegExp('^' + siteName + ' web-' + suffix);
const envName = '浏览器测试环境 ' + suffix;

async function openAssets(page) {
  const navigation = page.getByRole('button', { name: '打开导航菜单', exact: true });
  const assets = page.getByRole('button', { name: '资产环境与权限', exact: true });
  await page.locator('summary[aria-label^="账号菜单"]').waitFor();
  if (await navigation.isVisible()) await navigation.click();
  await assets.click();
  await page.getByRole('heading', { name: '测试资产、环境与权限管理' }).waitFor();
}

async function login(page, username, password) {
  await page.goto(origin.origin + '/?mode=live');
  await page.getByRole('heading', { name: '登录控制台' }).waitFor();
  await page.getByLabel('用户名', { exact: true }).fill(username);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await openAssets(page);
  await page.getByRole('button', { name: /^社区站点资产 \(\d+\)$/ }).waitFor();
}

test('live admin saves catalog settings and a visitor reads them with edit controls disabled', { timeout: 60000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await login(page, 'admin', password);
    if (output) await page.screenshot({ path: join(output, 'live-catalog.png') });
    assert.equal(await page.getByRole('button', { name: '用户旅程与 DSL', exact: true }).isEnabled(), true);
    await page.getByRole('button', { name: '新增站点资产', exact: true }).click();
    let dialogue = page.getByRole('dialog', { name: '新增站点资产' });
    await dialogue.getByLabel('站点名称').fill(siteName);
    await dialogue.getByLabel('资产标识').fill('web-' + suffix);
    await dialogue.getByLabel('站点来源').fill('https://web-' + suffix + '.example.test');
    await dialogue.getByLabel('责任团队').fill('浏览器验收');
    await dialogue.getByLabel('设施分类').fill('文档');
    await dialogue.getByRole('button', { name: '保存站点', exact: true }).click();
    await page.getByRole('cell', { name: siteCellName }).waitFor();
    await page.getByRole('switch', { name: '停用 ' + siteName, exact: true }).click();
    await page.getByRole('switch', { name: '启用 ' + siteName, exact: true }).waitFor();

    await page.getByRole('button', { name: '环境与变量配置', exact: true }).click();
    await page.getByRole('button', { name: '新增环境', exact: true }).click();
    dialogue = page.getByRole('dialog', { name: '新增环境' });
    await dialogue.getByLabel('环境名称').fill(envName);
    await dialogue.getByLabel('环境标识').fill('web-' + suffix);
    await dialogue.getByLabel('域名模板').fill('https://pr-{id}.example.test');
    await dialogue.getByLabel(/^环境变量/).fill('REGION=qa');
    await dialogue.getByLabel(/^凭据引用/).fill('SESSION_REF=vault://qa/browser');
    await dialogue.getByRole('button', { name: '保存环境', exact: true }).click();
    const card = page.locator('section').filter({ has: page.getByRole('heading', { name: envName, exact: true }) });
    await card.getByText('SESSION_REF=vault://qa/browser', { exact: true }).waitFor();
    await page.getByLabel('当前启用环境').waitFor();
    assert.ok((await page.getByLabel('当前启用环境').getAttribute('title')).includes(envName));
    await page.getByRole('button', { name: '编辑环境 ' + envName, exact: true }).click();
    dialogue = page.getByRole('dialog', { name: '编辑环境 · ' + envName });
    await dialogue.getByLabel(/^环境变量/).fill('REGION=staging');
    await dialogue.getByRole('button', { name: '保存环境', exact: true }).click();
    await card.getByText('REGION=staging', { exact: true }).waitFor();
    await card.getByText(/r2 · Asia\/Shanghai/).waitFor();
    const retries = page.getByLabel('默认重试次数', { exact: true });
    const originalRetries = await retries.inputValue();
    const newRetries = originalRetries === '4' ? '3' : '4';
    await retries.fill(newRetries);
    await page.getByRole('button', { name: '保存配置', exact: true }).click();
    await page.getByText('全局默认值已保存。', { exact: true }).waitFor();
    await page.reload();
    await openAssets(page);
    await page.getByRole('cell', { name: siteCellName }).waitFor();
    await page.getByRole('switch', { name: '启用 ' + siteName, exact: true }).waitFor();
    await page.getByRole('button', { name: '环境与变量配置', exact: true }).click();
    await card.getByText('REGION=staging', { exact: true }).waitFor();
    assert.equal(await retries.inputValue(), newRetries);
    await retries.fill(originalRetries);
    await page.getByRole('button', { name: '保存配置', exact: true }).click();
    await page.getByText('全局默认值已保存。', { exact: true }).waitFor();

    await page.getByRole('button', { name: '角色与权限 (RBAC)', exact: true }).click();
    await page.getByRole('button', { name: '新增成员', exact: true }).click();
    dialogue = page.getByRole('dialog', { name: '新增成员' });
    const initialName = '浏览器成员 ' + suffix;
    await dialogue.getByLabel('用户名', { exact: true }).fill('browser-' + suffix);
    await dialogue.getByLabel('用户昵称', { exact: true }).fill(initialName);
    await dialogue.getByLabel('质量工程师 (QA)', { exact: true }).check();
    await dialogue.getByRole('button', { name: '保存成员', exact: true }).click();
    await dialogue.waitFor({ state: 'hidden' });
    const editUser = (name) => page.getByRole('button', { name: '编辑用户 ' + name, exact: true });
    const memberRow = (name) => page.getByRole('row').filter({ has: page.getByRole('switch', { name: '启用 ' + name, exact: true }) });
    const row = memberRow(initialName);
    const toggle = row.getByRole('switch');
    const nickname = row.getByLabel('用户昵称', { exact: true });
    await editUser(initialName).waitFor();
    assert.equal(await page.getByRole('button', { name: /编辑角色/ }).count(), 0);
    assert.equal(await page.getByRole('checkbox', { name: '超级管理员 · 系统权限配置', exact: true }).isDisabled(), true);
    assert.equal(await toggle.isEnabled(), true);
    assert.equal(await nickname.isDisabled(), true);
    await toggle.click();
    await row.getByText('已停用', { exact: true }).waitFor();
    await toggle.click();
    await row.getByText('已启用', { exact: true }).waitFor();
    await editUser(initialName).click();
    await nickname.fill('仅草稿');
    await row.getByRole('button', { name: '取消', exact: true }).click();
    assert.equal(await nickname.inputValue(), initialName);
    assert.equal(await toggle.getAttribute('aria-checked'), 'true');

    await editUser(initialName).click();
    await row.getByLabel('角色', { exact: true }).click();
    assert.equal(await row.getByLabel('只读访客', { exact: true }).isChecked(), true);
    assert.equal(await row.getByLabel('质量工程师 (QA)', { exact: true }).isChecked(), true);
    await row.getByLabel('质量工程师 (QA)', { exact: true }).uncheck();
    const memberUsername = 'browser-login-' + suffix;
    const memberName = '已配置登录的成员 ' + suffix;
    await row.getByLabel('用户名', { exact: true }).fill(memberUsername);
    await nickname.fill(memberName);
    await row.getByLabel('密码', { exact: true }).fill(randomUUID());
    await toggle.click();
    await row.getByText('已停用', { exact: true }).waitFor();
    assert.equal(await nickname.inputValue(), memberName);
    await row.getByRole('button', { name: '确认修改', exact: true }).click();
    const updated = memberRow(memberName);
    await updated.getByText('已停用', { exact: true }).waitFor();
    assert.equal(await updated.getByLabel('用户名', { exact: true }).inputValue(), memberUsername);
    assert.equal(await updated.getByLabel('密码', { exact: true }).inputValue(), '');
    assert.equal(await updated.getByLabel('密码', { exact: true }).getAttribute('placeholder'), '••••••••');
    await updated.getByRole('switch').click();
    await updated.getByText('已启用', { exact: true }).waitFor();
    await page.getByRole('button', { name: '审计记录', exact: true }).click();
    await page.getByRole('cell', { name: /^环境 · 更新/ }).first().waitFor();
    assert.deepEqual(errors, []);

    const viewer = await browser.newPage({ viewport: { width: 390, height: 844 } });
    viewer.setDefaultTimeout(10000);
    await login(viewer, 'viewer', viewerPassword);
    await viewer.getByRole('cell', { name: siteCellName }).waitFor();
    assert.equal(await viewer.getByRole('button', { name: '新增站点资产', exact: true }).isDisabled(), true);
    assert.equal(await viewer.getByRole('button', { name: '编辑 ' + siteName, exact: true }).isDisabled(), true);
    await viewer.getByRole('button', { name: '环境与变量配置', exact: true }).click();
    const viewerCard = viewer.locator('section').filter({ has: viewer.getByRole('heading', { name: envName, exact: true }) });
    await viewerCard.getByText('SESSION_REF=vault://qa/browser', { exact: true }).waitFor();
    assert.equal(await viewer.getByRole('button', { name: '编辑环境 ' + envName, exact: true }).isDisabled(), true);
    assert.equal(await viewer.getByRole('button', { name: '保存配置', exact: true }).isDisabled(), true);
    assert.equal(await viewer.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (output) await viewer.screenshot({ path: join(output, 'live-catalog-mobile.png') });
    await viewer.getByRole('button', { name: '角色与权限 (RBAC)', exact: true }).click();
    await viewer.getByRole('heading', { name: '当前账号权限', exact: true }).waitFor();
    assert.equal(await viewer.getByRole('button', { name: '审计记录', exact: true }).count(), 0);

    await page.getByRole('button', { name: '角色与权限 (RBAC)', exact: true }).click();
    const grant = page.getByRole('checkbox', { name: '只读访客 · 资产管理', exact: true });
    const toggleGrant = async () => {
      const change = page.waitForResponse((response) => response.url().includes('/api/v1/roles/')
        && response.request().method() === 'PATCH');
      await grant.click();
      assert.equal((await change).status(), 200);
      await page.getByText('更改已保存。', { exact: true }).waitFor();
    };
    assert.equal(await grant.isChecked(), false);
    await toggleGrant();
    try {
      await viewer.reload();
      await openAssets(viewer);
      await viewer.getByRole('cell', { name: siteCellName }).waitFor();
      assert.equal(await viewer.getByRole('button', { name: '新增站点资产', exact: true }).isEnabled(), true);
    } finally {
      await toggleGrant();
    }
    await viewer.reload();
    await openAssets(viewer);
    await viewer.getByRole('cell', { name: siteCellName }).waitFor();
    assert.equal(await viewer.getByRole('button', { name: '新增站点资产', exact: true }).isDisabled(), true);
    await viewer.locator('summary[aria-label^="账号菜单"]').click();
    await viewer.getByRole('button', { name: '退出登录', exact: true }).click();
    await viewer.getByRole('heading', { name: '登录控制台' }).waitFor();

    const demo = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await demo.goto(origin.origin + '/?mode=presentation');
    await demo.getByRole('button', { name: '登录', exact: true }).click();
    await demo.getByRole('button', { name: '资产环境与权限', exact: true }).click();
    await demo.getByRole('heading', { name: '测试资产、环境与权限管理' }).waitFor();
    assert.equal(await demo.getByText(siteName, { exact: true }).count(), 0);
    if (output) await demo.screenshot({ path: join(output, 'preview-after-assets.png') });
    await demo.getByRole('button', { name: '角色与权限 (RBAC)', exact: true }).click();
    assert.equal(await demo.getByRole('button', { name: '编辑用户 演示管理员', exact: true }).isDisabled(), true);
    const demoMember = demo.getByRole('row').filter({ has: demo.getByRole('switch', { name: '启用 演示访客', exact: true }) });
    await demoMember.getByRole('switch').click();
    await demoMember.getByText('已停用', { exact: true }).waitFor();
    await demoMember.getByRole('button', { name: '编辑用户 演示访客', exact: true }).click();
    assert.equal(await demoMember.getByLabel('用户名', { exact: true }).isDisabled(), true);
    await demoMember.getByRole('combobox', { name: '角色', exact: true }).selectOption('SIG 维护者');
    await demoMember.getByRole('button', { name: '确认修改', exact: true }).click();
    await demoMember.getByText('已停用', { exact: true }).waitFor();
    assert.equal(await demoMember.getByRole('combobox', { name: '角色', exact: true }).inputValue(), 'SIG 维护者');
  } finally {
    await browser.close();
  }
});

test('the local mode reports service failure and offers an explicit demo link', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route('**/api/v1/me', (route) => route.fulfill({
      status: 503, json: { error: { message: '测试服务暂不可用' } },
    }));
    await page.goto(origin.origin + '/?mode=live');
    await page.getByRole('alert').getByText('测试服务暂不可用').waitFor();
    assert.equal(await page.getByRole('link', { name: '打开前端演示' }).getAttribute('href'), '/?mode=presentation');
  } finally {
    await browser.close();
  }
});
