import type { DashboardFilter, RunListItem } from '@openkylin/contracts';

export type TaskView = Pick<DashboardFilter, 'from' | 'to' | 'environmentId' | 'runnerArch' | 'q'> & { kind: 'all' | 'recent' | 'alerts'; runIds?: string[] };
export const taskViewLabel = (kind: TaskView['kind']) => ({ all: '健康通过率 · 执行明细', recent: '近 24 小时执行任务', alerts: '待处理回归告警' })[kind];
export function matchesTaskView(run: RunListItem, view: TaskView) {
  if (view.runIds) return view.runIds.includes(run.id);
  const at = Date.parse(run.createdAt);
  return at >= Date.parse(view.from) && at < Date.parse(view.to)
    && (view.kind !== 'alerts' || run.quality === 'WARN' || run.quality === 'BLOCK' || run.status === 'FAILED' || run.status === 'TIMED_OUT');
}
