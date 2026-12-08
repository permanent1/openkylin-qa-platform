import { LineCounter, isSeq, parseDocument } from 'yaml';
import { safeJourneyPath } from '@openkylin/contracts';

export const PREVIEW_DEFAULTS = {
  defaultRetry: 2,
  defaultTimeout: 20,
  maxConcurrency: 6,
  rateLimitPerSec: 8,
  visualThreshold: 1
};

const actions = {
  goto: 'GOTO',
  gotoWithSession: 'SESSION',
  click: 'CLICK',
  clickNavigation: 'CLICK',
  verifyLinks: 'VERIFY_LINKS',
  assertDom: 'ASSERT_DOM',
  assertVisible: 'ASSERT_DOM',
  assertText: 'ASSERT_TEXT',
  assertUrl: 'ASSERT_URL',
  snapshot: 'SNAPSHOT',
  fillAndSearch: 'SEARCH',
  fillAndEnter: 'SEARCH',
  filter: 'FILTER',
  auditA11y: 'AUDIT_A11Y',
  assertNetwork: 'ASSERT_NET',
  assertHeaders: 'ASSERT_HDR'
};

const checks = { links: '链接', dom: 'DOM', a11y: 'A11y', visual: '视觉', network: '网络' };
const selectorActions = new Set(['click', 'clickNavigation', 'verifyLinks', 'assertDom', 'assertVisible', 'assertText', 'fillAndSearch', 'fillAndEnter', 'filter']);
type Defaults = typeof PREVIEW_DEFAULTS;
type Fields = Record<string, unknown>;

function mapping(value: unknown): Fields | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : null;
}

export function parseHttpUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function numeric(value: unknown, fallback: number, label: string, minimum: number) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum) {
    throw new Error(label + ' 必须是大于等于 ' + minimum + ' 的整数');
  }
  return value;
}

export function parseJourneyDsl(source: string, id: string, defaults: Defaults = PREVIEW_DEFAULTS) {
  try {
    const lineCounter = new LineCounter();
    const document = parseDocument(source, { lineCounter, stringKeys: true });
    const diagnostic = document.errors[0] ?? document.warnings[0];
    if (diagnostic) throw new Error(diagnostic.message);
    const model = mapping(document.toJS({ maxAliasCount: 0 }));
    const meta = mapping(model?.meta);
    if (!model || !meta || text(meta.id) !== id || !text(meta.name)) {
      throw new Error('meta.id 必须与当前旅程一致，且须填写 meta.name');
    }
    if (meta.readOnly !== undefined && meta.readOnly !== true) throw new Error('meta.readOnly 必须为 true');
    if (!/^\d+\.\d+\.\d+$/.test(text(model.version))) throw new Error('version 应为 1.0.0 这样的版本号');
    if (!Array.isArray(model.steps) || !model.steps.length) throw new Error('steps 至少需要一个步骤');

    const runtime = mapping(model.runtime);
    if (model.runtime !== undefined && !runtime) throw new Error('runtime 应为配置对象');
    const retry = numeric(runtime?.defaultRetry, defaults.defaultRetry, 'runtime.defaultRetry', 0);
    const timeoutMs = numeric(runtime?.defaultTimeout, defaults.defaultTimeout * 1000, 'runtime.defaultTimeout', 1);
    const concurrency = numeric(runtime?.concurrency, defaults.maxConcurrency, 'runtime.concurrency', 1);
    const rateLimit = numeric(runtime?.rateLimit, defaults.rateLimitPerSec, 'runtime.rateLimit', 1);
    const node = document.get('steps', true);
    const stepNodes = isSeq(node) ? node.items : [];
    const ids = new Set<string>();
    let previousHost = '';

    const steps = model.steps.map((value, index) => {
      const step = mapping(value);
      const prefix = '步骤 ' + (index + 1);
      const stepId = text(step?.id);
      const name = text(step?.name);
      const site = text(step?.site);
      const action = text(step?.action) as keyof typeof actions;
      if (!/^[\w-]+$/.test(stepId) || ids.has(stepId)) throw new Error(prefix + ' 的 id 缺失、格式错误或重复');
      ids.add(stepId);
      if (!name || !site || !Object.hasOwn(actions, action)) throw new Error(prefix + ' 缺少名称、站点或使用了不支持的动作');
      const target = text(step?.target);
      const destination = parseHttpUrl(target);
      if ((action === 'goto' || action === 'gotoWithSession' || action === 'clickNavigation') && !destination) {
        throw new Error(prefix + ' 的 target 必须是无登录凭证的 HTTP 或 HTTPS URL');
      }
      if (selectorActions.has(action) && !text(step?.selector)) throw new Error(prefix + ' 缺少 selector');
      if (action === 'assertText' && (!text(step?.expectedText) || !['contains', 'equals'].includes(text(step?.match)))) {
        throw new Error(prefix + ' 需要填写预期文本和匹配方式');
      }
      if (action === 'assertUrl' && !safeJourneyPath(text(step?.expectedPathPrefix))) {
        throw new Error(prefix + ' 需要以 / 开头的站内路径前缀');
      }
      const assertions = step?.assert;
      if (assertions !== undefined && (!Array.isArray(assertions) || !assertions.every(mapping))) {
        throw new Error(prefix + ' 的 assert 应为断言列表');
      }
      const ruleKeys = step?.checks;
      if (ruleKeys !== undefined && (!Array.isArray(ruleKeys) ||
        !ruleKeys.every((value) => typeof value === 'string' && Object.hasOwn(checks, value)))) {
        throw new Error(prefix + ' 的 checks 包含不支持的检测规则');
      }
      const hosts = site.split(/\s*(?:→|->)\s*/);
      if (hosts.some((host) => /[\/\\\s@?#]/.test(host) || !parseHttpUrl('https://' + host))) {
        throw new Error(prefix + ' 的 site 应为域名或以 → 连接的跨站域名');
      }
      const host = destination?.host ?? hosts.at(-1) ?? site;
      const crossSite = hosts.length > 1 || Boolean(previousHost && previousHost !== host);
      previousHost = host;
      const stepRetry = numeric(step?.retry, retry, prefix + ' 的 retry', 0);
      const stepTimeoutMs = numeric(step?.timeout, timeoutMs, prefix + ' 的 timeout', 1);
      const stepNode = stepNodes[index];
      const offset = stepNode && typeof stepNode === 'object' && 'range' in stepNode && Array.isArray(stepNode.range) ? stepNode.range[0] : undefined;
      return {
        id: stepId, name, site, action: actions[action], crossSite, target,
        selector: text(step?.selector),
        checks: (ruleKeys as (keyof typeof checks)[] | undefined)?.map((rule) => checks[rule]) ?? (assertions ? ['DOM'] : []),
        retry: stepRetry, timeout: (stepTimeoutMs / 1000) + 's', timeoutSec: stepTimeoutMs / 1000,
        explicitRetry: step?.retry !== undefined,
        explicitTimeout: step?.timeout !== undefined,
        yamlLine: offset === undefined ? undefined : lineCounter.linePos(offset).line
      };
    });

    return {
      ok: true as const,
      name: text(meta.name),
      persona: text(meta.persona),
      steps,
      runtime: { retry, timeoutSec: timeoutMs / 1000, concurrency, rateLimit },
      withVersion: (version: string) => {
        document.set('version', version);
        return document.toString();
      }
    };
  } catch (error) {
    return { ok: false as const, message: error instanceof Error ? error.message : '无法读取 YAML' };
  }
}
