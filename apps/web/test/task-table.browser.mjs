import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';

const web = new URL(process.env.W56_TEST_WEB_URL ?? 'http://127.0.0.1:5175');
assert.equal(web.hostname, '127.0.0.1');

test('task list separates the ID from timing and displays matrix progress', { timeout: 30000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Shanghai' });
    page.setDefaultTimeout(5000);
    const run = {
      id: '12345678-1234-4234-8234-123456789abc', journeyName: '矩阵测试旅程', version: '1.0.0', environmentName: '测试环境',
      trigger: 'CI', mode: 'STANDARD', ci: { pullRequestNumber: 412 }, status: 'TIMED_OUT',
      createdAt: '2026-11-26T02:00:00Z', startedAt: '2026-11-26T02:01:00Z', durationMs: 5410,
      matrix: { browsers: ['chromium', 'webkit'], viewports: [{ id: 'desktop', width: 1440, height: 900 }], runnerArchitectures: ['x86_64'] },
      progress: { total: 6, passed: 4, warnings: 0, missingBaselines: 0, failed: 0, timedOut: 1, skipped: 1, cancelled: 0, reason: 'STEP_TIMEOUT' },
    };
    const runs = Array.from({ length: 9 }, (_, index) => ({
      ...run, id: String(index + 1).padStart(8, '0') + run.id.slice(8), journeyName: `矩阵测试旅程 ${index + 1}`,
      ...(index === 8 ? { status: 'PASSED', quality: 'WARN', progress: {
        ...run.progress, passed: 6, warnings: 6, missingBaselines: 6, timedOut: 0, skipped: 0, reason: null,
      } } : {}),
    }));
    const variant = { id: 'chromium-desktop', browser: 'chromium', viewport: run.matrix.viewports[0], status: 'TIMED_OUT', runnerArch: 'x86_64' };
    const webkit = { ...variant, id: 'webkit-desktop', browser: 'webkit', status: 'PASSED' };
    await page.route(/\/api\/v1\/runs\/[^/?]+(?:\/variants\/[^/]+\/steps)?$/, (route) => {
      const path = new URL(route.request().url()).pathname.split('/');
      const id = path[4];
      const selected = runs.find((entry) => entry.id === id);
      if (!selected) return route.continue();
      const selectedVariant = path[6] === webkit.id ? webkit : variant;
      const data = route.request().url().endsWith('/steps') ? [
        { id: 'step-1', position: 1, status: selectedVariant.status, reason: selectedVariant === variant ? 'STEP_TIMEOUT' : null,
          durationMs: selectedVariant === variant ? 5410 : 100, finalUrl: 'https://example.invalid/', retryCount: 0, attempts: [],
          step: { name: '检查页面节点', action: 'goto' } },
        { id: 'step-2', position: 2, status: 'PASSED', qualityWarning: true, missingBaseline: true,
          durationMs: 46, finalUrl: 'https://example.invalid/docs', retryCount: 1, attempts: [],
          step: { name: '核对文档', action: 'assertText' } },
      ] : { ...selected, ci: null, sourceSha256: 'a'.repeat(64), retryCount: 0, variants: [variant, webkit] };
      return route.fulfill({ json: { data } });
    });
    await page.route(/\/api\/v1\/runs(?:\?.*)?$/, (route) => {
      const engine = new URL(route.request().url()).searchParams.get('browser');
      return route.fulfill({ json: { data: !engine || run.matrix.browsers.includes(engine) ? runs : [], page: { nextCursor: null } } });
    });
    let pendingAlertScope = false;
    await page.route(/\/api\/v1\/dashboard(?:\?.*)?$/, route => pendingAlertScope
      ? route.fulfill({ json: { data: { currentHealth: { alertRunIds: [runs[8].id] } } } }) : route.continue());
    await page.goto(web.origin + '/?mode=live');
    await page.getByLabel('密码', { exact: true }).fill(process.env.DEV_ADMIN_PASSWORD ?? '123456');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.getByRole('button', { name: '任务调度与执行', exact: true }).click();
    const table = page.getByRole('table');
    await table.getByRole('columnheader', { name: '任务 ID', exact: true }).waitFor();
    assert.deepEqual(await table.getByRole('columnheader').allTextContents(), [
      '任务 ID', '旅程与环境', '触发来源', '浏览器矩阵与视口', '执行进度与结论', '状态', '开始时间 / 耗时', '操作',
    ]);
    const cells = table.locator('tbody tr').first().getByRole('cell');
    assert.equal(await cells.nth(0).innerText(), runs[0].id.slice(0, 12));
    assert.match(await cells.nth(2).innerText(), /PR #412/);
    assert.match(await cells.nth(3).innerText(), /Chromium\s+WebKit\s+1440×900 · x86_64/);
    assert.match(await cells.nth(4).innerText(), /通过 4\/6\s+超时 1\s+跳过 1\s+节点超时/);
    assert.match(await cells.nth(6).innerText(), /2026-11-26 10:01:00\s+5.41 s/);
    const pager = page.getByRole('navigation', { name: '任务分页' });
    const rows = table.locator('tbody tr');
    assert.equal(await rows.count(), 7);
    await pager.getByRole('button', { name: '下一页' }).click();
    await pager.getByText('第 2 / 2 页').waitFor();
    assert.equal(await rows.count(), 2);
    await rows.last().getByText('通过 0/6', { exact: true }).waitFor();
    await rows.last().getByText('告警 6', { exact: true }).waitFor();
    await rows.last().getByText('6 个节点待建立基线', { exact: true }).waitFor();

    const details = table.getByRole('region', { name: '节点详情', exact: true });
    const eighthRow = rows.filter({ has: page.getByRole('button', { name: runs[7].id.slice(0, 12), exact: true }) });
    const rowContent = eighthRow.getByRole('cell').nth(1);
    await rowContent.click();
    await details.getByRole('heading', { name: '检查页面节点' }).waitFor();
    assert.equal(await details.getByRole('button', { name: '完整执行证据' }).count(), 0);
    assert.equal(await details.getByRole('button', { name: '重跑已发布版本' }).count(), 0);
    assert.ok(await eighthRow.locator('xpath=following-sibling::tr[1]').getByRole('region', { name: '节点详情' }).isVisible());
    await details.getByText('goto · 5.41 s · 已重试 0 次', { exact: true }).waitFor();
    await details.getByText('节点超时', { exact: true }).waitFor();
    const nodeButton = details.getByRole('button', { name: /核对文档/ });
    assert.doesNotMatch(await nodeButton.innerText(), /46 ms/);
    await nodeButton.getByText('告警', { exact: true }).waitFor();
    await nodeButton.click();
    await details.getByText('视觉回归 · 待建立基线', { exact: true }).waitFor();
    await details.getByText('assertText · 46 ms · 已重试 1 次', { exact: true }).waitFor();
    assert.equal(await details.getByText(/源码摘要|节点尝试/).count(), 0);
    const matrix = details.getByLabel('浏览器 / 视口');
    await matrix.selectOption('webkit-desktop');
    await details.getByText('goto · 100 ms · 已重试 0 次', { exact: true }).waitFor();
    const [timeline, node] = await Promise.all([
      details.getByRole('heading', { name: 'Playwright 执行步骤时间轴' }).boundingBox(),
      details.getByRole('heading', { name: '检查页面节点' }).boundingBox(),
    ]);
    assert.ok(node.x > timeline.x && Math.abs(node.y - timeline.y) < 24);
    await rowContent.click();
    await details.waitFor({ state: 'detached' });
    await pager.getByText('第 2 / 2 页').waitFor();
    await eighthRow.getByRole('button', { name: '查看节点' }).press('Enter');
    assert.equal(await eighthRow.getByRole('button', { name: '收起节点' }).getAttribute('aria-expanded'), 'true');
    pendingAlertScope = true;
    await page.getByLabel('结果范围筛选').selectOption('alerts');
    await table.getByText('矩阵测试旅程 9', { exact: true }).waitFor();
    assert.equal(await table.locator('tbody tr').count(), 1);
    await page.getByLabel('结果范围筛选').selectOption('all');
    await pager.getByText('第 1 / 2 页').waitFor();
    await page.getByLabel('浏览器筛选').selectOption('firefox');
    await page.getByText('暂无符合条件的运行。').waitFor();
    await details.waitFor({ state: 'detached' });
    await page.getByLabel('浏览器筛选').selectOption('webkit');
    await pager.getByText('第 1 / 2 页').waitFor();
    await pager.getByRole('button', { name: '下一页' }).click();
    await eighthRow.getByRole('button', { name: runs[7].id.slice(0, 12), exact: true }).click();
    await page.getByRole('heading', { name: /全链路执行证据/ }).waitFor();
    assert.equal(await page.getByLabel('旅程 / 运行').inputValue(), runs[7].id);
  } finally {
    await browser.close();
  }
});

