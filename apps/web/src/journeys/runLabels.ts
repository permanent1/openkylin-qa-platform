import type { QualityStatus, RunState, RunSummary, RunTrigger, StepResult } from '@openkylin/contracts';

export const triggers: Record<RunTrigger, string> = { MANUAL: '手动触发', SCHEDULE: '定时调度', API: 'API 触发', CI: 'CI 触发' };

export const isStepWarning = (step: StepResult) => step.status === 'PASSED' && step.qualityWarning === true;
export const runDisplayStatus = (status: RunState, quality?: QualityStatus) =>
  status === 'PASSED' && (quality === 'WARN' || quality === 'BLOCK') ? quality : status;

export function triggerLabel(run: RunSummary) {
  if (run.mode === 'TRIAL') return run.journeyVersionId ? '版本试运行' : '草稿试运行';
  if (run.trigger === 'CI' && run.ci?.pullRequestNumber) return 'CI PR #' + run.ci.pullRequestNumber;
  return triggers[run.trigger] + (run.triggerMode === 'IMMEDIATE' ? ' · 立即执行' : '');
}
