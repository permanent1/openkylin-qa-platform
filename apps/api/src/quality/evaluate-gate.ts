import type { GateCheck, GateRuleInput, GateStatus, GateSummary, QualityCheck, QualityStatus, RunState } from '@openkylin/contracts';

export type GateRun = {
  id: string; journeyId: string; status: RunState; durationMs: number | null;
  variants: { id: string; quality: QualityStatus; warningCount: number; checks: QualityCheck[]; missingBaseline: boolean }[];
};

export function evaluateGate(rule: GateRuleInput | null, runs: GateRun[]): GateSummary & { status: Exclude<GateStatus, 'PENDING'> } {
  const runIds = runs.map(({ id }) => id);
  if (!rule?.enabled) {
    return {
      status: 'SKIPPED', runIds, warningCount: 0,
      checks: [{ code: 'RULE_DISABLED', label: '启用门禁规则', status: 'SKIPPED', actual: rule ? '规则已停用' : '仓库尚未配置门禁规则', expected: '规则已启用' }],
    };
  }

  const required = rule.requiredJourneyIds.length ? runs.filter((run) => rule.requiredJourneyIds.includes(run.journeyId)) : runs;
  const missing = rule.requiredJourneyIds.filter((id) => !required.some(({ journeyId }) => id === journeyId));
  const failed = required.filter((run) => run.status !== 'PASSED' || !run.variants.length || run.variants.some(({ quality }) => quality === 'BLOCK'));
  const slowest = Math.max(0, ...required.map(({ durationMs }) => durationMs ?? 0));
  const undated = required.filter(({ durationMs }) => durationMs === null);
  const optionalFailures = runs.filter((run) => !required.includes(run) && (run.status !== 'PASSED' || run.variants.some(({ quality }) => quality === 'BLOCK')));
  const warningCount = optionalFailures.length + runs.reduce((sum, run) => sum + run.variants.reduce((total, variant) => total + variant.warningCount, 0), 0);
  const checks: GateCheck[] = [
    { code: 'REQUIRED_JOURNEYS', label: '必需旅程覆盖', status: missing.length || !required.length ? 'BLOCK' : 'PASS',
      actual: missing.length ? '缺少 ' + missing.join('、') : required.length, expected: rule.requiredJourneyIds.length || '至少 1 条' },
    { code: 'REQUIRED_RUNS', label: '必需运行结果', status: failed.length ? 'BLOCK' : 'PASS',
      actual: failed.length, expected: 0, runIds: failed.map(({ id }) => id) },
    { code: 'DURATION_LIMIT', label: '最长必需运行耗时（ms）', status: slowest > rule.maxDurationMs || undated.length ? 'BLOCK' : 'PASS',
      actual: undated.length ? '有必需运行缺少时长' : slowest, expected: rule.maxDurationMs,
      runIds: required.filter(({ durationMs }) => durationMs === null || durationMs > rule.maxDurationMs).map(({ id }) => id) },
  ];
  for (const check of rule.requiredChecks) {
    const missingCheck = required.filter(({ variants }) => !variants.length || variants.some(({ checks }) => !checks.includes(check)));
    checks.push({ code: 'REQUIRED_' + check, label: '必需检测 ' + check, status: missingCheck.length ? 'BLOCK' : 'PASS',
      actual: missingCheck.length, expected: 0, runIds: missingCheck.map(({ id }) => id) });
  }
  if (rule.requireApprovedVisualBaseline) {
    const noBaseline = required.filter(({ variants }) => !variants.length || variants.some(({ missingBaseline }) => missingBaseline));
    checks.push({ code: 'APPROVED_BASELINE', label: '批准的视觉基线', status: noBaseline.length ? 'BLOCK' : 'PASS',
      actual: noBaseline.length, expected: 0, runIds: noBaseline.map(({ id }) => id) });
  }
  if (optionalFailures.length) {
    checks.push({ code: 'OPTIONAL_RUNS', label: '非必需运行异常', status: 'WARN', actual: optionalFailures.length, expected: 0,
      runIds: optionalFailures.map(({ id }) => id) });
  }
  checks.push({ code: 'WARNING_LIMIT', label: '告警数量', status: warningCount > rule.maxWarningCount ? 'BLOCK' : warningCount ? 'WARN' : 'PASS',
    actual: warningCount, expected: rule.maxWarningCount });
  return { status: checks.some(({ status }) => status === 'BLOCK') ? 'BLOCK' : warningCount ? 'WARN' : 'PASS', checks, warningCount, runIds };
}