test('preview keeps task details inline and opens evidence for the clicked ID', { timeout: 20000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    page.setDefaultTimeout(5000);
    await page.goto(web.origin + '/?mode=preview');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.getByRole('button', { name: '任务调度与执行', exact: true }).click();
    await page.getByRole('button', { name: '新建巡检任务', exact: true }).click();
    await page.getByRole('button', { name: '立即启动巡检', exact: true }).click();
    const pager = page.getByRole('navigation', { name: '任务分页' });
    const scroller = page.getByRole('region', { name: '执行任务列表，可横向滚动' });
    const rows = scroller.locator('tbody tr');
    await pager.getByText('第 1 / 2 页').waitFor();
    assert.equal(await rows.count(), 7);
    await pager.getByRole('button', { name: '下一页' }).click();
    await pager.getByText('第 2 / 2 页').waitFor();

    const row = rows.first();
    const id = (await row.getByRole('cell').first().innerText()).trim();
    const cell = row.getByRole('cell').nth(1);
    const details = scroller.getByRole('region', { name: '节点详情' });
    await cell.click();
    await details.getByRole('heading', { name: 'Playwright 执行步骤时间轴' }).waitFor();
    assert.ok(await row.locator('xpath=following-sibling::tr[1]').getByRole('region', { name: '节点详情' }).isVisible());
    await cell.click();
    await details.waitFor({ state: 'detached' });
    await pager.getByText('第 2 / 2 页').waitFor();

    await row.getByRole('button', { name: id, exact: true }).click();
    assert.equal(await page.getByLabel('选择旅程运行').inputValue(), id);
  } finally {
    await browser.close();
  }
});
