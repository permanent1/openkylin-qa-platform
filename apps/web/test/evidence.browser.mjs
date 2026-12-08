import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright';

const web = new URL(process.env.W910_TEST_WEB_URL ?? 'http://127.0.0.1:5184');
assert.equal(web.hostname, '127.0.0.1');

test('evidence browser can select runs, variants and nodes, approve a baseline and inspect actual artifacts', { timeout: 95000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(13000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(web.origin + '/?mode=live');
    await page.getByLabel('密码', { exact: true }).fill(process.env.DEV_ADMIN_PASSWORD ?? '123456');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.getByRole('button', { name: '任务调度与执行', exact: true }).waitFor();
    const request = async (path, headers, data, status = data ? 201 : 200) => {
      const response = await page.request.fetch(web.origin + '/api/v1' + path, { method: data ? 'POST' : 'GET', headers, data });
      assert.equal(response.status(), status, await response.text());
      return (await response.json()).data;
    };
    const me = await request('/me');
    const credentials = { 'X-CSRF-Token': me.csrfToken, Origin: web.origin };
    const env = (await request('/environments')).find(({ slug }) => slug === 'staging');
    const [docs] = await request('/sites?q=fixture-docs');
    if (!docs.allowedReadPaths.includes('/missing')) {
      const response = await page.request.patch(web.origin + '/api/v1/sites/' + docs.id, {
        headers: { ...credentials, 'If-Match': '"r' + docs.revision + '"' },
        data: { allowedReadPaths: [...docs.allowedReadPaths, '/missing'] },
      });
      assert.equal(response.status(), 200, await response.text());
    }
    const slug = 'w910-browser-' + randomUUID().slice(0, 8);
    const name = '浏览器证据 ' + slug;
    const persona = '社区小白';
    const journey = await request('/journeys', credentials, { slug, name, persona });
    const source = JSON.stringify({
      schemaVersion: '1.0.0', meta: { id: slug, name, persona, readOnly: true }, allowedSites: ['fixture-docs'],
      steps: [
        { id: 'guide', name: '打开文档指南', action: 'goto', siteId: 'fixture-docs', path: '/guide' },
        { id: 'heading', name: '验证文档标题', action: 'assertVisible', siteId: 'fixture-docs', locator: { role: 'heading', name: '安装指南' } },
        { id: 'docs-home', name: '访问文档首页', action: 'goto', siteId: 'fixture-docs', path: '/' },
      ],
    });
    const version = await request('/journeys/' + journey.id + '/versions', { ...credentials, 'If-Match': '"r' + journey.revision + '"' },
      { format: 'json', source, version: '1.0.0', schemaVersion: '1.0.0', validationEnvironmentId: env.id });
    async function start(browsers) {
      const batch = await request('/run-batches', { ...credentials, 'Idempotency-Key': randomUUID() },
        { trigger: 'MANUAL', mode: 'STANDARD', environmentId: env.id, journeys: [{ journeyVersionId: version.id }],
          matrix: { browsers, viewports: [{ id: 'mobile', width: 390, height: 844 }] } }, 202);
      return batch.runIds[0];
    }
    async function openFromTask(runId) {
      await page.getByRole('button', { name: '任务调度与执行', exact: true }).click();
      const row = page.getByRole('row').filter({ has: page.getByText(runId.slice(0, 12), { exact: true }) });
      await row.getByRole('button', { name: '查看证据', exact: true }).click();
      assert.equal(await page.getByLabel('旅程 / 运行').inputValue(), runId);
    }
    const first = await start(['chromium', 'firefox']);
    await openFromTask(first);
    const matrix = page.getByLabel('浏览器 / 视口');
    await matrix.getByRole('option', { name: 'Firefox · 390×844' }).waitFor({ state: 'attached' });
    await matrix.selectOption({ label: 'Firefox · 390×844' });
    const evidence = page.getByRole('region', { name: '节点证据' });
    await evidence.getByRole('img', { name: '当前采集截图' }).waitFor();
    await evidence.getByRole('button', { name: /检测规则结果/ }).getByRole('img', { name: '有异常' }).waitFor();
    assert.equal(await evidence.getByRole('button', { name: /网络与控制台日志/ }).getByRole('img', { name: '有异常' }).count(),0);
    const timeline = page.getByRole('region', { name: 'Playwright 执行步骤时间轴' });
    const summary = page.getByLabel('运行摘要');
    assert.deepEqual(await summary.locator('dt').allTextContents(), ['任务 ID', '用户旅程 / 版本', '触发来源', '浏览器 / 视口', '总耗时', '节点统计']);
    await summary.getByText('手动触发', { exact: true }).waitFor();
    await summary.getByText('告警 3', { exact: true }).waitFor();
    await summary.getByText('通过 0', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('执行与质量分类').count(), 0);
    const warningBar = timeline.getByRole('button').filter({hasText:'打开文档指南'});
    assert.ok(await warningBar.locator('[class*="bg-[#ED7B2F]"]').count());
    await evidence.getByRole('img', { name: '当前采集截图', exact: true }).click();
    const imageDialog = page.getByRole('dialog', { name: '完整截图 · 当前采集截图' });
    await imageDialog.getByRole('img', { name: '当前采集截图原图' }).waitFor();
    const fullImageUrl = await imageDialog.getByRole('img', { name: '当前采集截图原图' }).getAttribute('src');
    await imageDialog.getByRole('button', { name: '关闭弹窗' }).click();
    await evidence.getByRole('button', { name: '完整网页截图', exact: true }).click();
    const fullPreview = evidence.getByRole('region', { name: '完整网页截图，可滚动' });
    assert.equal(await fullPreview.getByRole('img', { name: '完整网页长截图' }).getAttribute('src'), fullImageUrl);
    await evidence.getByRole('button', { name: '返回视口对比' }).click();
    await fullPreview.waitFor({ state: 'detached' });
    await timeline.getByRole('button', { name: '打开 Trace' }).click();
    const replay = page.getByRole('dialog', { name: 'Trace 回放 · 执行步骤' });
    await replay.getByRole('heading', { name: /打开文档指南/ }).waitFor();
    await replay.getByRole('button', { name: '下一步' }).click();
    await replay.getByRole('heading', { name: /验证文档标题/ }).waitFor();
    await replay.getByRole('button', { name: '关闭弹窗' }).click();
    await timeline.getByRole('button', { name: /验证文档标题/ }).click();
    await evidence.getByRole('heading', { name: /验证文档标题/ }).waitFor();
    await evidence.getByRole('button', { name: /检测规则结果/ }).click();
    await evidence.getByRole('heading', { name: '死链与跳转可用性检测' }).waitFor();
    await evidence.getByText('HTTP 404', { exact: true }).waitFor();
    await evidence.getByText('当前步骤的断言通过。', { exact: true }).waitFor();
    await evidence.getByRole('heading', { name: /无障碍规范扫描/ }).waitFor();
    await evidence.getByText('DOM 快照', { exact: true }).click();
    await evidence.getByRole('button', { name: '查看 DOM 原文' }).click();
    const dom = page.getByRole('dialog', { name: 'DOM 快照原文' });
    await dom.locator('pre').filter({ hasText: '安装指南' }).waitFor();
    await dom.getByRole('button', { name: '关闭弹窗' }).click();
    const trace = timeline.getByRole('link', { name: '下载 Trace' });
    await trace.waitFor();
    const downloadEvent = page.waitForEvent('download');
    await trace.click();
    const download = await downloadEvent;
    assert.match(download.suggestedFilename(), /\.zip$/);
    await matrix.selectOption({ label: 'Chromium · 390×844' });
    await evidence.getByRole('button', { name: '新建基线' }).click();
    const approval = page.getByRole('dialog', { name: '新建基线' });
    await approval.getByLabel('审批说明').fill('通过浏览器验收');
    await approval.getByRole('button', { name: '确认设为基线' }).click();
    await approval.getByText('当前截图已设为基线', { exact: true }).waitFor();
    await approval.getByRole('button', { name: '关闭弹窗' }).click();
    await evidence.getByText('视觉一致', { exact: true }).waitFor();
    await evidence.getByText('0.00%', { exact: true }).waitFor();
    await evidence.locator('header').getByText('告警', { exact: true }).waitFor();
    await summary.getByText('告警 3', { exact: true }).waitFor();
    await evidence.getByRole('slider').waitFor();
    await evidence.getByRole('link', { name: 'Current 本次采集' }).waitFor();

    await timeline.getByRole('button', { name: /访问文档首页/ }).click();
    await evidence.getByRole('button', { name: '新建基线' }).click();
    await approval.getByRole('button', { name: '确认设为基线' }).click();
    await approval.getByText('当前截图已设为基线', { exact: true }).waitFor();
    await approval.getByRole('button', { name: '关闭弹窗' }).click();
    await evidence.locator('header').getByText('通过', { exact: true }).waitFor();
    await timeline.getByRole('button', { name: /通过.*访问文档首页/ }).waitFor();
    await summary.getByText('通过 1', { exact: true }).waitFor();
    await summary.getByText('告警 2', { exact: true }).waitFor();
    await matrix.selectOption({ label: 'Firefox · 390×844' });
    await summary.getByText('告警 3', { exact: true }).waitFor();
    await page.getByRole('button', { name: '任务调度与执行', exact: true }).click();
    const reviewedRow = page.getByRole('row').filter({ has: page.getByText(first.slice(0, 12), { exact: true }) });
    await reviewedRow.getByText('通过 1/6', { exact: true }).waitFor();
    await reviewedRow.getByText('告警 5', { exact: true }).waitFor();
    await reviewedRow.getByText('4 个节点待建立基线', { exact: true }).waitFor();
    await page.getByRole('button', { name: '质量概览', exact: true }).click();
    const journeyHealth = page.locator('section').filter({ has: page.getByRole('heading', { name: '用户旅程健康度', exact: true }) })
      .getByRole('listitem').filter({ hasText: name });
    await journeyHealth.getByText('告警 2', { exact: true }).waitFor();
    await journeyHealth.getByText('0%', { exact: true }).waitFor();

    const second = await start(['chromium']);
    await openFromTask(second);
    await evidence.getByText('视觉一致', { exact: true }).waitFor();
    await evidence.getByText('390×844', { exact: true }).waitFor();
    await evidence.getByRole('slider').press('Home');
    await evidence.getByRole('slider').press('ArrowRight');
    assert.equal(await evidence.getByRole('slider').inputValue(), '1');
    await evidence.getByRole('button', { name: '并排对比' }).click();
    await evidence.getByRole('img', { name: '基线截图' }).waitFor();
    await evidence.getByRole('button', { name: '差异高亮' }).click();
    await evidence.getByRole('img', { name: '差异高亮图' }).waitFor();
    assert.equal(await evidence.getByRole('button', { name: '视觉一致，无需更新基线' }).isDisabled(), true);
    await evidence.getByRole('button', { name: /检测规则结果/ }).click();
    await evidence.getByText('DOM 快照', { exact: true }).click();
    await evidence.getByRole('button', { name: '查看 DOM 差异' }).click();
    await page.getByRole('dialog', { name: 'DOM 快照差异' }).locator('pre').waitFor();
    await page.getByRole('button', { name: '关闭弹窗' }).click();
    await evidence.getByRole('button', { name: /网络与控制台日志/ }).click();
    await evidence.getByRole('heading', { name: 'Network 请求瀑布流' }).waitFor();
    await evidence.getByRole('cell', { name: 'GET', exact: true }).first().waitFor();
    await evidence.getByRole('checkbox', { name: /仅异常/ }).check();
    await evidence.getByRole('cell', { name: '404', exact: true }).first().waitFor();
    assert.equal(await evidence.getByRole('cell', { name: '200', exact: true }).count(), 0);
    await evidence.getByRole('heading', { name: 'Console 浏览器控制台日志' }).waitFor();
    const logHeadings = await evidence.getByRole('heading', { level: 3 }).allTextContents();
    assert.ok(logHeadings.indexOf('Console 浏览器控制台日志') < logHeadings.indexOf('Network 请求瀑布流'));

    const exportReport = async (label, format) => {
      const [file] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('link', { name: label }).click(),
      ]);
      assert.equal(file.suggestedFilename(), 'run-' + second + '.' + format);
      return readFile(await file.path(), 'utf8');
    };
    const report = JSON.parse(await exportReport('导出 JSON 证据包', 'json')).data;
    const current = await request('/runs/' + second);
    assert.equal(report.run.id, second);
    assert.equal(report.run.planHash, current.planHash);
    assert.equal(report.run.retryCount, current.retryCount);
    assert.equal(report.variants[0].id, current.variants[0].id);
    const screenshot = report.variants[0].steps[0].evidence[0].artifacts.find(({ kind }) => kind === 'SCREENSHOT_CURRENT');
    assert.match(screenshot.contentUrl, /^\/api\/v1\/artifacts\//);
    const html = await exportReport('导出 HTML 报告', 'html');
    assert.ok(html.startsWith('<!doctype html>'));
    assert.ok(html.includes(screenshot.contentUrl));
    const rerunResponse = page.waitForResponse(response => response.url().endsWith('/runs/' + second + '/rerun'));
    await page.getByRole('button', { name: '重新运行当前旅程', exact: true }).click();
    const rerunReply = await rerunResponse;
    assert.equal(rerunReply.status(), 202);
    const rerunId = (await rerunReply.json()).data.runIds[0];
    await page.waitForFunction(id => document.querySelector('[aria-label="旅程 / 运行"]')?.value === id, rerunId);
    const rerun = await request('/runs/' + rerunId);
    assert.equal(rerun.previousRunId, second);
    assert.equal(rerun.journeyVersionId, current.journeyVersionId);
    assert.equal(rerun.environmentId, current.environmentId);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});


