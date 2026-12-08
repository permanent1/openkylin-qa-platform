import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';

const web = new URL(process.env.W1112_TEST_WEB_URL ?? 'http://127.0.0.1:5175');

test('explicit preview keeps dashboard filters and evidence inspection separate from the default live entry', { timeout: 90000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(6000);
    for (const search of ['?mode?=presentation', '?mode=preview']) {
      await page.goto(web.origin + '/' + search);
      await page.getByRole('button', { name: '登录', exact: true }).waitFor();
      const liveLink = page.getByRole('link', { name: '打开前端演示', exact: true });
      assert.equal(await liveLink.count(), 0);
    }
    await page.goto(web.origin + '/?mode=presentation');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    for (const platform of ['活动平台', '开发者构建平台', '软件生态平台']) {
      await page.getByRole('button', { name: new RegExp(platform) }).first().waitFor();
    }
    for (const label of ['通过率', '耗时', '失败归因', '双指标']) {
      const button = page.getByRole('group', { name: '趋势指标' }).getByRole('button', { name: label, exact: true });
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
    }
    for (const label of ['近 14 天', '近 30 天', '近 7 天']) {
      const button = page.getByRole('group', { name: '趋势时间范围' }).getByRole('button', { name: label, exact: true });
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
    }
    await page.getByRole('button', { name: '刷新', exact: true }).click();
    await page.getByRole('button', { name: '证据与缺陷中心', exact: true }).click();
    const select = page.getByLabel('选择旅程运行');
    const runs = await select.locator('option').evaluateAll((options) => options.map((option) => option.value));
    assert.ok(runs.length >= 3);
    for (const id of runs) {
      await select.selectOption(id);
      const timeline = page.locator('ol').filter({ has: page.getByRole('button', { pressed: true }) });
      const nodes = timeline.getByRole('button');
      const count = await nodes.count();
      assert.ok(count > 0);
      for (let position = 0; position < count; position++) {
        await nodes.nth(position).click();
        assert.equal(await nodes.nth(position).getAttribute('aria-pressed'), 'true');
        await page.getByRole('button', { name: /^检测规则结果/ }).click();
        await page.getByRole('heading', { name: '死链与跳转可用性检测' }).waitFor();
        await page.getByRole('button', { name: /^网络与控制台日志/ }).click();
        await page.getByRole('button', { name: /^视觉回归对比/ }).click();
        for (const label of ['并排对比', '差异高亮', '滑动对比']) {
          const button = page.getByRole('button', { name: label, exact: true });
          if (await button.isEnabled()) await button.click();
        }
      }
    }
    for (const label of ['导出 HTML 报告', '导出 JSON 证据包']) {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: label, exact: true }).click();
      assert.match((await download).suggestedFilename(), /\.(html|json)$/);
    }
    const baseline = page.getByRole('button', { name: '确认无误，更新为新基线', exact: true });
    if (await baseline.count() && await baseline.isEnabled()) {
      await baseline.click();
      await page.getByRole('button', { name: '示例基线已更新' }).waitFor();
    }
    await page.getByRole('button', { name: '任务调度与执行', exact: true }).click();
    await page.getByRole('button', { name: /^定时调度 Cron/ }).click();
    await page.getByRole('button', { name: '新建定时策略', exact: true }).click();
    await page.getByRole('heading', { name: '新建定时策略', exact: true }).waitFor();
    await page.getByRole('button', { name: '关闭定时策略表单', exact: true }).click();
    await page.getByRole('button', { name: /^CI \/ API 触发集成/ }).click();
    await page.getByText('Gitee CI / PR 质量门禁配置 (YAML)', { exact: true }).waitFor();
  } finally {
    await browser.close();
  }
});
