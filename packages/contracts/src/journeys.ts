import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';
import type { Artifact, AttemptEvidence } from './evidence.js';
import type { GateStatus, QualityStatus } from './quality.js';
import { defaultsPatch, idSchema } from './catalog.js';

const closed = { additionalProperties: false } as const;
export const dslVersion = '1.0.0';
export const journeySlug = Type.String({ pattern: '^[a-z0-9]+(?:-[a-z0-9]+)*$', maxLength: 64 });
const title = Type.String({ minLength: 1, maxLength: 100, pattern: '\\S' });
const text = Type.String({ minLength: 1, maxLength: 500 });
const role = Type.Union(
  (['link', 'heading', 'navigation', 'main', 'button', 'textbox', 'list', 'listitem', 'region', 'article'] as const)
    .map((item) => Type.Literal(item)),
);
const path = Type.String({ pattern: '^/(?!/)[A-Za-z0-9/_.~-]*$', maxLength: 240 });
const locator = Type.Union([
  Type.Object({ role, name: Type.Optional(text), exact: Type.Optional(Type.Boolean()) }, closed),
  Type.Object({ testId: text }, closed), Type.Object({ text, exact: Type.Optional(Type.Boolean()) }, closed),
  Type.Object({ label: text, exact: Type.Optional(Type.Boolean()) }, closed), Type.Object({ css: text }, closed),
]);
const commonStep = {
  id: journeySlug, name: title, siteId: journeySlug,
  timeoutMs: Type.Optional(Type.Integer({ minimum: 1000, maximum: 120000 })),
  maxRetries: Type.Optional(Type.Integer({ minimum: 0, maximum: 5 })),
};
export const dslSteps = {
  goto: Type.Object({ ...commonStep, action: Type.Literal('goto'), path }, closed),
  clickNavigation: Type.Object({ ...commonStep, action: Type.Literal('clickNavigation'), destinationSiteId: journeySlug, locator, expectedPathPrefix: path }, closed),
  assertVisible: Type.Object({ ...commonStep, action: Type.Literal('assertVisible'), locator }, closed),
  assertText: Type.Object({ ...commonStep, action: Type.Literal('assertText'), locator, expectedText: text,
    match: Type.Union([Type.Literal('equals'), Type.Literal('contains')]) }, closed),
  assertTitle: Type.Object({ ...commonStep, action: Type.Literal('assertTitle'), expectedText: text,
    match: Type.Union([Type.Literal('equals'), Type.Literal('contains')]) }, closed),
  assertUrl: Type.Object({ ...commonStep, action: Type.Literal('assertUrl'), expectedPathPrefix: path }, closed),
};
const viewport = Type.Object({ id: journeySlug, width: Type.Integer({ minimum: 320, maximum: 2560 }), height: Type.Integer({ minimum: 300, maximum: 2160 }) }, closed);
export type Viewport = Static<typeof viewport>;
export const desktopViewport: Viewport = { id: 'desktop', width: 1440, height: 900 };
export const browsers = ['chromium', 'firefox', 'webkit'] as const;
export const runnerArchitectures = ['x86_64', 'arm64', 'riscv64'] as const;
export type BrowserEngine = typeof browsers[number];
export type RunnerArchitecture = typeof runnerArchitectures[number];
export const stageMatrixSchema = Type.Object({
  browsers: Type.Array(Type.Union(browsers.map((browser) => Type.Literal(browser))), { minItems: 1, maxItems: 3, uniqueItems: true }),
  viewports: Type.Array(viewport, { minItems: 1, maxItems: 3, uniqueItems: true }),
  runnerArch: Type.Optional(Type.Union(runnerArchitectures.map((arch) => Type.Literal(arch)))),
}, closed);
export type RunMatrix = Static<typeof stageMatrixSchema>;
const runtime = Type.Object({
  ...defaultsPatch.properties, matrix: Type.Optional(stageMatrixSchema),
}, closed);
export const dslDocumentFields = {
  schemaVersion: Type.Literal(dslVersion),
  meta: Type.Object({ id: journeySlug, name: title, persona: title, readOnly: Type.Literal(true) }, closed),
  allowedSites: Type.Array(journeySlug, { minItems: 1, maxItems: 8, uniqueItems: true }),
  runtime: Type.Optional(runtime),
};
export const dslV1Schema = Type.Object({
  ...dslDocumentFields,
  steps: Type.Array(Type.Union(Object.values(dslSteps)), { minItems: 1, maxItems: 40 }),
}, { ...closed, $id: 'urn:openkylin:journey:1.0.0' });
export type DslDocument = Static<typeof dslV1Schema>;
export type DslStep = DslDocument['steps'][number];
export type Locator = Static<typeof locator>;

