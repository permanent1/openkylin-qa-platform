import assert from 'node:assert/strict';
import test from 'node:test';
import { readPublicSourceMatrix } from '../../web/src/journeys/sourceNodes.ts';

test('public launch respects the published wide viewport while keeping a single execution combination', () => {
  const wide = { id: 'desktop-wide', width: 1920, height: 1080 };
  assert.deepEqual(readPublicSourceMatrix(JSON.stringify({ runtime: { matrix: {
    browsers: ['chromium', 'firefox'], viewports: [wide, { id: 'mobile', width: 390, height: 844 }], runnerArch: 'arm64',
  } } })), { browsers: ['chromium'], viewports: [wide], runnerArch: 'arm64' });
  assert.deepEqual(readPublicSourceMatrix('runtime:\n  matrix:\n    browsers: [webkit]\n    viewports:\n      - id: desktop-wide\n        width: 1920\n        height: 1080'),
    { browsers: ['webkit'], viewports: [wide] });
  for (const source of ['', '{}', 'invalid: [', 'a'.repeat(65537),
    'runtime: {matrix: {browsers: [other], viewports: [{id: x, width: 1920, height: 1080}]}}',
    'runtime: {matrix: {browsers: [chromium], viewports: [{id: x, width: 9999, height: 1080}]}}',
    'runtime: {matrix: {browsers: [chromium], viewports: [{id: x, width: 1920, height: 0}]}}'])
    assert.equal(readPublicSourceMatrix(source), undefined);
});
