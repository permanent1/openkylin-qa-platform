import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateGate } from '../dist/quality/evaluate-gate.js';

const rules = { enabled: true, requiredJourneyIds: [], requiredChecks: ['DOM'],
  maxWarningCount: 2, maxDurationMs: 1000, requireApprovedVisualBaseline: false };
const run = { id: 'run', journeyId: 'journey', status: 'PASSED', durationMs: 400, variants: [
  { id: 'browser', quality: 'PASS', warningCount: 0, checks: ['DOM'], missingBaseline: true },
] };
const evaluate = (changes = {}, runs = [run]) => evaluateGate({ ...rules, ...changes }, runs);

test('gate evaluates success, warning allowance, and warning overflow', () => {
  assert.equal(evaluate().status, 'PASS');
  const warning = { ...run, variants: [{ ...run.variants[0], warningCount: 2, quality: 'WARN' }] };
  assert.equal(evaluate({}, [warning]).status, 'WARN');
  const result = evaluate({ maxWarningCount: 1 }, [warning]);
  assert.equal(result.status, 'BLOCK');
  assert.ok(result.checks.some(({ code, actual }) => code === 'WARNING_LIMIT' && actual === 2));
});

test('required runs, checks, timing, and baseline must all be satisfied', () => {
  assert.equal(evaluate({ requiredJourneyIds: ['missing'] }).status, 'BLOCK');
  assert.equal(evaluate({ requiredChecks: ['LINK'] }).status, 'BLOCK');
  assert.equal(evaluate({ maxDurationMs: 399 }).status, 'BLOCK');
  assert.equal(evaluate({ requireApprovedVisualBaseline: true }).status, 'BLOCK');
  for (const status of ['CANCELLED', 'FAILED', 'TIMED_OUT']) assert.equal(evaluate({}, [{ ...run, status }]).status, 'BLOCK');
  assert.equal(evaluate({ requiredJourneyIds: ['journey'] }, [run, { ...run, id: 'optional', journeyId: 'other', status: 'FAILED' }]).status, 'WARN');
});

test('a missing or explicitly disabled rule records a skip', () => {
  assert.equal(evaluateGate(null, [run]).status, 'SKIPPED');
  assert.equal(evaluate({ enabled: false }).status, 'SKIPPED');
});
