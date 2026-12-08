import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, errors, firefox, webkit } from 'playwright';
import type { Browser, Page } from 'playwright';
import { pathWithin, safeJourneyPath } from '@openkylin/contracts';
import type { CompiledPlan, Locator, PlanStep, StepAttempt } from '@openkylin/contracts';
import type { Claim, RunStore } from './store.js';
import type { EvidenceStorage } from './evidence-storage.js';
import { ExecutionEvidence } from './evidence.js';
import { ReadonlyAssets } from './readonly-assets.js';
import { publicCommunitySites } from '@openkylin/contracts';
import { retryDelayMs, retryAfterMs, transientHttp } from './retry.js';
import { internalRenderDocument, prepareCommunityPage, renderingCsp } from './community-render.js';

export const engines = { chromium, firefox, webkit };

class StepFailure extends Error {
  constructor(readonly code: string, readonly state: 'FAILED' | 'TIMED_OUT' | 'CANCELLED' = 'FAILED', readonly retryable = false) {
    super(code);
  }
}

function find(page: Page, locator: Locator) {
  if ('role' in locator) return page.getByRole(locator.role, { name: locator.name, exact: locator.exact });
  if ('testId' in locator) return page.getByTestId(locator.testId);
  if ('text' in locator) return page.getByText(locator.text, { exact: locator.exact });
  if ('label' in locator) return page.getByLabel(locator.label, { exact: locator.exact });
  return page.locator(locator.css);
}

function safeUrl(raw: string, paths: string[], expectedOrigin: string) {
  const url = URL.parse(raw);
  return url && url.origin === expectedOrigin && !url.username && !url.password && !url.search && !url.hash
    && safeJourneyPath(url.pathname) && paths.includes(url.pathname) ? url : null;
}

