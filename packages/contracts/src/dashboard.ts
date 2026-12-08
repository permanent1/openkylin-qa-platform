import type { BrowserEngine, RunState, RunTrigger, RunnerArchitecture } from './journeys.js';

export type DashboardQuality = 'PASS' | 'WARN' | 'BLOCK' | 'UNKNOWN';
export type DashboardCategory = 'LINK' | 'DOM' | 'A11Y' | 'VISUAL';
export type DashboardFilter = {
  from: string;
  to: string;
  timeZone: string;
  granularity: 'hour' | 'day';
  environmentId: string | null;
  runnerArch: RunnerArchitecture | null;
  q: string;
  recentSiteId: string | null;
};

export type DashboardMetrics = {
  sampleCount: number;
  passed: number;
  passRate: number | null;
  avgDurationMs: number | null;
  durationSampleCount: number;
};

export type DashboardSummary = DashboardMetrics & {
  runCount: number;
  variantCount: number;
  journeyCount: number;
  siteCount: number;
  alertCount: number;
  runsLast24h: Record<RunTrigger, number>;
  statusCounts: Record<RunState, number>;
  categories: Record<DashboardCategory, number>;
};

export type DashboardTrendPoint = DashboardMetrics & {
  at: string;
  categories: Record<DashboardCategory, number>;
};

export type DashboardSite = {
  id: string;
  name: string;
  slug: string;
  origin: string | null;
  facilityKind: string;
  status: 'HEALTHY' | 'DEGRADED' | 'FAILED' | 'UNOBSERVED';
  sampleCount: number;
  failedCount: number;
  warningCount: number;
  availabilityRate: number | null;
  linkIssueCount: number | null;
  a11yIssueCount: number | null;
  checkedAt: string | null;
  avgResponseMs: number | null;
  failureSummary: string | null;
  latestRunId: string | null;
};

export type DashboardRun = {
  id: string;
  journeyName: string;
  environmentName: string;
  trigger: RunTrigger;
  pullRequestNumber: number | null;
  browsers: BrowserEngine[];
  runnerArchitectures: RunnerArchitecture[];
  passedSteps: number;
  warningSteps: number;
  totalSteps: number;
  status: RunState;
  quality: DashboardQuality;
  variantCount: number;
  durationMs: number | null;
  elapsedMs: number | null;
  createdAt: string;
};

export type DashboardJourney = {
  id: string;
  name: string;
  persona: string;
  stepCount: number;
  passRate: number | null;
  sampleCount: number;
  passed: number;
  warningCount: number;
  latestRunIds: string[];
};

export type DashboardCurrentHealth = {
  // One latest terminal run per enabled journey/environment, all its variants.
  journeyCount: number;
  healthyCount: number;
  alertCount: number;
  passRate: number | null;
  runIds: string[];
  alertRunIds: string[];
  categories: Record<DashboardCategory, number>;
};

export type Dashboard = {
  filters: DashboardFilter;
  summary: DashboardSummary;
  currentHealth: DashboardCurrentHealth;
  sites: DashboardSite[];
  journeys: DashboardJourney[];
  trend: DashboardTrendPoint[];
  recentRuns: DashboardRun[];
};

export type DashboardRunner = {
  arch: RunnerArchitecture;
  browsers: BrowserEngine[];
  online: boolean;
  workerCount: number;
  capacity: number;
  active: number;
  lastHeartbeatAt: string | null;
};
