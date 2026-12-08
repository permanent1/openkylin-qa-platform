import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { communityPages } from './community-pages.mjs';

test('community profiles include the original six journeys and both additional personas', async () => {
  const { journeys, fixturePaths } = JSON.parse(await readFile(new URL('./community-journeys.json', import.meta.url), 'utf8'));
  assert.deepEqual(journeys.map(({ id }) => id), ['J01', 'J02', 'J03', 'J04', 'J05', 'J06', 'J07', 'J08']);
  assert.deepEqual(journeys.slice(-2).map(({ document }) => document.meta.persona), ['企业成员', '高校成员']);
  const nodes = new Set();
  const facilities = new Set();
  for (const { version, facilities: covered, document } of journeys) {
    assert.match(version, /^\d+\.\d+\.\d+$/);
    assert.equal(document.meta.readOnly, true);
    assert.equal(document.steps.length, 6);
    assert.ok(document.steps.some((step) => step.action === 'clickNavigation' && step.siteId !== step.destinationSiteId));
    assert.ok(document.steps.some((step) => step.action.startsWith('assert')));
    for (const step of document.steps) {
      assert.ok(!nodes.has(step.id), step.id);
      nodes.add(step.id);
      if (step.action === 'goto') assert.ok(fixturePaths[step.siteId].includes(step.path), step.path);
      if (step.action === 'clickNavigation') {
        assert.ok(fixturePaths[step.destinationSiteId].includes(step.expectedPathPrefix), step.expectedPathPrefix);
      }
    }
    for (const facility of covered) facilities.add(facility);
  }
  assert.equal(nodes.size, 48);
  assert.ok(facilities.size >= 6);
});

test('fixture paths exactly match the published profile and contain public read-only navigation', async () => {
  const { fixturePaths } = JSON.parse(await readFile(new URL('./community-journeys.json', import.meta.url), 'utf8'));
  const home = 'http://127.0.0.1:4175';
  const docs = 'http://127.0.0.1:4176';
  const rendered = communityPages(home, docs, (_title, _heading, content) => content);
  for (const [name, pages] of Object.entries(rendered)) {
    const key = name === 'home' ? 'fixture-home' : 'fixture-docs';
    assert.deepEqual(pages.map(([path]) => path), fixturePaths[key]);
    for (const [path, html] of pages) {
      assert.doesNotMatch(html, /<(?:form|script|input)\b|\bdownload\s*=/i, path);
      for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
        const target = new URL(href, name === 'home' ? home : docs);
        const site = target.origin === home ? 'fixture-home' : target.origin === docs ? 'fixture-docs' : null;
        assert.ok(site && fixturePaths[site].includes(target.pathname) && !target.search && !target.hash, href);
      }
    }
  }
});
