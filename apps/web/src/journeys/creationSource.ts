import { dslVersion, safeJourneyPath } from '@openkylin/contracts';
import type { DslSource, DslStep, Environment, ExecutionDefaults, Locator, Site } from '@openkylin/contracts';
import { parse, stringify } from 'yaml';
import { parseHttpUrl } from '../preview/preview-dsl';
import type { PREVIEW_DEFAULTS } from '../preview/preview-dsl';

export type StepAction = DslStep['action'] | 'verifyLinks' | 'custom';
export type StepDraft = {
  id: string; name: string; action: StepAction; url: string; css: string;
  expectedText: string; match: 'equals' | 'contains'; expectedPath: string;
  locatorJson?: string; customFields?: string; original?: Record<string, unknown>;
};
export type JourneyForm = { slug: string; name: string; persona: string; steps: StepDraft[]; original?: Record<string, unknown> };

export function createStep(id: number, action: StepAction, name = '', url = ''): StepDraft {
  return { id: `step-${String(id).padStart(2, '0')}`, action, name, url, css: '', expectedText: '', match: 'contains', expectedPath: '/' };
}

function mapping(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown) { return typeof value === 'string' ? value : ''; }

export function readJourneyForm(source: string, metadata: Omit<JourneyForm, 'steps'>,
  originFor?: (reference: string) => string | undefined): JourneyForm | null {
  try {
    const document = mapping(parse(source, { maxAliasCount: 0 }));
    if (!document || !Array.isArray(document.steps) || !document.steps.length) return null;
    const steps = document.steps.map((entry, index) => {
      const node = mapping(entry);
      if (!node || !text(node.id) || !text(node.name) || !text(node.action)) throw new Error('缺少步骤字段');
      const { action: rawAction, name, id, ...extra } = node;
      const action = ['goto', 'clickNavigation', 'assertVisible', 'assertText', 'assertTitle', 'assertUrl', ...(!originFor ? ['verifyLinks'] : [])]
        .includes(text(rawAction)) ? text(rawAction) as StepAction : 'custom';
      if (originFor && action === 'custom') throw new Error('无法用表单编辑该动作');
      let url = text(node.target);
      if (originFor && (action === 'goto' || action === 'clickNavigation')) {
        const origin = originFor(text(action === 'goto' ? node.siteId : node.destinationSiteId));
        const path = text(action === 'goto' ? node.path : node.expectedPathPrefix);
        if (!origin || !safeJourneyPath(path)) throw new Error('缺少已登记的站点路径');
        url = new URL(path, origin).href;
      }
      const locator = mapping(node.locator);
      return { ...createStep(index + 1, action, text(name), url), id: text(id), original: node,
        css: text(originFor ? locator?.css : node.selector), expectedPath: text(node.expectedPathPrefix) || '/',
        expectedText: text(node.expectedText), match: node.match === 'equals' ? 'equals' as const : 'contains' as const,
        ...(locator && !('css' in locator) ? { locatorJson: JSON.stringify(locator) } : {}),
        ...(action === 'custom' ? { customFields: stringify(extra) } : {}),
      };
    });
    if (new Set(steps.map(({ id }) => id)).size !== steps.length) return null;
    return { ...metadata, steps, original: document };
  } catch { return null; }
}

