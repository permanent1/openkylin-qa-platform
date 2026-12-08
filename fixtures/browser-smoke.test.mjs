import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, firefox, webkit } from 'playwright';

const homeOrigin = new URL(process.env.FIXTURE_HOME_ORIGIN ?? 'http://127.0.0.1:4175').origin;
const docsOrigin = new URL(process.env.FIXTURE_DOCS_ORIGIN ?? 'http://127.0.0.1:4176').origin;

for (const browserType of [chromium, firefox, webkit]) {
  test(`${browserType.name()} follows both directions across the two controlled origins`, { timeout: 30_000 }, async () => {
    assert.notEqual(homeOrigin, docsOrigin);
    const browser = await browserType.launch();
    try {
      const page = await browser.newPage();
      await page.goto(homeOrigin);
      await page.getByRole('heading', { name: '受控官网' }).waitFor();
      await page.getByRole('link', { name: '阅读安装指南' }).click();
      await page.getByRole('heading', { name: '安装指南' }).waitFor();
      assert.equal(page.url(), `${docsOrigin}/guide`);
      assert.equal(await page.locator('#system-requirements').textContent(), '本地文档的固定断言样例。');
      await page.getByRole('link', { name: '返回受控官网' }).click();
      await page.getByRole('heading', { name: '受控官网' }).waitFor();
      assert.equal(page.url(), `${homeOrigin}/`);
      console.log(`${browserType.name()} ${browser.version()}`);
    } finally {
      await browser.close();
    }
  });
}

test('controlled fixtures reproduce a missing link and an out-of-scope redirect', async () => {
  const [missing, redirect, write] = await Promise.all([
    fetch(`${docsOrigin}/missing`, { method: 'HEAD' }),
    fetch(`${docsOrigin}/out-of-scope`, { redirect: 'manual' }),
    fetch(homeOrigin, { method: 'POST' }),
  ]);
  assert.equal(missing.status, 404);
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), 'https://outside.example.invalid/');
  await redirect.body?.cancel();
  assert.equal(write.status, 405);
  assert.equal(write.headers.get('allow'), 'GET, HEAD');
});
