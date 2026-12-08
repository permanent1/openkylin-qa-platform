import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createTwoFilesPatch } from 'diff';
import type { BrowserContext, Page } from 'playwright';
import { safeJourneyPath } from '@openkylin/contracts';
import type { ArtifactKind, CompiledPlan, ConsoleEntry, Finding, NetworkEntry, PlanStep, RuleResult, StepAttempt, VisualResult } from '@openkylin/contracts';
import type { ArtifactWrite, EvidenceStorage } from './evidence-storage.js';
import type { Claim, RunStore } from './store.js';
import { compareScreenshots, forumFeedRegions, homeCarouselRegions } from './visual.js';
import { auditAccessibility } from './accessibility.js';
import { consoleCategory, redactConsole } from './console.js';
import { probeReadonlyLink } from './link-probe.js';
import { settleCapturePointer } from './community-render.js';

export type CapturedAttempt = {
  artifacts: ArtifactWrite[]; rules: RuleResult[]; visual: VisualResult; network: NetworkEntry[]; console: ConsoleEntry[];
  scope: string | null; pageUrl: string | null;
};

const maskSelector = 'input, textarea, select, [contenteditable], [data-private], [data-sensitive]';
const json = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2));

async function withinCaptureBudget<T>(operation: Promise<T>, timeout: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Evidence capture timed out')), timeout);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

function textSnapshot(page: Page) {
  return page.evaluate(({ maskSelector }) => {
    const root = document.documentElement.cloneNode(true) as HTMLElement;
    root.querySelectorAll(maskSelector).forEach((node) => node.replaceWith(document.createTextNode('[隐藏区域]')));
    root.querySelectorAll('script,style,iframe,object,embed,template,noscript,link,meta').forEach((node) => node.remove());
    const attributeNames = new Set(['id', 'class', 'lang', 'role', 'alt', 'aria-label', 'aria-hidden']);
    for (const node of [root, ...Array.from(root.querySelectorAll('*'))]) {
      for (const attr of Array.from(node.attributes)) {
        if (!attributeNames.has(attr.name)) node.removeAttribute(attr.name);
      }
    }
    const comments = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
    const remove: Node[] = [];
    while (comments.nextNode()) remove.push(comments.currentNode);
    remove.forEach((node) => node.parentNode?.removeChild(node));
    return {
      source: '<!doctype html>\n' + root.outerHTML.replace(/>\s*</g, '>\n<').slice(0, 180000),
      hasTitle: Boolean(document.title.trim()), hasContent: Boolean(root.textContent?.trim()),
    };
  }, { maskSelector });
}

export class ExecutionEvidence {
  private started = performance.now();
  private network: NetworkEntry[] = [];
  private console: ConsoleEntry[] = [];
  private readonly linkResults = new Map<string, RuleResult>();
  private traceStarted = false;

  constructor(private readonly storage: EvidenceStorage, private readonly store: RunStore, private readonly claim: Claim,
    private readonly context: BrowserContext, private readonly policies: CompiledPlan['sitePolicies'], private readonly fingerprint: string) {}

  async startTrace() {
    try {
      await this.context.tracing.start({ screenshots: false, snapshots: false, sources: false });
      this.traceStarted = true;
    } catch {
      this.traceStarted = false;
    }
  }

  async attach(page: Page) {
    page.on('console', (message) => {
      const level = message.type();
      if (!['log', 'info', 'debug', 'warning', 'error', 'assert'].includes(level)) return;
      const raw = message.text(), location = message.location();
      this.log(level === 'warning' ? 'warning' : ['error', 'assert'].includes(level) ? 'error' : 'info', raw, {
        source: 'browser', category: consoleCategory(raw), url: location.url ? redactConsole(location.url) : undefined,
        line: location.lineNumber + 1, column: location.columnNumber + 1,
      });
    });
    page.on('pageerror', error => this.log('error', error.stack ?? error.message, { source: 'pageerror', category: 'website' }));
    // Chromium emits browser-generated policy/violation messages through Log,
    // rather than Runtime.consoleAPICalled (Playwright's console event).
    if (this.context.browser()?.browserType().name() === 'chromium') {
      const session = await this.context.newCDPSession(page);
      session.on('Log.entryAdded', ({ entry }) => {
        if (entry.source === 'javascript') return; // Already captured by Playwright.
        const level = entry.level === 'error' ? 'error' : entry.level === 'warning' ? 'warning' : 'info';
        const message = redactConsole(entry.text);
        if (this.console.some(item => item.level === level && item.message === message)) return;
        this.log(level, message, { source: 'browser', category: consoleCategory(entry.text),
          url: entry.url ? redactConsole(entry.url) : undefined, line: entry.lineNumber === undefined ? undefined : entry.lineNumber + 1 });
      });
      await session.send('Log.enable');
    }
  }

  beginAttempt() {
    this.started = performance.now();
    this.network = [];
    this.console = [];
  }

  log(level: ConsoleEntry['level'], message: string, detail: Partial<ConsoleEntry> = { source: 'runner' }) {
    if (this.console.length < 64) this.console.push({ ...detail, level, message: redactConsole(message), offsetMs: Math.max(0, Math.round(performance.now() - this.started)) });
  }

  logRequest(method: NetworkEntry['method'], url: string, started: number, status: number | null, error: string | null) {
    if (this.network.length < 64) this.network.push({ method, url, status, error,
      offsetMs: Math.max(0, Math.round(started - this.started)), durationMs: Math.max(0, Math.round(performance.now() - started)) });
  }

  private async inspectLinks(page: Page, url: string, remaining: () => number, signal: AbortSignal): Promise<RuleResult> {
    const cached = this.linkResults.get(url);
    if (cached) return cached;
    const links = await page.locator('a[href]').evaluateAll((anchors, mask) => anchors.slice(0, 40)
      .filter((anchor) => !anchor.closest(mask)).map((anchor) => ({
        href: anchor.getAttribute('href'), anchorText: anchor.textContent?.trim().slice(0, 120),
      })), maskSelector);
    const approved = new Map<string, { rate: number; anchorText?: string }>();
    let skipped = 0;
    for (const { href, anchorText } of links) {
      if (!href || href.startsWith('#')) continue;
      const address = URL.parse(href, url);
      const policy = address && Object.values(this.policies).find((item) =>
        item.origin === address.origin && item.paths.includes(address.pathname));
      if (!address || !policy || address.username || address.password || address.search || address.hash
        || !safeJourneyPath(address.pathname) || !policy.paths.includes(address.pathname)) { skipped++; continue; }
      if (!approved.has(address.href)) approved.set(address.href, {
        rate: Math.min(policy.rateLimitPerSec, this.claim.plan.executionOptions.rateLimitPerSec), anchorText,
      });
    }
    approved.delete(url);
    let checked = 0;
    const findings: Finding[] = [];
    const probeDeadline = performance.now() + Math.min(6000, Math.max(0, remaining() - 3000));
    for (const [target, { rate, anchorText }] of [...approved].slice(0, 5)) {
      const result = await probeReadonlyLink(this.context.request, target, {
        signal, remaining: () => Math.min(remaining() - 1500, probeDeadline - performance.now()),
        reserve: budget => this.store.reserveRequest(new URL(target).origin, rate, budget),
        log: (method, started, status, error) => this.logRequest(method, target, started, status, error),
      });
      if (result.incomplete) { skipped++; continue; }
      const { status, attempts } = result;
      if (status === null) findings.push({ code: 'LINK_REQUEST_FAILED', message: attempts + ' 次探测仍未收到响应，需复核网络或目标站点', target, anchorText });
      else if (status >= 400) findings.push({ code: 'HTTP_' + status, message: attempts + ' 次探测后返回 HTTP ' + status, target, anchorText });
      else if (status >= 300) findings.push({ code: 'REDIRECT_NOT_FOLLOWED', message: '链接返回重定向', target, anchorText });
      checked++;
    }
    if (approved.size > 5) skipped += approved.size - 5;
    if (skipped) findings.push({ code: 'LINKS_SKIPPED', message: skipped + ' 条链接超出允许范围或采样预算' });
    const result: RuleResult = { rule: 'LINK',
      status: findings.some(({ code }) => code !== 'LINKS_SKIPPED') ? 'WARN' : checked ? 'PASS' : 'NOT_CAPTURED', findings };
    if (checked) this.linkResults.set(url, result);
    return result;
  }

  async collect(page: Page, step: PlanStep, attempt: StepAttempt, pageUrl: string | null,
    remaining: () => number, signal: AbortSignal): Promise<CapturedAttempt> {
    const data = new Map<ArtifactKind, Buffer>();
    this.log(attempt.status === 'PASSED' ? 'info' : 'warning', attempt.errorCode ?? '节点执行完成');
    const isAssertion = step.action.startsWith('assert');
    const structure: RuleResult = { rule: 'DOM', status: isAssertion && attempt.status === 'PASSED' ? 'PASS'
      : isAssertion && attempt.status === 'FAILED' ? 'FAIL' : 'NOT_CAPTURED',
    findings: attempt.errorCode ? [{ code: attempt.errorCode, message: '节点操作未完成' }] : [] };
    const rules: RuleResult[] = [structure];
    const visual: VisualResult = { status: 'NOT_CAPTURED', baselineId: null, differenceBps: null,
      thresholdBps: this.claim.plan.executionOptions.visualThresholdBps };
    let scope: string | null = null;
    if (pageUrl && !signal.aborted && remaining() > 450) {
      const { environmentId, journeyId, browser, viewport } = this.claim;
      scope = createHash('sha256').update(JSON.stringify([environmentId, journeyId, step.id, pageUrl, browser,
        viewport.width, viewport.height, this.fingerprint])).digest('hex');
      const budget = Math.min(3000, Math.max(200, remaining() - 150));
      const links = this.inspectLinks(page, pageUrl, remaining, signal).catch(() => null);
      await settleCapturePointer(page, remaining).catch(() => {});
      const dom = await withinCaptureBudget(textSnapshot(page), Math.min(500, budget)).catch(() => null);
      const ignoredRegions = [...await forumFeedRegions(page, pageUrl), ...await homeCarouselRegions(page, pageUrl)];
      if (ignoredRegions.length) visual.ignoredRegions = ignoredRegions;
      const screenshot = await page.screenshot({ animations: 'disabled', mask: [page.locator(maskSelector)],
        timeout: Math.max(1, Math.min(1200, remaining() - 150)) }).catch(() => null);
      const accessibility = remaining() > 250 && !signal.aborted
        ? await withinCaptureBudget(auditAccessibility(page, this.claim.plan.executionOptions.accessibilityPolicy), Math.min(budget, remaining() - 150)).catch(() => null) : null;
      rules.push(accessibility ?? { rule: 'A11Y', status: 'NOT_CAPTURED', findings: [] });
      rules.push(await links ?? { rule: 'LINK', status: 'NOT_CAPTURED', findings: [] });
      if (dom !== null) {
        data.set('DOM', Buffer.from(dom.source));
        if (!isAssertion && attempt.status === 'PASSED') {
          if (!dom.hasTitle) structure.findings.push({ code: 'MISSING_TITLE', message: '页面缺少标题' });
          if (!dom.hasContent) structure.findings.push({ code: 'EMPTY_PAGE', message: '页面缺少可读取内容' });
          structure.status = structure.findings.length ? 'WARN' : 'PASS';
        }
      }
      if (screenshot) {
        data.set('SCREENSHOT_CURRENT', screenshot);
        // Full-page evidence is separate from the fixed viewport visual baseline.
        if (remaining() > 1500 && !signal.aborted) {
          const height = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0)).catch(() => Infinity);
          if (height <= 20000) {
            const full = await page.screenshot({ fullPage: true, animations: 'disabled', mask: [page.locator(maskSelector)],
              timeout: Math.max(1, Math.min(1500, remaining() - 150)) }).catch(() => null);
            if (full && full.length <= 16 * 1024 * 1024) data.set('SCREENSHOT_FULL', full);
          }
        }
        try {
          const baseline = await this.store.baseline(scope, this.claim.runId);
          visual.status = baseline ? 'NOT_CAPTURED' : 'NO_BASELINE';
          if (baseline) {
            visual.baselineId = baseline.id;
            const [reference, referenceDom] = await Promise.all([
              this.storage.read(baseline.imageKey).catch(() => null),
              baseline.domKey ? this.storage.read(baseline.domKey).catch(() => null) : null,
            ]);
            if (referenceDom && dom !== null) {
              const patch = createTwoFilesPatch('基线 DOM', '当前 DOM', referenceDom.toString(), dom.source, '', '', { context: 3, maxEditLength: 3000 });
              if (patch) data.set('DOM_DIFF', Buffer.from(patch));
            }
            const comparison = reference && compareScreenshots(reference, screenshot, visual.thresholdBps, ignoredRegions);
            if (reference && comparison) {
              visual.differenceBps = comparison.differenceBps;
              visual.status = comparison.status;
              data.set('SCREENSHOT_BASELINE', reference);
              data.set('SCREENSHOT_DIFF', comparison.highlight);
            }
          }
        } catch {
          visual.status = 'NOT_CAPTURED';
        }
      }
    } else {
      rules.push({ rule: 'LINK', status: 'NOT_CAPTURED', findings: [] }, { rule: 'A11Y', status: 'NOT_CAPTURED', findings: [] });
    }
    data.set('NETWORK', json(this.network));
    data.set('CONSOLE', json(this.console));
    const kinds = ['SCREENSHOT_CURRENT', 'SCREENSHOT_FULL', 'SCREENSHOT_BASELINE', 'SCREENSHOT_DIFF', 'DOM', 'DOM_DIFF', 'NETWORK', 'CONSOLE'] as const;
    const artifacts = await Promise.all(kinds.map((kind) => this.storage.save(this.claim.id, kind, data.get(kind))));
    return { artifacts, rules, visual, scope, pageUrl, network: this.network, console: this.console };
  }

  async finishTrace() {
    let zip: Buffer | undefined;
    if (this.traceStarted) {
      const directory = await mkdtemp(join(tmpdir(), 'openkylin-trace-'));
      try {
        const path = join(directory, 'trace.zip');
        await this.context.tracing.stop({ path });
        const result = await stat(path);
        if (result.size > 16 * 1024 * 1024) {
          const placeholder = await this.storage.save(this.claim.id, 'TRACE');
          return { ...placeholder, availability: 'RESTRICTED' } as const;
        }
        zip = await readFile(path);
      } catch {
        zip = undefined;
      } finally {
        await rm(directory, { recursive: true, force: true }).catch(() => {});
      }
    }
    return this.storage.save(this.claim.id, 'TRACE', zip);
  }
}
