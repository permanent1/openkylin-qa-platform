import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
const source = await readFile(new URL('../src/evidence/assessment.ts', import.meta.url), 'utf8');
const module = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { assessEvidence } = await import('data:text/javascript;base64,' + Buffer.from(module).toString('base64'));
const node = (page, target, review = null) => ({ status: 'PASSED', finalUrl: page, step: { siteId: 'site' },
  evidence: [{ visual: { status: 'NO_BASELINE' }, visualBaselineReview: review,
    rules: [{ rule: 'A11Y', status: 'WARN', findings: [{ code: 'image-alt', target }] },
      { rule: 'LINK', findings: [{ code: 'LINKS_SKIPPED' }] }] }] });
test('deduplicates a repeated page finding without merging other pages or targets and separates baseline work', () => {
  const report = assessEvidence([node('https://a.test/', 'img'), node('https://a.test/', 'img', 'APPROVED'),
    node('https://b.test/', 'img'), node('https://a.test/', 'logo'), { status: 'TIMED_OUT', step: {} }]);
  assert.equal(report.executed, 4); assert.equal(report.failed, 1);
  assert.equal(report.pendingBaselines, 3); assert.equal(report.issues.length, 3);
  assert.equal(report.issues[0].occurrences, 2);
  assert.deepEqual(assessEvidence([]).issues, []);
});