export async function executeRun(store: RunStore, claim: Claim, origins: readonly string[], storage: EvidenceStorage) {
  const options = claim.plan.executionOptions;
  const expiresAt = performance.now() + options.runTimeoutMs;
  let browser: Browser | undefined;
  let evidence: ExecutionEvidence | undefined;
  let expired = false;
  const stop = new AbortController();
  let cancelled = false;
  let polling = false;
  const checkCancellation = async () => {
    if (polling || stop.signal.aborted) return;
    polling = true;
    try {
      if (await store.cancelled(claim)) {
        cancelled = true;
        stop.abort();
        await browser?.close().catch(() => {});
      }
    } catch {
      // A database interruption is retried on the next poll, within the run deadline.
    } finally {
      polling = false;
    }
  };
  const cancellationPoll = setInterval(() => void checkCancellation(), 200);
  const timer = setTimeout(() => {
    expired = true;
    stop.abort();
    void browser?.close().catch(() => {});
  }, options.runTimeoutMs);
  const remaining = () => Math.floor(expiresAt - performance.now());
  let trace: ReturnType<ExecutionEvidence['finishTrace']> | undefined;
  async function finish(state: StepAttempt['status'], reason: string | null) {
    trace ??= evidence?.finishTrace();
    await store.finish(claim, state, reason, await trace?.catch(() => undefined));
  }
  try {
    const policies = await store.currentPolicies(claim, origins);
    if (!policies) {
      await store.finish(claim, 'FAILED', 'POLICY_CHANGED');
      return;
    }
    await checkCancellation();
    if (cancelled) throw new StepFailure('CANCEL_REQUESTED', 'CANCELLED');
    browser = await engines[claim.browser].launch({ timeout: Math.max(1, remaining()) });
    if (cancelled) throw new StepFailure('CANCEL_REQUESTED', 'CANCELLED');
    const context = await browser.newContext({
      viewport: { width: claim.viewport.width, height: claim.viewport.height },
      serviceWorkers: 'block', acceptDownloads: false,
    });
    evidence = new ExecutionEvidence(storage, store, claim, context, policies,
      [browser.version(), process.platform, process.arch, process.env.EVIDENCE_RENDER_ID ?? 'local', 'render-v6-forum-feed'].join('|'));
    await evidence.startTrace();
    await context.routeWebSocket('**/*', (socket) => { void socket.close(); });
    let denied: string | null = null;
    let requestTime = 1000;
    const renderOrigins = [...new Set(Object.values(policies).map(({ origin }) => origin))];
    const interactive = renderOrigins.some(origin => Object.values(publicCommunitySites).some(site => site.origin === origin));
    const assets = new ReadonlyAssets({ interactive, origins: renderOrigins, remaining, signal: stop.signal,
      reserve: (origin, budget) => store.reserveRequest(origin, interactive ? 16 : options.rateLimitPerSec, budget),
      log: (url, started, status, error, method) => evidence?.logRequest(method ?? 'GET', url, started, status, error) });
    await context.route('**/*', async (route) => {
      const request = route.request();
      if (!request.isNavigationRequest() || request.resourceType() !== 'document') return assets.serve(route);
      const url = URL.parse(request.url());
      const target = url && Object.values(policies).find((policy) => safeUrl(request.url(), policy.paths, policy.origin));
      const parent = request.frame().parentFrame();
      const embedded = Boolean(parent && renderOrigins.includes('https://www.openkylin.top') && internalRenderDocument(request.url(), parent.url()));
      if ((!target && !embedded) || request.method() !== 'GET') {
        if (!parent) denied = 'TARGET_DENIED';
        return route.abort('blockedbyclient');
      }
      const started = performance.now();
      let status: number | null = null;
      try {
        const rate = embedded ? 16 : Math.min(options.rateLimitPerSec, target!.rateLimitPerSec);
        const budget = Math.min(requestTime, remaining());
        const delay = await store.reserveRequest(url!.origin, rate, budget);
        if (delay === null || delay >= budget) throw new StepFailure('NAVIGATION_TIMEOUT', 'TIMED_OUT', true);
        if (delay > 0) await sleep(delay, undefined, { signal: stop.signal });
        const timeout = Math.floor(budget - (performance.now() - started));
        if (stop.signal.aborted || timeout <= 0) throw new StepFailure('NAVIGATION_TIMEOUT', 'TIMED_OUT', true);
        const response = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout, headers: { ...request.headers(), cookie: '' } });
        try {
          status = response.status();
          if (status >= 300 && status < 400) {
            denied = 'REDIRECT_DENIED';
            return await route.abort('blockedbyclient');
          }
          const headers = response.headers();
          if (!/^text\/html(?:;|$)/i.test(headers['content-type'] ?? '') || headers['content-disposition']) {
            denied = 'NON_HTML_DENIED';
            return await route.abort('blockedbyclient');
          }
          // Public initialization uses approved origins; passive fixtures only run the injected axe audit.
          await route.fulfill({ response, headers: { 'content-type': headers['content-type'], 'cache-control': 'no-store',
            'retry-after': headers['retry-after'] ?? '',
            'content-security-policy': renderingCsp(renderOrigins, interactive) } });
        } finally {
          await response.dispose();
        }
      } catch (error) {
        denied ??= error instanceof StepFailure || error instanceof errors.TimeoutError ? 'NAVIGATION_TIMEOUT' : 'NETWORK_ERROR';
        await route.abort('failed').catch(() => {});
      } finally {
        evidence?.logRequest('GET', request.url(), started, status, denied);
      }
    });
    const page = await context.newPage();
    await evidence.attach(page);
    const actualUrl = () => {
      const current = URL.parse(page.url());
      const policy = current && Object.values(policies).find((policy) => safeUrl(page.url(), policy.paths, policy.origin));
      return policy && safeUrl(page.url(), policy.paths, policy.origin) ? page.url() : null;
    };
    async function navigate(url: URL, timeout: number) {
      const navigationStarted = performance.now();
      denied = null;
      assets.navigation();
      requestTime = timeout;
      let response;
      try {
        response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout });
      } catch (error) {
        if (denied === 'NAVIGATION_TIMEOUT' || error instanceof errors.TimeoutError) throw new StepFailure('NAVIGATION_TIMEOUT', 'TIMED_OUT', true);
        if (denied && denied !== 'NETWORK_ERROR') throw new StepFailure(denied);
        throw new StepFailure('NETWORK_ERROR', 'FAILED', true);
      }
      if (response?.status() === 429) await store.deferOrigin(url.origin, retryAfterMs(response.headers()['retry-after']));
      if (!response || !response.ok()) throw new StepFailure('HTTP_' + (response?.status() ?? 'ERROR'), 'FAILED', Boolean(response && transientHttp(response.status())));
      if (page.url() !== url.href) throw new StepFailure('UNEXPECTED_URL');
      await page.waitForLoadState('load', { timeout: Math.max(1, Math.min(10000, remaining(), timeout - (performance.now() - navigationStarted))) }).catch(() => {});
      if (interactive && remaining() > 600 && timeout - (performance.now() - navigationStarted) > 600) await page.waitForTimeout(500);
      if (interactive) {
        try { await page.waitForFunction(() => Boolean(document.body?.innerText.trim()), undefined,
          { timeout: Math.max(1, Math.min(4000, remaining(), timeout - (performance.now() - navigationStarted))) }); }
        catch { throw new StepFailure('PAGE_RENDER_TIMEOUT', 'TIMED_OUT', true); }
        try {
          const changes = await prepareCommunityPage(page, () => Math.min(remaining(), timeout - (performance.now() - navigationStarted)));
          for (const change of changes) evidence?.log('info', change);
        } catch (error) {
          evidence?.log('warning', 'PAGE_PREPARATION_TIMEOUT: ' + (error instanceof Error ? error.message.slice(0, 600) : 'unknown'));
          throw new StepFailure('PAGE_RENDER_TIMEOUT', 'TIMED_OUT', true);
        }
      }
    }
    let retryNavigation: URL | undefined;
    async function perform(step: PlanStep, timeout: number) {
      const startedAt = performance.now();
      const timeLeft = () => {
        const ms = Math.min(remaining(), Math.floor(timeout - (performance.now() - startedAt)));
        if (ms <= 0) throw new StepFailure('STEP_TIMEOUT', 'TIMED_OUT');
        return ms;
      };
      const { origin, paths } = policies![step.siteId];
      if (step.action === 'goto') {
        const url = safeUrl(origin + step.path, paths, origin);
        if (!url) throw new StepFailure('TARGET_DENIED');
        retryNavigation = url;
        await navigate(url, timeLeft());
        return;
      }
      const here = safeUrl(page.url(), paths, origin);
      if (!here) throw new StepFailure('WRONG_SITE');
      if (step.action === 'assertUrl') {
        if (!pathWithin(here.pathname, step.expectedPathPrefix)) throw new StepFailure('URL_ASSERTION');
        return;
      }
      if (step.action === 'assertTitle') {
        const title = (await page.title()).trim();
        if (step.match === 'equals' ? title !== step.expectedText : !title.includes(step.expectedText)) {
          throw new StepFailure('TITLE_ASSERTION');
        }
        return;
      }
      const target = find(page, step.locator);
      if (await target.count() !== 1) throw new StepFailure('LOCATOR_NOT_UNIQUE_OR_MISSING');
      if (!await target.isVisible()) throw new StepFailure('LOCATOR_NOT_VISIBLE');
      if (step.action === 'assertVisible') return;
      if (step.action === 'assertText') {
        const actual = (await target.innerText({ timeout: timeLeft() })).trim();
        if (step.match === 'equals' ? actual !== step.expectedText : !actual.includes(step.expectedText)) {
          throw new StepFailure('TEXT_ASSERTION');
        }
        return;
      }
      const link = target.and(page.locator('a[href]'));
      const href = await link.count() === 1 ? await link.getAttribute('href', { timeout: timeLeft() }) : null;
      const targetUrl = href && URL.parse(href, here);
      const destination = policies![step.destinationSiteId];
      if (!targetUrl || !safeUrl(targetUrl.href, destination.paths, destination.origin)
        || !pathWithin(targetUrl.pathname, step.expectedPathPrefix)) throw new StepFailure('LINK_TARGET_DENIED');
      retryNavigation = targetUrl;
      await navigate(targetUrl, timeLeft());
    }

    for (const step of claim.plan.steps) {
      if (cancelled) throw new StepFailure('CANCEL_REQUESTED', 'CANCELLED');
      if (remaining() <= 0) throw new StepFailure('RUN_TIMEOUT', 'TIMED_OUT');
      const stepId = await store.startStep(claim, step.id);
      if (!stepId) return;
      const stepStart = performance.now();
      retryNavigation = undefined;
      for (let index = 0; index <= step.maxRetries; index++) {
        evidence.beginAttempt();
        const timestamp = new Date().toISOString();
        const started = performance.now();
        const runBudget = remaining();
        const timeout = Math.max(1, Math.min(step.timeoutMs, runBudget));
        let failure: StepFailure | null = null;
        try {
          if (index > 0 && retryNavigation) await navigate(retryNavigation, timeout);
          else await perform(step, timeout);
        } catch (error) {
          failure = cancelled ? new StepFailure('CANCEL_REQUESTED', 'CANCELLED')
            : expired || remaining() <= 0 ? new StepFailure('RUN_TIMEOUT', 'TIMED_OUT')
            : error instanceof StepFailure ? error
              : error instanceof errors.TimeoutError ? new StepFailure('STEP_TIMEOUT', 'TIMED_OUT', !step.action.startsWith('assert'))
                : new StepFailure('BROWSER_ACTION_FAILED');
          if (failure.state === 'TIMED_OUT' && runBudget <= step.timeoutMs) {
            failure = new StepFailure('RUN_TIMEOUT', 'TIMED_OUT');
          }
        }
        const delayMs = retryDelayMs(index);
        const canRetry = Boolean(failure?.retryable && index < step.maxRetries && remaining() > delayMs + 1000);
        const attempt: StepAttempt = {
          attemptNo: index + 1, startedAt: timestamp, finishedAt: new Date().toISOString(),
          status: failure?.state ?? 'PASSED', durationMs: Math.round(performance.now() - started), timeoutMs: timeout,
          errorCode: failure?.code ?? null, retryable: failure?.retryable ?? false,
        };
        const currentUrl = actualUrl();
        const duration = Math.round(performance.now() - stepStart);
        const evidenceUrl = !failure || step.action.startsWith('assert') ? currentUrl : null;
        const capture = await evidence.collect(page, step, attempt, evidenceUrl, remaining, stop.signal).catch(() => undefined);
        const saved = await store.recordAttempt(claim, stepId, attempt, canRetry ? undefined : {
          duration, finalUrl: currentUrl, reason: failure?.code ?? null,
        }, capture);
        if (!saved) return;
        if (canRetry) {
          if (!await store.retryAt(claim, stepId, new Date(Date.now() + delayMs).toISOString())) return;
          await sleep(delayMs, undefined, { signal: stop.signal }).catch(() => {});
          await checkCancellation();
          if (cancelled || expired) { await finish(cancelled ? 'CANCELLED' : 'TIMED_OUT', cancelled ? 'CANCEL_REQUESTED' : 'RUN_TIMEOUT'); return; }
          if (!await store.retryAt(claim, stepId, null)) return;
          continue;
        }
        if (failure) {
          await finish(failure.state, failure.code);
          return;
        }
        break;
      }
    }
    await finish(expired ? 'TIMED_OUT' : 'PASSED', expired ? 'RUN_TIMEOUT' : null);
  } catch (error) {
    const failure = cancelled ? new StepFailure('CANCEL_REQUESTED', 'CANCELLED')
      : expired || remaining() <= 0 ? new StepFailure('RUN_TIMEOUT', 'TIMED_OUT')
      : error instanceof StepFailure ? error : new StepFailure('WORKER_ERROR');
    await finish(failure.state, failure.code);
  } finally {
    clearTimeout(timer);
    clearInterval(cancellationPoll);
    stop.abort();
    await browser?.close().catch(() => {});
  }
}
