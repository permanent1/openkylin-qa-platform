import type { MonitorState } from '@openkylin/contracts';

export function nextMonitorState(current: { state: MonitorState; failureStreak: number; recoveryStreak: number; confirmed?: boolean },
  outcome: string, failureThreshold: number, recoveryThreshold: number) {
  if (!['PASSED', 'FAILED', 'TIMED_OUT'].includes(outcome)) return current;
  if (outcome !== 'PASSED') {
    const failureStreak = current.failureStreak + 1;
    return { state: (current.state === 'DOWN' || (current.state === 'RECOVERING' && current.confirmed) || failureStreak >= failureThreshold ? 'DOWN' : 'SUSPECT') as MonitorState,
      failureStreak, recoveryStreak: 0 };
  }
  if (['SUSPECT', 'DOWN', 'RECOVERING'].includes(current.state)) {
    const recoveryStreak = current.recoveryStreak + 1;
    return { state: (recoveryStreak >= recoveryThreshold ? 'HEALTHY' : 'RECOVERING') as MonitorState, failureStreak: 0, recoveryStreak };
  }
  return { state: 'HEALTHY' as const, failureStreak: 0, recoveryStreak: 0 };
}

export function failureAttribution(reason: string | null) {
  if (reason === 'WORKER_LOST' || reason === 'QUEUE_TIMEOUT' || reason === 'QUEUE_EXPIRED') return 'RUNNER';
  if (reason && /^(NETWORK_ERROR|NAVIGATION_TIMEOUT|PAGE_RENDER_TIMEOUT|RUN_TIMEOUT)/.test(reason)) return 'NETWORK_UNCONFIRMED';
  if (reason && /^HTTP_/.test(reason)) return 'TARGET_HTTP';
  return 'ASSERTION_OR_CONFIGURATION';
}
