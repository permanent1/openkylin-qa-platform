import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';

test('DSL retains the original platform and resolves shared origins by approved path', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(process.env.W1112_TEST_WEB_URL ?? 'http://127.0.0.1:5175');
    const result = await page.evaluate(async () => {
      const { createStep, liveJourneySource } = await import('/src/journeys/creationSource.ts');
      const origin = 'https://www.openkylin.top';
      const home = { id: 'home', slug: 'public-home', enabled: true, healthPath: '/index-cn.html', allowedReadPaths: ['/index-cn.html', '/shared'] };
      const build = { id: 'build', slug: 'public-build', enabled: true, healthPath: '/developers/index-cn.html', allowedReadPaths: ['/developers/index-cn.html', '/shared'] };
      const environment = { siteOrigins: { home: origin, build: origin }, defaults: {} };
      function generate(path, original, sites = [home, build]) {
        const first = { ...createStep(1, 'goto', '首页', origin + path), original };
        const form = { slug: 'test', name: '测试', persona: '开发者', steps: [first, createStep(2, 'assertTitle', '标题')] };
        const generated = liveJourneySource(form, environment, sites, undefined, 'json');
        return { document: JSON.parse(generated.source), problem: generated.problem };
      }
      return {
        edited: generate('/index-cn.html', { siteId: 'public-home' }),
        reordered: generate('/index-cn.html', { siteId: 'public-home' }, [build, home]),
        retained: generate('/shared', { siteId: 'public-home' }),
        moved: generate('/developers/index-cn.html', { siteId: 'public-home' }),
        ambiguous: generate('/shared'),
      };
    });
    for (const key of ['edited', 'reordered', 'retained']) {
      assert.deepEqual(result[key].document.steps.map(step => step.siteId), ['public-home', 'public-home']);
      assert.equal(result[key].problem, '');
    }
    assert.equal(result.moved.document.steps[0].siteId, 'public-build');
    assert.ok(result.ambiguous.problem);
  } finally { await browser.close(); }
});
