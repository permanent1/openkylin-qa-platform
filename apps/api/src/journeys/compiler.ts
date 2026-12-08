import { createHash } from 'node:crypto';
import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { LineCounter, parseDocument } from 'yaml';
import {
  desktopViewport, dslDocumentFields, dslSteps, dslVersion, safeJourneyPath, pathWithin, isPublicCommunityEnvironment, publicCommunityPaths,
} from '@openkylin/contracts';
import type {
  CompiledPlan, DefaultsInput, DslDiagnostic, DslDocument, DslSource, DslValidation, Environment, Site, Viewport,
} from '@openkylin/contracts';

const envelope = Type.Object({
  ...dslDocumentFields, steps: Type.Array(Type.Unknown(), { minItems: 1, maxItems: 40 }),
}, { additionalProperties: false });
const compilerVersion = 'openkylin-dsl/1';
const maxSourceBytes = 65536;
export type CompileSite = Pick<Site, 'id' | 'slug' | 'enabled' | 'allowedReadPaths' | 'rateLimitPerSec'>;
type CompileContext = {
  environment: Environment; sites: CompileSite[]; defaults: DefaultsInput;
  fixtureOrigins: readonly string[]; overrides?: Partial<DefaultsInput>; viewport?: Viewport;
};
type Compilation = { validation: DslValidation; plan?: CompiledPlan };

export function sha256(source: string) {
  return createHash('sha256').update(source).digest('hex');
}

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, entry]) => JSON.stringify(key) + ':' + stableJson(entry)).join(',') + '}';
  return JSON.stringify(value) ?? 'null';
}

function failed(diagnostics: DslDiagnostic[]): Compilation {
  return { validation: { valid: false, diagnostics, compiledSummary: null } };
}