const source = Type.String({ minLength: 1, maxLength: 65536 });
const format = Type.Union([Type.Literal('yaml'), Type.Literal('json')]);
export const dslSourceInput = Type.Object({ source, format }, closed);
export type DslSource = Static<typeof dslSourceInput>;
export const validateJourneyInput = Type.Object({ source, format, environmentId: idSchema }, closed);
export const journeyInput = Type.Object({ slug: journeySlug, name: title, persona: title }, closed);
export const journeyCreateInput = Type.Object({ ...journeyInput.properties, draft: Type.Optional(validateJourneyInput) }, closed);
export const journeyPatch = Type.Partial(Type.Object({ name: title, persona: title, enabled: Type.Boolean() }, closed), { ...closed, minProperties: 1 });
export type JourneyInput = Static<typeof journeyInput>;
export type JourneyCreateInput = Static<typeof journeyCreateInput>;
export const draftInput = Type.Object({
  source, format, baseVersionId: Type.Optional(Type.Union([idSchema, Type.Null()])), environmentId: Type.Optional(idSchema),
}, closed);
export const publishInput = Type.Object({
  source, format, schemaVersion: Type.Literal(dslVersion),
  version: Type.String({ maxLength: 40, pattern: '^\\d+\\.\\d+\\.\\d+(?:-[a-zA-Z0-9.-]+)?$' }),
  validationEnvironmentId: idSchema, notes: Type.Optional(Type.String({ maxLength: 500 })),
}, closed);
export type PublishInput = Static<typeof publishInput>;

export type DslDiagnostic = { path: string; line: number; column: number; code: string; message: string };
export type PlanStep = DslStep & { timeoutMs: number; maxRetries: number; line: number };
export type CompiledPlan = {
  schemaVersion: typeof dslVersion; compilerVersion: string; viewport: Viewport; matrix?: RunMatrix;
  environmentId: string; revisionId: string; sitePolicies: Record<string, { origin: string; paths: string[]; rateLimitPerSec: number }>;
  executionOptions: { stepTimeoutMs: number; runTimeoutMs: number; maxRetries: number; maxConcurrent: number; rateLimitPerSec: number; visualThresholdBps: number; accessibilityPolicy?: 'readability-v1' | 'readability-v2' | 'readability-v3' };
  steps: PlanStep[];
};
export type DslValidation =
  | { valid: false; diagnostics: DslDiagnostic[]; compiledSummary: null }
  | { valid: true; diagnostics: []; compiledSummary: { stepCount: number; planHash: string; executionOptions: CompiledPlan['executionOptions'] } };
export type Journey = JourneyInput & { id: string; enabled: boolean; revision: number; currentVersionId: string | null; updatedAt: string };
export const journeyPersonas = ['社区小白', '社区爱好者', '开发者', '企业成员', '高校成员'] as const;
export type JourneyListEntry = Journey & {
  currentVersion: string | null;
  stepCount: number | null;
  validationEnvironmentId: string | null;
  siteChain: { id: string; name: string; slug: string; origin: string | null }[];
  latestRun: { id: string; status: RunState; qualityWarning: boolean; qualityBlock: boolean } | null;
};
export type JourneyDraft = DslSource & {
  journeyId: string; revision: number; baseVersionId: string | null; updatedAt: string; validation?: DslValidation;
};
export type JourneyVersion = DslSource & {
  id: string; journeyId: string; version: string; schemaVersion: string; sourceSha256: string; semanticSha256: string;
  author: string; notes: string; steps: PlanStep[]; publishedAt: string;
};
export type VersionDiff = {
  from: { version: string; source: string }; to: { version: string; source: string };
  added: string[]; removed: string[]; changed: string[];
};

const standard = Type.Object({ journeyVersionId: idSchema }, closed);
const trialDraft = Type.Object({ draft: Type.Object({ journeyId: idSchema, source, format, schemaVersion: Type.Literal(dslVersion) }, closed) }, closed);
export const repositorySchema = Type.String({ pattern: '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$', maxLength: 140 });
export const ciContextSchema = Type.Object({
  repository: repositorySchema, commitSha: Type.String({ pattern: '^[a-fA-F0-9]{40}$' }),
  ref: Type.String({ pattern: '^refs/(heads|tags|pull)/[A-Za-z0-9_./-]+$', maxLength: 240 }),
  pullRequestNumber: Type.Optional(Type.Integer({ minimum: 1, maximum: 2147483647 })), gateRuleId: Type.Optional(idSchema),
}, closed);
export type CiContext = Static<typeof ciContextSchema>;
const runConfig = {
  environmentId: idSchema,
  matrix: Type.Optional(stageMatrixSchema),
  runtimeOverrides: Type.Optional(defaultsPatch),
};
export const scheduleTemplateSchema = Type.Object({
  ...runConfig, journeys: Type.Array(standard, { minItems: 1, maxItems: 5, uniqueItems: true }),
}, closed);
export type ScheduleTemplate = Static<typeof scheduleTemplateSchema>;
export const runBatchInput = Type.Object({
  ...runConfig, journeys: Type.Array(Type.Union([standard, trialDraft]), { minItems: 1, maxItems: 5, uniqueItems: true }),
  trigger: Type.Union([Type.Literal('MANUAL'), Type.Literal('API'), Type.Literal('CI')]),
  mode: Type.Union([Type.Literal('STANDARD'), Type.Literal('TRIAL')]),
  ci: Type.Optional(ciContextSchema),
}, closed);
export type RunBatchInput = Static<typeof runBatchInput>;
export type RunTrigger = RunBatchInput['trigger'] | 'SCHEDULE';
export const scheduleTimingSchema = Type.Object({
  cron: Type.String({ minLength: 9, maxLength: 120 }),
  timeZone: Type.String({ minLength: 1, maxLength: 64 }),
}, closed);
export const scheduleInput = Type.Object({
  ...scheduleTimingSchema.properties, name: title, enabled: Type.Boolean(), template: scheduleTemplateSchema,
}, closed);
export type ScheduleInput = Static<typeof scheduleInput>;
export type Schedule = ScheduleInput & {
  id: string; revision: number; nextRunAt: string | null; lastPlannedAt: string | null; lastBatchId: string | null;
  lastOutcome: 'ENQUEUED' | 'SKIPPED_OVERLAP' | 'SKIPPED_MISSED' | 'FAILED' | null; lastError: string | null;
};
export const runStates = ['PENDING', 'QUEUED', 'RUNNING', 'PASSED', 'FAILED', 'TIMED_OUT', 'CANCELLED'] as const;
export type RunState = typeof runStates[number];
export type Batch = { batchId: string; status: RunState; runIds: string[]; statusUrl: string;
  gate?: { id: string; status: GateStatus; ruleVersion: number | null; reviewUrl: string } };
