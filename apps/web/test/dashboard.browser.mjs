import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright';

const web = new URL(process.env.W1112_TEST_WEB_URL ?? 'http://127.0.0.1:5185');
assert.equal(web.hostname, '127.0.0.1');

test('quality dashboard applies filters and downloads the same snapshot', { timeout: 40000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.setDefaultTimeout(10000);
    await page.goto(web.origin + '/?mode=live');
    await page.getByLabel('密码', { exact: true }).fill(process.env.DEV_ADMIN_PASSWORD ?? '123456');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.getByRole('button', { name: '质量概览', exact: true }).click();
    await page.getByRole('heading', { name: '社区基础设施质量总览' }).waitFor();
    await page.getByRole('heading', { name: /社区基础设施健康矩阵/ }).waitFor();
    await page.getByRole('heading', { name: '用户旅程健康度' }).waitFor();
    await page.getByRole('heading', { name: '最近执行记录与 CI 门禁动态' }).waitFor();
    await page.getByRole('button', { name: '新建巡检任务', exact: true }).click();
    const create = page.getByRole('dialog', { name: '新建测试任务' });
    await create.getByRole('button', { name: '关闭弹窗' }).click();
    const report = page.getByRole('link', { name: '导出周报', exact: true });
    await page.getByRole('button', { name: '近 14 天', exact: true }).click();
    await report.waitFor();
    const fortnight = new URL(await report.getAttribute('href') ?? '', web);
    assert.equal(Date.parse(fortnight.searchParams.get('to')) - Date.parse(fortnight.searchParams.get('from')), 14 * 86400000);
    const site = page.getByRole('button', { name: /受控官网/ }).first();
    await site.click();
    await report.waitFor();
    assert.ok(new URL(await report.getAttribute('href') ?? '', web).searchParams.has('recentSiteId'));
    await site.click();
    await page.getByRole('button', { name: '失败归因', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: '失败归因', exact: true }).getAttribute('aria-pressed'), 'true');

    await page.locator('summary[aria-label="筛选质量数据"]').click();
    await page.getByLabel('执行架构').selectOption('riscv64');
    await page.getByText('当前筛选下暂无运行。').waitFor();
    await page.getByLabel('时区', { exact: true }).selectOption('America/New_York');
    await page.getByLabel('时间范围', { exact: true }).selectOption('24h');
    await report.waitFor();
    const href = new URL(await report.getAttribute('href') ?? '', web);
    assert.equal(href.searchParams.get('granularity'), 'hour');
    assert.equal(href.searchParams.get('timeZone'), 'America/New_York');
    assert.equal(href.searchParams.get('runnerArch'), 'riscv64');
    const downloadPromise = page.waitForEvent('download');
    await report.click();
    const download = await downloadPromise;
    assert.equal(download.suggestedFilename(), 'openkylin-quality.json');
    const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
    assert.equal(exported.filters.runnerArch, 'riscv64');
    assert.equal(exported.filters.from, href.searchParams.get('from'));
    assert.equal(exported.filters.to, href.searchParams.get('to'));
    assert.equal(exported.summary.variantCount, 0);

    const search = page.getByRole('searchbox', { name: '搜索执行编号、旅程或站点' });
    await search.fill('__w1112_dashboard_no_such_run__');
    await search.press('Enter');
    await page.getByText('搜索「__w1112_dashboard_no_such_run__」').waitFor();
    await report.waitFor();
    const searchLink = new URL(await report.getAttribute('href') ?? '', web);
    assert.equal(searchLink.searchParams.get('q'), '__w1112_dashboard_no_such_run__');
  } finally {
    await browser.close();
  }
});

test('all four metric cards navigate to the matching journey or filtered task view', { timeout: 40000 }, async () => {
 const browser=await chromium.launch();try {
  const page=await browser.newPage();await page.goto(web.origin);
  await page.getByLabel('密码',{exact:true}).fill(process.env.DEV_ADMIN_PASSWORD??'123456');await page.getByRole('button',{name:'登录',exact:true}).click();
  const home=()=>page.getByRole('button',{name:'质量概览',exact:true}).click();
  await page.getByRole('button',{name:'查看健康执行明细',exact:true}).click();await page.getByRole('status').filter({hasText:'健康通过率 · 执行明细'}).waitFor();
  await page.getByRole('button',{name:'清除快捷筛选'}).click();
  await home();await page.getByRole('button',{name:'查看已纳管旅程与节点',exact:true}).click();await page.getByRole('table',{name:'用户旅程列表'}).waitFor();
  await home();await page.getByRole('button',{name:'查看近24小时执行任务',exact:true}).click();await page.getByRole('status').filter({hasText:'近 24 小时执行任务'}).waitFor();
  await home();await page.getByRole('button',{name:'查看待处理回归告警',exact:true}).click();await page.getByRole('status').filter({hasText:'待处理回归告警'}).waitFor();
  const rows=page.getByRole('table',{name:'执行任务列表'});
  if(await rows.count()) {await page.waitForTimeout(250);assert.ok(!(await rows.innerText()).includes('全部节点通过'));}
 }finally{await browser.close();}
});
