import { setTimeout as sleep } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import type { Route } from 'playwright';
import { readonlyDocumentQuery } from './readonly-graphql.js';

const formats: Record<string, [RegExp, RegExp]> = {
  stylesheet: [/\.css$/i, /^text\/css(?:;|$)/i],
  image: [/\.(?:png|jpe?g|gif|webp|svg|ico|avif)$/i, /^image\//i],
  font: [/\.(?:woff2?|ttf|otf)$/i, /^(?:font\/|application\/(?:font|x-font|octet-stream))/i],
  script: [/\.(?:m?js)$/i, /^(?:application|text)\/(?:javascript|ecmascript)(?:;|$)/i],
  fetch: [/^\/ssr\/api\/activities\/[\w/-]+$/, /^application\/json(?:;|$)/i],
  xhr: [/^\/ssr\/api\/activities\/[\w/-]+$/, /^application\/json(?:;|$)/i],
};

export function staticAssetUrl(raw: string, kind: string, origins: readonly string[], interactive = false) {
  if (!interactive && ['script', 'xhr', 'fetch'].includes(kind)) return null;
  const url = URL.parse(raw);
  const communityImage = interactive && origins.includes('https://www.openkylin.top') && kind === 'image'
    && url?.origin === 'https://id.openkylin.top' && /^\/upload\/{1,2}\d{4}\/\d{2}\//.test(url.pathname);
  const forumImage = interactive && origins.includes('https://bbs.openkylin.top') && kind === 'image'
    && url?.origin === 'https://www.openkylin.top' && ['/public/images/beian.png', '/upload/202209/1664440595.png'].includes(url.pathname);
  if (!url || !formats[kind] || (!origins.includes(url.origin) && !communityImage && !forumImage) || url.username || url.password || url.hash
      || !formats[kind][0].test(url.pathname) || /%2e|%2f|%5c|\\/i.test(url.pathname)) return null;
  for (const [key, value] of url.searchParams) {
    if (key === '__ws' && url.origin === 'https://bbs.openkylin.top' && value === url.host
      && ['stylesheet', 'script'].includes(kind) && /^\/(stylesheets|theme-javascripts)\//.test(url.pathname)) continue;
    if (['fetch', 'xhr'].includes(kind) && /^(currentPage|pageSize|sort|year|month|typeId)$/.test(key) && /^[\w.-]{0,80}$/.test(value)) continue;
    if (!/^(?:\d+|t|v|ver|version|hash|_)$/.test(key) || !/^[\w.-]{0,80}$/.test(value)) return null;
  }
  return url;
}

// Nuxt loads modulepreload/styles as fetch or "other" before inserting a script/link.
export function renderAssetKind(raw: string, kind: string, interactive: boolean): string {
  const url = URL.parse(raw);
  if (interactive && kind === 'script' && url?.origin === 'https://bbs.openkylin.top'
    && url.pathname === '/extra-locales/overrides' && url.searchParams.size === 1
    && /^[a-f0-9]{1,64}$/.test(url.searchParams.get('v') ?? '') && !url.username && !url.password && !url.hash) return 'forum-locale';
  if (interactive && url?.origin === 'https://www.openkylin.top' && url.pathname.startsWith('/ssr/_nuxt/')) {
    if (['fetch', 'other', 'script'].includes(kind) && /\.m?js$/i.test(url.pathname)) return 'script';
    if (['fetch', 'other', 'stylesheet'].includes(kind) && /\.css$/i.test(url.pathname)) return 'stylesheet';
    if (['fetch', 'other'].includes(kind) && /^\/ssr\/_nuxt\/builds\/meta\/[a-f0-9-]{36}\.json$/.test(url.pathname)) return 'manifest';
  }
  return kind;
}

export function publicReleaseDataUrl(raw: string, kind: string, origins: readonly string[], interactive: boolean) {
  const url = URL.parse(raw);
  return interactive && origins.includes('https://www.openkylin.top') && ['xhr', 'fetch'].includes(kind)
    && url?.origin === 'https://id.openkylin.top' && url.pathname === '/prod-api/ok_releases/list'
    && !url.username && !url.password && !url.hash && url.searchParams.size === 3
    && url.searchParams.get('currentPage') === '1' && url.searchParams.get('pageSize') === '5'
    && url.searchParams.get('sort') === '-publishTime' ? url : null;
}

export function publicScheduleDataUrl(raw: string, kind: string, origins: readonly string[], interactive: boolean) {
  const url = URL.parse(raw);
  return interactive && origins.includes('https://www.openkylin.top') && ['xhr', 'fetch'].includes(kind)
    && url?.origin === 'https://id.openkylin.top' && url.pathname === '/prod-api/activities_schedule/list'
    && !url.username && !url.password && !url.hash && url.searchParams.size === 4
    && url.searchParams.get('currentPage') === '1' && url.searchParams.get('pageSize') === '999'
    && url.searchParams.get('sort') === 'startDate' && /^20\d{2}$/.test(url.searchParams.get('startDate') ?? '') ? url : null;
}

type Asset = { body: Buffer; type: string };
type Options = {
  interactive?: boolean;
  origins: string[]; remaining: () => number; signal: AbortSignal;
  reserve: (origin: string, budget: number) => Promise<number | null>;
  beforeRequest?: (origin: string) => Promise<void>;
  log: (url: string, started: number, status: number | null, error: string | null, method?: 'GET' | 'POST') => void;
};

// Share downloaded static files across steps, but retain the same per-origin request quota.
export class ReadonlyAssets {
  private cache = new Map<string, Asset>();
  private count = 0;
  constructor(private readonly options: Options) {}
  navigation() { this.count = 0; }

  async serve(route: Route) {
    const request = route.request();
    const kind = renderAssetKind(request.url(), request.resourceType(), Boolean(this.options.interactive));
    const address = URL.parse(request.url());
    const query = this.options.interactive && this.options.origins.includes('https://docs.openkylin.top')
      && address?.href === 'https://docs.openkylin.top/graphql' && request.method() === 'POST'
      && ['xhr', 'fetch'].includes(kind) && readonlyDocumentQuery(request.postData());
    const manifest = kind === 'manifest' && address && this.options.origins.includes(address.origin)
      && !address.search && !address.hash && !address.username && !address.password;
    const releases = publicReleaseDataUrl(request.url(), kind, this.options.origins, Boolean(this.options.interactive));
    const schedule = publicScheduleDataUrl(request.url(), kind, this.options.origins, Boolean(this.options.interactive));
    const locale = kind === 'forum-locale' && this.options.origins.includes('https://bbs.openkylin.top');
    const url = releases ?? schedule ?? (query || manifest || locale ? address : staticAssetUrl(request.url(), kind, this.options.origins, this.options.interactive));
    if (!url || (!query && request.method() !== 'GET')) return route.abort('blockedbyclient');
    const key = url.href + (query ? '|' + request.postData() : '');
    const cached = this.cache.get(key);
    if (cached) return route.fulfill({ body: cached.body, contentType: cached.type });
    if (this.count++ >= (this.options.interactive ? 256 : 12)) return route.abort('blockedbyclient');
    const started = performance.now();
    let status: number | null = null;
    let error: string | null = null;
    try {
      await this.options.beforeRequest?.(url.origin);
      // Reserve the small stylesheet set before image/font requests consume the navigation budget.
      if (kind === 'image' || kind === 'font') await sleep(150, undefined, { signal: this.options.signal });
      const budget = Math.min(this.options.interactive ? 15000 : 10000, this.options.remaining());
      let delay = await this.options.reserve(url.origin, budget);
      if (delay === null || delay >= budget) throw new Error('ASSET_BUDGET');
      if (delay > 0) await sleep(delay, undefined, { signal: this.options.signal });
      if (this.options.signal.aborted) throw new Error('ASSET_CANCELLED');
      await this.options.beforeRequest?.(url.origin);
      const fetchOptions = { maxRedirects: 0, maxRetries: 0, headers: { ...request.headers(), cookie: '', authorization: '' } };
      let response;
      try {
        response = await route.fetch({ ...fetchOptions, timeout: Math.max(1, Math.min(4000, budget - delay)) });
      } catch (firstError) {
        // A single transient asset timeout must not leave a normal page with a
        // blank hero. Retry only read-only GET resources, using the same quota
        // and remaining execution deadline; rejected responses are not retried.
        const retryBudget = Math.min(6000, this.options.remaining());
        if (request.method() !== 'GET' || retryBudget < 1000 || this.options.signal.aborted) throw firstError;
        delay = await this.options.reserve(url.origin, retryBudget);
        if (delay === null || delay >= retryBudget - 500) throw firstError;
        if (delay > 0) await sleep(delay, undefined, { signal: this.options.signal });
        await this.options.beforeRequest?.(url.origin);
        response = await route.fetch({ ...fetchOptions, timeout: Math.max(1, retryBudget - delay) });
      }
      try {
        status = response.status();
        const headers = response.headers();
        const type = headers['content-type'] ?? '';
        // Discourse's anonymous app bundle is ~1.5 MiB compressed / 11.3 MiB decoded.
        const forumBundle = kind === 'script' && url.origin === 'https://bbs.openkylin.top'
          && /^\/assets\/chunk\.[\da-f.]+\.js$/.test(url.pathname);
        const sizeLimit = forumBundle ? 16 * 1024 * 1024 : ['script', 'image'].includes(kind) ? 8 * 1024 * 1024 : 2 * 1024 * 1024;
        if (!response.ok() || !(kind === 'manifest' || releases || schedule ? /^application\/json(?:;|$)/i : formats[locale ? 'script' : kind][1]).test(type)
            || (headers['content-disposition'] && !/^inline(?:;|$)/i.test(headers['content-disposition']))
            || Number(headers['content-length']) > sizeLimit) throw new Error('ASSET_RESPONSE_DENIED');
        const body = await response.body();
        if (body.length > sizeLimit) throw new Error('ASSET_TOO_LARGE');
        if (this.cache.size >= 128) this.cache.clear();
        this.cache.set(key, { body, type });
        await route.fulfill({ body, contentType: type });
      } finally { await response.dispose(); }
    } catch {
      error = 'STATIC_ASSET_UNAVAILABLE';
      await route.abort('blockedbyclient').catch(() => {});
    } finally { this.options.log(url.href, started, status, error, query ? 'POST' : 'GET'); }
  }
}
