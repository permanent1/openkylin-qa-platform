import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { chromium } from 'playwright';

const web = new URL(process.env.W56_TEST_WEB_URL ?? 'http://127.0.0.1:5175');
assert.equal(web.hostname, '127.0.0.1');

test('journey table fits the viewport and paginates the filtered list', { timeout: 30000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(5000);
    const entries = Array.from({ length: 18 }, (_, index) => {
      const suffix = String(index + 1).padStart(2, '0');
      return {
        id: randomUUID(), slug: 'page-test-' + suffix, name: '分页验收 ' + suffix,
        persona: index < 9 ? '开发者' : '高校成员', enabled: true, revision: 1, currentVersionId: null,
        updatedAt: '2026-11-26T00:00:00Z', currentVersion: null, stepCount: null, siteChain: [], latestRun: null,
      };
    });
    await page.route('**/api/v1/journeys**', (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/api/v1/journeys' || pathname.endsWith('/versions')) {
        return route.fulfill({ json: { data: pathname === '/api/v1/journeys' ? entries : [], page: { nextCursor: null } } });
      }
      if (pathname.endsWith('/draft')) return route.fulfill({ status: 404, json: {} });
      return route.continue();
    });
    await page.goto(web.origin + '/?mode=live');
    await page.getByLabel('密码', { exact: true }).fill(process.env.DEV_ADMIN_PASSWORD ?? '123456');
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await page.getByRole('button', { name: '用户旅程与 DSL', exact: true }).click();
    const table = page.getByRole('table', { name: '用户旅程列表' });
    const pager = page.getByRole('navigation', { name: '旅程分页' });
    const next = pager.getByRole('button', { name: '下一页' });
    const prev = pager.getByRole('button', { name: '上一页' });
    const rows = table.locator('tbody tr');
    await pager.getByText('第 1 / 3 页').waitFor();
    assert.equal(await rows.count(), 7);
    assert.equal(await prev.isDisabled(), true);
    async function assertFits(targetPage, locator) {
      assert.ok(await locator.evaluate((element) => element.getBoundingClientRect().bottom <= window.innerHeight));
      assert.equal(await targetPage.locator('main').evaluate((main) => main.scrollTop), 0);
    }
    await assertFits(page, pager);
    await next.click();
    await pager.getByText('第 2 / 3 页').waitFor();
    assert.match(await rows.first().innerText(), /page-test-08/);
    await next.click();
    await pager.getByText('第 3 / 3 页').waitFor();
    assert.equal(await rows.count(), 4);
    assert.equal(await next.isDisabled(), true);
    await prev.click();
    await pager.getByText('第 2 / 3 页').waitFor();
    await page.getByRole('group', { name: '按目标角色筛选' }).getByRole('button', { name: /^高校成员/ }).click();
    await pager.getByText('第 1 / 2 页').waitFor();
    await next.click();
    await page.getByRole('searchbox', { name: '搜索旅程' }).fill('page-test-18');
    await pager.getByText('第 1 / 1 页').waitFor();
    assert.match(await rows.first().innerText(), /page-test-18/);
    await page.getByRole('searchbox', { name: '搜索旅程' }).fill('');
    await page.setViewportSize({ width: 1440, height: 530 });
    await page.waitForFunction(() => {
      const table = document.querySelector('[aria-label="用户旅程列表"]');
      const pager = document.querySelector('[aria-label="旅程分页"]');
      return table.tBodies[0].rows.length < 7 && pager.textContent.includes('第 1 /');
    });
    assert.ok(await rows.count() < 7);
    await assertFits(page, pager);
    await page.setViewportSize({ width: 390, height: 740 });
    await assertFits(page, pager);
    await page.getByRole('searchbox', { name: '搜索旅程' }).fill('no-matching-journey');
    await pager.getByText('共 0 条').waitFor();
    assert.ok(await next.isDisabled() && await prev.isDisabled());

    const preview = await browser.newPage({ viewport: { width: 1440, height: 520 } });
    await preview.goto(web.origin + '/?mode=preview');
    await preview.getByRole('button', { name: '登录', exact: true }).click();
    await preview.getByRole('button', { name: '用户旅程与 DSL', exact: true }).click();
    const previewPager = preview.getByRole('navigation', { name: '旅程分页' });
    await previewPager.getByText('第 1 / 2 页').waitFor();
    await assertFits(preview, previewPager);
    await previewPager.getByRole('button', { name: '下一页' }).click();
    await previewPager.getByText('第 2 / 2 页').waitFor();
  } finally { await browser.close(); }
});