export function liveJourneySource(form: JourneyForm, environment: Environment | undefined, sites: Site[], defaults?: ExecutionDefaults,
  format: DslSource['format'] = 'yaml') {
  const allowedSites = new Set<string>();
  let activeSite = '';
  let problem = '';
  const steps = form.steps.map((step, index): DslStep => {
    const { action, id } = step;
    const name = step.name.trim();
    const url = parseHttpUrl(step.url);
    const path = url?.pathname ?? '';
    const candidates = url ? sites.filter((item) => item.enabled && environment?.siteOrigins[item.id] === url.origin) : [];
    const reference = action === 'clickNavigation' ? step.original?.destinationSiteId : step.original?.siteId;
    const original = candidates.find((item) => item.id === reference || item.slug === reference);
    const matching = candidates.filter((item) => item.allowedReadPaths.includes(path));
    const resolved = original?.allowedReadPaths.includes(path) ? original
      : matching.find((item) => item.healthPath === path) ?? (matching.length === 1 ? matching[0] : undefined)
        ?? (matching.length === 0 ? original : undefined);
    const site = resolved?.slug ?? '';
    if (action === 'goto' || action === 'clickNavigation') {
      if (!problem && (!site || !url || url.search || url.hash || !safeJourneyPath(path))) {
        problem = `步骤 ${index + 1} 的目标 URL 必须使用当前环境中已登记的站点及站内路径。`;
      }
      if (site) allowedSites.add(site);
    }
    let locator: Locator = { css: step.css.trim() };
    if (step.locatorJson !== undefined) {
      try {
        const value = mapping(JSON.parse(step.locatorJson));
        if (!value) throw new Error('不是定位器对象');
        locator = value as Locator;
      } catch { problem ||= `步骤 ${index + 1} 的定位器须为有效的 JSON 对象。`; }
    }
    const common = { id, name, siteId: activeSite,
      ...(typeof step.original?.timeoutMs === 'number' && { timeoutMs: step.original.timeoutMs }),
      ...(typeof step.original?.maxRetries === 'number' && { maxRetries: step.original.maxRetries }),
    };
    switch (action) {
      case 'goto':
        activeSite = site;
        return { ...common, action, siteId: site, path };
      case 'clickNavigation':
        activeSite = site;
        return { ...common, action, locator, destinationSiteId: site, expectedPathPrefix: path };
      case 'assertText':
        return { ...common, action, locator, expectedText: step.expectedText.trim(), match: step.match };
      case 'assertTitle':
        return { ...common, action, expectedText: step.expectedText.trim(), match: step.match };
      case 'assertUrl':
        if (!problem && !safeJourneyPath(step.expectedPath.trim())) problem = `步骤 ${index + 1} 需要以 / 开头的站内路径前缀。`;
        return { ...common, action, expectedPathPrefix: step.expectedPath.trim() };
      case 'assertVisible':
        return { ...common, action, locator };
      case 'verifyLinks': case 'custom':
        problem ||= `步骤 ${index + 1} 请在页面导航或内容断言中选择类型。`;
        return { ...common, action: 'assertVisible', locator };
    }
  });
  const runtime = defaults ? {
    stepTimeoutMs: defaults.stepTimeoutMs, runTimeoutMs: defaults.runTimeoutMs, maxRetries: defaults.maxRetries,
    maxConcurrent: defaults.maxConcurrent, rateLimitPerSec: defaults.rateLimitPerSec, visualThresholdBps: defaults.visualThresholdBps,
    ...environment?.defaults,
  } : undefined;
  const document = {
    ...form.original, schemaVersion: dslVersion,
    meta: form.original?.meta ?? { id: form.slug.trim(), name: form.name.trim(), persona: form.persona, readOnly: true },
    allowedSites: [...allowedSites], ...(!form.original && runtime && { runtime }), steps,
  };
  return { source: format === 'json' ? JSON.stringify(document, null, 2) + '\n' : stringify(document), problem };
}

export function previewJourneySource(form: JourneyForm, defaults: typeof PREVIEW_DEFAULTS) {
  let host = '';
  let problem = '';
  const steps = form.steps.map((step, index) => {
    const { id, action } = step;
    const name = step.name.trim();
    const target = step.url.trim();
    const destination = parseHttpUrl(target)?.host ?? '';
    if (action === 'goto') {
      host = destination;
      const oldSite = step.original?.target === target ? step.original?.site : host;
      return { ...(step.original?.action === action && step.original), id, name, site: oldSite ?? host, action, target };
    }
    if (action === 'clickNavigation') {
      const site = host && destination && host !== destination ? `${host} → ${destination}` : host;
      host = destination;
      return { ...(step.original?.action === action && step.original), id, name, site, action, target, selector: step.css.trim() };
    }
    if (action === 'custom') {
      try {
        const fields = mapping(parse(step.customFields ?? '', { maxAliasCount: 0 }));
        if (!fields) throw new Error('不是步骤参数对象');
        const lastSite = text(fields.site).split(/\s*(?:→|->)\s*/).at(-1);
        if (lastSite) host = lastSite;
        return { ...fields, id, name, action: step.original?.action };
      } catch { problem ||= `步骤 ${index + 1} 的 DSL 参数须为有效的 YAML 对象。`; }
    }
    const retained = step.original?.action === action ? step.original : undefined;
    const common = { ...retained, id, name, site: retained?.site ?? host, action };
    const selector = step.css.trim();
    switch (action) {
      case 'verifyLinks': return { ...common, selector, mode: 'HEAD', checks: ['links'] };
      case 'assertText': return { ...common, selector, expectedText: step.expectedText.trim(), match: step.match, checks: ['dom'] };
      case 'assertTitle': return { ...common, expectedText: step.expectedText.trim(), match: step.match, checks: ['dom'] };
      case 'assertUrl': return { ...common, expectedPathPrefix: step.expectedPath.trim() };
      default: return { ...common, selector, assert: [{ visible: selector }], checks: ['dom'] };
    }
  });
  const initial = { version: '1.0.0', meta: { id: form.slug, name: form.name, persona: form.persona, readOnly: true },
    runtime: { browsers: ['chromium', 'firefox'], viewports: ['1440x900', '390x844'], concurrency: defaults.maxConcurrency,
      rateLimit: defaults.rateLimitPerSec, defaultTimeout: defaults.defaultTimeout * 1000, defaultRetry: defaults.defaultRetry } };
  return { source: stringify({ ...(form.original ?? initial), steps }), problem };
}
