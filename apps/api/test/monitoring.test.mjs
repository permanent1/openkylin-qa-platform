import assert from 'node:assert/strict';
import test from 'node:test';
import { nextMonitorState, failureAttribution } from '../dist/monitoring/state.js';
import { retryDelayMs, retryAfterMs, transientHttp } from '../../runner/dist/retry.js';
test('confirmation and recovery use consecutive observations and cancellation cannot heal an incident', () => {
  let state = { state: 'UNKNOWN', failureStreak: 0, recoveryStreak: 0 };
  state = nextMonitorState(state, 'FAILED', 3, 2); assert.equal(state.state, 'SUSPECT');
  assert.deepEqual(nextMonitorState(state, 'CANCELLED', 3, 2), state);
  state = nextMonitorState(state, 'TIMED_OUT', 3, 2);
  state = nextMonitorState(state, 'FAILED', 3, 2); assert.equal(state.state, 'DOWN');
  state = nextMonitorState(state, 'PASSED', 3, 2); assert.equal(state.state, 'RECOVERING');
  state = nextMonitorState({ ...state, confirmed: true }, 'FAILED', 3, 2); assert.equal(state.state, 'DOWN');
  state = nextMonitorState(nextMonitorState(state, 'PASSED', 3, 2), 'PASSED', 3, 2); assert.equal(state.state, 'HEALTHY');
  const unconfirmed = nextMonitorState({ state: 'SUSPECT', failureStreak: 1, recoveryStreak: 0 }, 'PASSED', 3, 2);
  assert.equal(nextMonitorState(unconfirmed, 'FAILED', 3, 2).state, 'SUSPECT');
  assert.equal(nextMonitorState({ state: 'UNKNOWN', failureStreak: 0, recoveryStreak: 0 }, 'PASSED', 3, 2).state, 'HEALTHY');
});
test('transient HTTP and Retry-After have bounded backoff and preserve attribution uncertainty', () => {
  assert.deepEqual([retryDelayMs(0), retryDelayMs(1)], [2000, 5000]);
  for (const code of [502, 503, 504]) assert.equal(transientHttp(code), true);
  for (const code of [401, 403, 404, 429, 500]) assert.equal(transientHttp(code), false);
  assert.equal(retryAfterMs('120'), 120000); assert.equal(retryAfterMs(undefined), 1800000);
  assert.equal(retryAfterMs('invalid'), 1800000); assert.equal(retryAfterMs(new Date(10000).toUTCString(), 0), 10000);
  assert.equal(failureAttribution('HTTP_404'), 'TARGET_HTTP'); assert.equal(failureAttribution('WORKER_LOST'), 'RUNNER');
  assert.equal(failureAttribution('NAVIGATION_TIMEOUT'), 'NETWORK_UNCONFIRMED'); assert.equal(failureAttribution('TITLE_ASSERTION'), 'ASSERTION_OR_CONFIGURATION');
});