export type RunSummary = {
  quality?: QualityStatus;
  id: string; batchId: string; journeyId: string; journeyName: string; journeyVersionId: string | null;
  version: string | null; sourceSha256: string; environmentName: string; mode: 'STANDARD' | 'TRIAL'; status: RunState;
  trigger: RunTrigger; triggerMode: 'PLANNED' | 'IMMEDIATE' | null; ci: CiContext | null;
  cancelRequestedAt: string | null; previousRunId: string | null;
  createdAt: string; startedAt: string | null; finishedAt: string | null; durationMs: number | null;
};
export type RunListItem = RunSummary & {
  matrix: { browsers: BrowserEngine[]; viewports: Viewport[]; runnerArchitectures: RunnerArchitecture[] };
  progress: {
    total: number; passed: number; failed: number; timedOut: number; cancelled: number; skipped: number;
    warnings: number; missingBaselines: number;
    reason: string | null;
  };
};
export type RunDetail = RunSummary & {
  environmentRevisionId: string; planHash: string; executionOptions: CompiledPlan['executionOptions'];
  variants: { id: string; browser: BrowserEngine; viewport: Viewport; runnerArch: RunnerArchitecture; status: RunState;
    reviewQuality?: QualityStatus; reason: string | null; artifacts?: Artifact[]; queueRetryCount?: number; queueDeadlineAt?: string | null }[];
  retryCount: number; timeoutReason: string | null;
};
export type StepAttempt = {
  attemptNo: number; status: 'PASSED' | 'FAILED' | 'TIMED_OUT' | 'CANCELLED'; startedAt: string; finishedAt: string; durationMs: number;
  timeoutMs: number; errorCode: string | null; retryable: boolean;
};
export type StepResult = {
  id: string; position: number; status: 'PENDING' | 'RUNNING' | 'PASSED' | 'FAILED' | 'TIMED_OUT' | 'CANCELLED' | 'SKIPPED';
  step: PlanStep; durationMs: number | null; finalUrl: string | null; reason: string | null;
  attempts: StepAttempt[]; retryCount: number;
  nextRetryAt?: string | null;
  qualityWarning?: boolean;
  missingBaseline?: boolean;
  evidence?: AttemptEvidence[];
};

export const journeyQueueName = 'openkylin-journeys-v1';
export function executionQueue(arch: RunnerArchitecture, engine: BrowserEngine) {
  return arch === 'x86_64' && engine === 'chromium' ? journeyQueueName : [journeyQueueName, arch, engine].join('-');
}
export const queueJobSchema = Type.Object({ schemaVersion: Type.Literal(1), runId: idSchema, variantId: idSchema }, closed);
export type QueueJob = Static<typeof queueJobSchema>;

export function readFixtureOrigins(env: { FIXTURE_HOME_ORIGIN?: string; FIXTURE_DOCS_ORIGIN?: string }) {
  const home = env.FIXTURE_HOME_ORIGIN ?? 'http://127.0.0.1:4175';
  const docs = env.FIXTURE_DOCS_ORIGIN ?? 'http://127.0.0.1:4176';
  if (home === docs || [home, docs].some((value) => !/^http:\/\/127\.0\.0\.1:[1-9]\d{1,4}$/.test(value) || !URL.canParse(value))) {
    throw new Error('受控 Runner 需要两个不同的 IPv4 回环 HTTP origin');
  }
  return [home, docs] as const;
}

export function safeJourneyPath(path: string) {
  return /^\/(?!\/)[A-Za-z0-9/_.~-]*$/.test(path) && !path.split('/').some((segment) => segment === '.' || segment === '..');
}

export function pathWithin(candidate: string, prefix: string) {
  const base = prefix === '/' ? '/' : prefix.replace(/\/$/, '');
  return candidate === base || candidate.startsWith(base === '/' ? '/' : base + '/');
}
