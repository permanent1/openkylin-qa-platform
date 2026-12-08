export const artifactKinds = ['SCREENSHOT_CURRENT', 'SCREENSHOT_FULL', 'SCREENSHOT_BASELINE', 'SCREENSHOT_DIFF', 'TRACE', 'DOM', 'DOM_DIFF', 'NETWORK', 'CONSOLE'] as const;
export type ArtifactKind = typeof artifactKinds[number];
export type Artifact = {
  id: string; kind: ArtifactKind; sizeBytes: number | null; sha256: string | null; expiresAt: string | null;
  availability: 'AVAILABLE' | 'NOT_CAPTURED' | 'UPLOAD_FAILED' | 'RESTRICTED' | 'EXPIRED';
};
export type Finding = {
  code: string; message: string; target?: string; level?: string; anchorText?: string;
  iconReview?: { policy: 'readability-v2'; label: 'Gitee' | 'AtomGit'; imageSha256: string };
  controlReview?: { policy: 'readability-v3'; label: '活动年份筛选' | '活动类型筛选' };
};

// Keep the runner's default readability policy and finding-level UI in sync.
export function isReadabilityWarning(finding: Pick<Finding, 'code' | 'level' | 'iconReview' | 'controlReview'>) {
  if (finding.code === 'button-name' && finding.iconReview?.policy === 'readability-v2') return false;
  if (finding.code === 'label' && finding.controlReview?.policy === 'readability-v3') return false;
  return finding.level === 'critical' && ['button-name', 'input-button-name', 'input-field-name', 'label', 'select-name'].includes(finding.code);
}
export type RuleResult = { rule: 'LINK' | 'DOM' | 'A11Y'; status: 'PASS' | 'WARN' | 'FAIL' | 'NOT_CAPTURED'; findings: Finding[] };
export type VisualResult = {
  status: 'MATCH' | 'DIFFERENT' | 'NO_BASELINE' | 'NOT_CAPTURED';
  baselineId: string | null; differenceBps: number | null; thresholdBps: number;
  ignoredRegions?: { x: number; y: number; width: number; height: number }[];
};
export type NetworkEntry = {
  method: 'GET' | 'HEAD' | 'POST'; url: string; status: number | null; error: string | null; offsetMs: number; durationMs: number;
};
export type ConsoleEntry = {
  level: 'info' | 'warning' | 'error'; message: string; offsetMs: number;
  source?: 'browser' | 'pageerror' | 'runner'; category?: 'policy' | 'browser' | 'website';
  url?: string; line?: number; column?: number;
};
export type AttemptEvidence = {
  attemptNo: number; rules: RuleResult[]; visual: VisualResult; artifacts: Artifact[];
  visualBaselineReview?: 'APPROVED' | 'SUPERSEDED' | null;
  networkCount: number; networkErrorCount: number; consoleErrorCount: number;
};
export type Baseline = {
  id: string; artifactId: string; browser: string; pageUrl: string; viewport: { width: number; height: number };
  status: 'CANDIDATE' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED'; createdAt: string; decidedAt: string | null; reason: string | null;
};
