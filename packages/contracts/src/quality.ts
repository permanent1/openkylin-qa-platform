export const qualityChecks = ['LINK', 'DOM', 'A11Y', 'VISUAL'] as const;
export type QualityCheck = typeof qualityChecks[number];
export type QualityStatus = 'PASS' | 'WARN' | 'BLOCK' | 'UNKNOWN';
export type GateStatus = 'PENDING' | 'PASS' | 'WARN' | 'BLOCK' | 'SKIPPED';

export type GateRuleInput = {
  name: string;
  repository: string;
  enabled: boolean;
  requiredJourneyIds: string[];
  requiredChecks: QualityCheck[];
  maxWarningCount: number;
  maxDurationMs: number;
  requireApprovedVisualBaseline: boolean;
};

export type GateRule = GateRuleInput & { id: string; version: number; updatedAt: string };
export type GateCheck = {
  code: string; label: string; status: 'PASS' | 'WARN' | 'BLOCK' | 'SKIPPED';
  actual: number | string; expected: number | string; runIds?: string[];
};
export type GateSummary = { checks: GateCheck[]; warningCount: number; runIds: string[] };
export type GateReview = {
  id: string; batchId: string; repository: string; commitSha: string; ref: string; pullRequestNumber: number | null;
  ruleId: string | null; ruleVersion: number | null; rule: GateRuleInput | null; status: GateStatus;
  createdAt: string; finishedAt: string | null; summary: GateSummary | null;
};