export function compileJourney(input: DslSource, slug: string, context?: CompileContext): Compilation {
  const issues: DslDiagnostic[] = [];
  const lines = new LineCounter();
  let document: ReturnType<typeof parseDocument> | undefined;
  const sourcePosition = (path: string) => {
    const keys = path.split('/').slice(1).map((key) => /^\d+$/.test(key) ? Number(key)
      : key.replaceAll('~1', '/').replaceAll('~0', '~'));
    try {
      for (let length = keys.length; length > 0; length--) {
        const node = document?.getIn(keys.slice(0, length), true);
        if (node && typeof node === 'object' && 'range' in node && Array.isArray(node.range)) {
          return lines.linePos(node.range[0]);
        }
      }
    } catch {
      // Invalid parser nodes have no reliable source position.
    }
    return { line: 1, col: 1 };
  };
  const report = (path: string, code: string, message: string, offset?: number) => {
    if (issues.length >= 30) return;
    const point = offset === undefined ? sourcePosition(path) : lines.linePos(offset);
    issues.push({ path, line: point.line, column: point.col, code, message });
  };
  if (Buffer.byteLength(input.source, 'utf8') > maxSourceBytes) {
    report('', 'SOURCE_TOO_LARGE', 'DSL 源文不能超过 64 KiB');
    return failed(issues);
  }
  let parsed: unknown;
  try {
    if (input.format === 'json') JSON.parse(input.source);
    document = parseDocument(input.source, { lineCounter: lines, uniqueKeys: true, strict: true });
    for (const issue of [...document.errors, ...document.warnings]) report('', 'SYNTAX_ERROR', issue.message.split('\n')[0], issue.pos[0]);
    if (issues.length) return failed(issues);
    parsed = document.toJS({ maxAliasCount: 0 });
  } catch (error) {
    const offset = error instanceof SyntaxError ? Number(/position (\d+)/.exec(error.message)?.[1]) : NaN;
    const position = Number.isFinite(offset) ? input.source.slice(0, offset).split('\n') : [];
    if (position.length) issues.push({ path: '', code: 'SYNTAX_ERROR', message: 'JSON 语法错误',
      line: position.length, column: position.at(-1)!.length + 1 });
    else report('', 'SYNTAX_ERROR', 'DSL 语法无效，且不接受 YAML 别名或标签');
    return failed(issues);
  }
  const pending: { node: unknown; depth: number }[] = [{ node: parsed, depth: 0 }];
  for (let count = 0; pending.length; count++) {
    const { node, depth } = pending.pop()!;
    if (depth > 12 || count > 3000) {
      report('', 'STRUCTURE_LIMIT', 'DSL 的嵌套层级或字段数量超出上限');
      return failed(issues);
    }
    if (node && typeof node === 'object') {
      pending.push(...Object.values(node).map((child) => ({ node: child, depth: depth + 1 })));
    }
  }
  for (const issue of Value.Errors(envelope, parsed)) report(issue.path, 'INVALID_SCHEMA', issue.message);
  if (issues.length) return failed(issues);
  const source = parsed as DslDocument;
  if (source.meta.id !== slug) report('/meta/id', 'JOURNEY_MISMATCH', 'meta.id 必须与当前旅程标识一致');
  const stepIds = new Set<string>();
  for (const [index, raw] of source.steps.entries()) {
    const pointer = '/steps/' + index;
    const action = raw && typeof raw === 'object' ? raw.action : undefined;
    if (!action || !Object.hasOwn(dslSteps, action)) {
      report(pointer + '/action', 'UNSUPPORTED_ACTION', '支持 goto、clickNavigation、assertVisible、assertText、assertTitle 和 assertUrl');
      continue;
    }
    const errors = [...Value.Errors(dslSteps[action], raw)];
    for (const issue of errors) report(pointer + issue.path, 'INVALID_STEP', issue.message);
    if (errors.length) continue;
    if (stepIds.has(raw.id)) report(pointer + '/id', 'DUPLICATE_STEP_ID', '节点 ID 必须唯一');
    stepIds.add(raw.id);
    if ('path' in raw && !safeJourneyPath(raw.path)) report(pointer + '/path', 'INVALID_PATH', '导航路径须为规范的站内只读路径');
    if ('expectedPathPrefix' in raw && !safeJourneyPath(raw.expectedPathPrefix)) {
      report(pointer + '/expectedPathPrefix', 'INVALID_PATH', '路径前缀须为规范的站内路径');
    }
    if (!source.allowedSites.includes(raw.siteId)) report(pointer + '/siteId', 'UNDECLARED_SITE', '节点站点需出现在 allowedSites');
    if ('destinationSiteId' in raw && !source.allowedSites.includes(raw.destinationSiteId)) {
      report(pointer + '/destinationSiteId', 'UNDECLARED_SITE', '目的站点需出现在 allowedSites');
    }
  }
  if (issues.length) return failed(issues);
  if (!context) {
    report('', 'ENVIRONMENT_REQUIRED', '请选定受控环境后执行校验');
    return failed(issues);
  }
  const { environment, fixtureOrigins, sites, overrides, defaults } = context;
  const publicCommunity = isPublicCommunityEnvironment(environment.slug);
  if (!environment.enabled || environment.kind === 'PRODUCTION') report('', 'ENVIRONMENT_DENIED', '当前仅允许启用的非生产环境');
  if (publicCommunity && (process.env.COMMUNITY_PUBLIC_ENABLED !== '1' || environment.kind !== 'STAGING'
      || Object.keys(environment.credentialRefs).length || Object.keys(environment.variables).length)) {
    report('', 'COMMUNITY_PUBLIC_DISABLED', '公开验收须显式启用，并使用不含凭据和变量的专用环境');
  }
  const sitePolicies: CompiledPlan['sitePolicies'] = Object.create(null);
  const aliases = new Map<string, string>();
  for (const [index, reference] of source.allowedSites.entries()) {
    const site = sites.find((item) => item.id === reference || item.slug === reference);
    const origin = site && environment.siteOrigins[site.id];
    const approved = site && origin && publicCommunity ? publicCommunityPaths(site.slug, origin, site.allowedReadPaths) : [];
    const paths = site?.allowedReadPaths.filter((path) => safeJourneyPath(path) && (!publicCommunity || approved.includes(path))) ?? [];
    if (!site?.enabled || !origin || (!publicCommunity && !fixtureOrigins.includes(origin)) || !paths.length) {
      report('/allowedSites/' + index, 'SITE_NOT_APPROVED', '站点来源和精确只读路径必须获准用于所选环境');
      continue;
    }
    if (sitePolicies[site.id] || (!publicCommunity && Object.values(sitePolicies).some((policy) => policy.origin === origin))) {
      report('/allowedSites/' + index, 'AMBIGUOUS_SITE', '每个站点及其具体来源只能声明一次');
      continue;
    }
    aliases.set(reference, site.id);
    sitePolicies[site.id] = { origin, paths: paths.sort(), rateLimitPerSec: publicCommunity ? 1 : site.rateLimitPerSec };
  }
  const { matrix, ...runtime } = source.runtime ?? {};
  const executionOptions = {
    stepTimeoutMs: defaults.stepTimeoutMs, runTimeoutMs: defaults.runTimeoutMs, maxRetries: defaults.maxRetries,
    maxConcurrent: defaults.maxConcurrent, rateLimitPerSec: defaults.rateLimitPerSec, visualThresholdBps: defaults.visualThresholdBps,
    ...environment.defaults, ...runtime, ...overrides,
    accessibilityPolicy: 'readability-v3' as const,
    ...(publicCommunity && { maxConcurrent: 1, rateLimitPerSec: 1, maxRetries: Math.min(2, overrides?.maxRetries ?? runtime.maxRetries ?? environment.defaults?.maxRetries ?? defaults.maxRetries) }),
  };
  if (executionOptions.runTimeoutMs < executionOptions.stepTimeoutMs) {
    report('/runtime/runTimeoutMs', 'INVALID_TIMEOUT', '整次运行超时不能小于单步超时');
  }
  if (issues.length) return failed(issues);
  let currentSite: string | null = null;
  const steps: CompiledPlan['steps'] = source.steps.map((step, index) => {
    const pointer = '/steps/' + index;
    const siteId = aliases.get(step.siteId)!;
    if (step.action === 'goto' && !sitePolicies[siteId].paths.includes(step.path)) {
      report(pointer + '/path', 'PATH_NOT_APPROVED', '导航路径须列在站点的只读路径中');
    }
    if (step.action === 'goto') currentSite = siteId;
    else if (currentSite !== siteId) report(pointer + '/siteId', 'WRONG_STEP_SITE', '请先打开或跳转到此节点所在的站点');
    const timeoutMs = step.timeoutMs ?? executionOptions.stepTimeoutMs;
    if (timeoutMs > executionOptions.runTimeoutMs) report(pointer + '/timeoutMs', 'INVALID_TIMEOUT', '节点超时不能大于整次运行超时');
    const common = { ...step, line: sourcePosition(pointer).line, siteId, timeoutMs,
      maxRetries: Math.min(publicCommunity ? 2 : 5, overrides?.maxRetries ?? step.maxRetries ?? executionOptions.maxRetries) };
    if (step.action === 'clickNavigation') {
      const destinationSiteId = aliases.get(step.destinationSiteId)!;
      currentSite = destinationSiteId;
      if (!sitePolicies[destinationSiteId].paths.some((path) => pathWithin(path, step.expectedPathPrefix))) {
        report(pointer + '/expectedPathPrefix', 'PATH_NOT_APPROVED', '目的站点的只读路径须包含可匹配的目标');
      }
      return { ...common, ...step, siteId, destinationSiteId, timeoutMs, maxRetries: common.maxRetries };
    }
    if (step.action === 'assertText' || step.action === 'assertTitle') {
      const expectedText = step.expectedText.replace(/\$\{([A-Z][A-Z0-9_]*)\}/g, (phrase, name: string) => {
        if (Object.hasOwn(environment.variables, name)) return environment.variables[name];
        report(pointer + '/expectedText', 'MISSING_VARIABLE', '环境缺少断言所需的变量 ' + name);
        return phrase;
      });
      return { ...common, ...step, siteId, expectedText, timeoutMs, maxRetries: common.maxRetries };
    }
    return common;
  });
  if (issues.length) return failed(issues);
  const plan: CompiledPlan = {
    schemaVersion: dslVersion, compilerVersion, environmentId: environment.id, revisionId: environment.revisionId,
    sitePolicies, executionOptions, viewport: context.viewport ?? matrix?.viewports[0] ?? desktopViewport,
    ...(matrix ? { matrix } : {}), steps,
  };
  const planHash = sha256(stableJson({ ...plan, steps: steps.map(({ line: _line, ...step }) => step) }));
  return { plan, validation: { valid: true, diagnostics: [], compiledSummary: { stepCount: steps.length, planHash, executionOptions } } };
}
