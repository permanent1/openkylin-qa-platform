import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright';
import { auditAccessibility } from '../../runner/dist/accessibility.js';
import { isReadabilityWarning } from '@openkylin/contracts';

// Public logos saved from https://id.openkylin.top/login on 2026-12-08.
// Offline fixtures verify image content, without calling any login provider.
const images = Object.fromEntries(await Promise.all(['gitee', 'atomgit'].map(async id =>
  [id, 'data:image/png;base64,' + (await readFile(new URL(`../../runner/test/fixtures/${id}-login.png`, import.meta.url))).toString('base64')])));
const button = (id, source = images[id], style = '') =>
  `<button id="${id}" class="button-${id}"><img style="${style}" src="${source}"></button>`;

test('reviewed public login icons are advisory while axe findings and other unnamed controls remain intact', async t => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    let content = '';
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body:
      '<!doctype html><html lang="zh"><title>Login</title><main><h1>登录</h1>' + content + '</main></html>' }));
    const audit = async (html, url = 'https://id.openkylin.top/login', policy = 'readability-v2') => {
      content = html;
      await page.goto(url);
      await page.locator('img').evaluateAll(imgs => Promise.all(imgs.map(i => i.decode().catch(() => {}))));
      return auditAccessibility(page, policy);
    };
    await t.test('both verified logos retain raw critical button-name findings as advice', async () => {
      const result = await audit(button('gitee') + button('atomgit'));
      assert.equal(result.status, 'PASS');
      const names = result.findings.filter(f => f.code === 'button-name');
      assert.equal(names.length, 2);
      assert.deepEqual(names.map(f => f.target), ['#gitee', '#atomgit']);
      for (const finding of names) {
        assert.equal(finding.level, 'critical');
        assert.match(finding.message, /discernible text/);
        assert.equal(finding.iconReview.policy, 'readability-v2');
        assert.match(finding.iconReview.imageSha256, /^[a-f0-9]{64}$/);
        assert.equal(isReadabilityWarning(finding), false);
      }
    });
    await t.test('legacy policy retains original warning', async () => {
      const result = await audit(button('gitee'), undefined, 'readability-v1');
      assert.equal(result.status, 'WARN');
      assert.equal(result.findings.find(f => f.code === 'button-name').iconReview, undefined);
    });
    await t.test('an unknown button in the same axe group still warns', async () => {
      const result = await audit(button('gitee') + '<button id="unknown"></button>');
      assert.equal(result.status, 'WARN');
      const names = result.findings.filter(f => f.code === 'button-name');
      assert.equal(names.length, 2);
      assert.equal(names.filter(isReadabilityWarning).length, 1);
      assert.equal(names.find(f => f.target === '#unknown').iconReview, undefined);
    });
    await t.test('a recognised ID with replaced, hidden or broken artwork still warns', async () => {
      const other = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3ioAAAAASUVORK5CYII=';
      for (const html of [button('gitee', other), button('gitee', images.gitee, 'visibility:hidden'),
        button('gitee', images.gitee, 'opacity:0'), button('gitee', 'data:image/png;base64,broken')]) {
        const result = await audit(html);
        assert.equal(result.status, 'WARN');
        assert.equal(result.findings.find(f => f.code === 'button-name').iconReview, undefined);
      }
    });
    await t.test('matching logo on an unrelated origin or page does not qualify', async () => {
      for (const url of ['https://elsewhere.test/login', 'https://id.openkylin.top/profile'])
        assert.equal((await audit(button('gitee'), url)).status, 'WARN');
    });
    await t.test('adding a real accessible name passes without an exception', async () => {
      const result = await audit(button('gitee').replace('<button ', '<button aria-label="使用 Gitee 登录" '));
      assert.equal(result.status, 'PASS');
      assert.equal(result.findings.some(f => f.code === 'button-name'), false);
    });
    const calendarUrl = 'https://www.openkylin.top/dynamic/schedules.html';
    const filter = (id, text, readonly = true, style = '') => `<div class="schedule_select"><div class="el-select__input-wrapper is-hidden"><input id="${id}" type="text" class="el-select__input" role="combobox" ${readonly ? 'readonly' : ''}></div><span class="el-select__placeholder" style="${style}">${text}</span></div>`;
    const calendar = (html) => '<div class="schedule_search">' + html + '</div>';
    await t.test('reviewed calendar selectors keep raw label findings as advisory in v3', async () => {
      const html = calendar(filter('random-year-id', '2026') + filter('random-type-id', '请选择活动类型'));
      const result = await audit(html, calendarUrl, 'readability-v3');
      assert.equal(result.status, 'PASS');
      const labels = result.findings.filter(f => f.code === 'label');
      assert.equal(labels.length, 2);
      assert.deepEqual(labels.map(f => f.controlReview.label), ['活动年份筛选', '活动类型筛选']);
      assert.ok(labels.every(f => f.level === 'critical' && !isReadabilityWarning(f)));
      assert.equal((await audit(html, calendarUrl, 'readability-v2')).status, 'WARN');
    });
    await t.test('editable, unknown, invisible or off-page calendar inputs still warn', async () => {
      for (const html of [filter('year', '2026', false), filter('year', '未知用途'), filter('year', '2026', true, 'display:none')])
        assert.equal((await audit(calendar(html), calendarUrl, 'readability-v3')).status, 'WARN');
      for (const url of ['https://elsewhere.test/dynamic/schedules.html', 'https://www.openkylin.top/other.html'])
        assert.equal((await audit(calendar(filter('year', '2026')), url, 'readability-v3')).status, 'WARN');
      const mixed = await audit(calendar(filter('year', '2026')) + '<input id="unknown">', calendarUrl, 'readability-v3');
      assert.equal(mixed.status, 'WARN');
      assert.equal(mixed.findings.filter(isReadabilityWarning).length, 1);
    });
    await t.test('v3 continues to recognise the previously reviewed Gitee icon', async () => {
      const result = await audit(button('gitee'), undefined, 'readability-v3');
      assert.equal(result.status, 'PASS');
      assert.equal(result.findings.find(f => f.code === 'button-name').iconReview.label, 'Gitee');
    });
  } finally { await browser.close(); }
});
