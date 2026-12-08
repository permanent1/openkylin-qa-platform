import { Type, type Static } from '@sinclair/typebox';
import { idSchema } from './catalog.js';
import { safeJourneyPath } from './journeys.js';
export function normalizePageUrl(raw: string, base: string) {
  const url = URL.parse(raw, base); const origin = URL.parse(base)?.origin;
  if (!url || url.origin !== origin || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || !safeJourneyPath(url.pathname)) return null;
  if (/\.(?:iso|deb|rpm|zip|tar|gz|exe|pdf|png|jpe?g|svg|woff2?|mp4)$/i.test(url.pathname)
    || /(?:^|\/)(?:login|logout|register|admin|delete|remove|create|submit|personal-center)(?:\/|$)/i.test(url.pathname)) return null;
  for (const key of [...url.searchParams.keys()]) if (/^(utm_\w+|from|ref)$/i.test(key)) url.searchParams.delete(key);
  if (url.search) return null;
  url.hash = ''; return url.href;
}
export type PageSite = { id: string; origin: string; paths: readonly string[]; name?: string };
export type PageCandidate = { url: string; siteId: string; name: string; pathAuthorized: boolean };
// Discovery is navigation inventory, not an archive of every article or user.
export function isInventoryNavigation(url: string) {
  const path = URL.parse(url)?.pathname;
  return !!path && !/(?:^|\/)(?:t|topic|topics|thread|threads|post|posts|u|users|tag|tags|search|latest|new|unread|top|session|auth|oauth|sign|change_language)(?:\/|$)/i.test(path)
    && !/(?:^|\/)(?:article|news|notice|detail)[/_-]?\d+(?:[./_-]|$)/i.test(path)
    && !/\/(?:articles?|news|notices?|details?)\/[^/]+(?:\/|$)/i.test(path);
}
export function pageDiscoveryCandidates(links: { href: string; text?: string }[], base: string,
  sites: (PageSite & { name?: string })[], preferred?: string, existing: readonly string[] = []) {
  const seen = new Set(existing), candidates: PageCandidate[] = []; let skipped = 0;
  for (const link of links.slice(0, 500)) {
    const parsed = URL.parse(link.href, base);
    const url = parsed && normalizePageUrl(parsed.href, parsed.origin);
    if (!url || !isInventoryNavigation(url) || !sites.some(s => s.origin === parsed!.origin)) { skipped++; continue; }
    if (seen.has(url)) continue; seen.add(url);
    const owner = pageOwner(url, sites, preferred);
    const sameOrigin = sites.filter(s => s.origin === parsed!.origin);
    const site = owner ?? sameOrigin.find(s => s.id === preferred) ?? (sameOrigin.length === 1 ? sameOrigin[0] : undefined);
    if (!site) { skipped++; continue; }
    const text = (link.text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    const known: Record<string,string> = { '/':'首页', '/index-cn.html':'首页', '/zh/home':'文档首页', '/categories':'论坛版块',
      '/dynamic/schedules.html':'活动日程', '/sig/siglist-cn.html':'SIG 中心', '/sig/application-cn.html':'SIG 申请说明',
      '/downloads/index-cn.html':'系统下载', '/support/':'软件生态', '/developers/index-cn.html':'开发者资源' };
    const meaningful = text && !/^https?:|^(?:访问平台|点击进入|查看详情|了解更多|更多|详情|more|read more)$/i.test(text);
    const name = meaningful ? text : [site.name ?? '社区平台', known[parsed!.pathname] ?? `页面入口 ${parsed!.pathname}`].join(' · ');
    if (candidates.length < 40) candidates.push({url,siteId:site.id,name:name.slice(0,100),pathAuthorized:!!owner});
    else skipped++;
  }
  return {candidates, skipped};
}
export function pageOwner(url: string, sites: PageSite[], preferred?: string) {
  const parsed = URL.parse(url); if (!parsed) return null;
  const matches = sites.filter(s => s.origin === parsed.origin && s.paths.includes(parsed.pathname));
  return matches.find(s => s.id === preferred) ?? (matches.length === 1 ? matches[0] : null);
}
export const pageInput = Type.Object({ environmentId: idSchema, siteId: idSchema,
  url: Type.String({ minLength: 1, maxLength: 500 }), name: Type.String({ minLength: 1, maxLength: 100 }),
  core: Type.Boolean(), expectedTitle: Type.String({ maxLength: 200 }), expectedText: Type.String({ maxLength: 200 }),
}, { additionalProperties: false });
export const pageEdit = Type.Object({ name: Type.String({ minLength: 1, maxLength: 100 }), core: Type.Boolean(),
  expectedTitle: Type.String({ maxLength: 200 }), expectedText: Type.String({ maxLength: 200 }) }, { additionalProperties: false });
export const pageDecision = Type.Object({ status: Type.Union([Type.Literal('APPROVED'), Type.Literal('EXCLUDED')]),
  reason: Type.Optional(Type.String({ maxLength: 300 })) }, { additionalProperties: false });
export const pageDiscoveryImport = Type.Object({ jobId: idSchema, approve: Type.Boolean(),
  pages: Type.Array(Type.Object({url: Type.String({minLength:1,maxLength:500}), name:Type.String({minLength:1,maxLength:100,pattern:'\\S'})},{additionalProperties:false}),{minItems:1,maxItems:40,uniqueItems:true}) },{additionalProperties:false});
export const pageBulkDecision = Type.Object({status:Type.Union([Type.Literal('APPROVED'),Type.Literal('EXCLUDED')]),
  reason:Type.Optional(Type.String({maxLength:300})),pages:Type.Array(Type.Object({id:idSchema,revision:Type.Integer({minimum:1})},{additionalProperties:false}),{minItems:1,maxItems:100,uniqueItems:true})},{additionalProperties:false});
export type PageInput = Static<typeof pageInput>;
export type PageRecord = PageInput & { id: string; revision: number; status: 'PENDING' | 'APPROVED' | 'EXCLUDED';
  reason: string | null; source: 'MANUAL' | 'LINK' | 'SITEMAP'; lastStatus: string | null; lastProbedAt: string | null };
export const pageProbeInput = Type.Object({ environmentId: idSchema }, { additionalProperties: false });
export const pageDiscoverInput = Type.Object({ pageId: idSchema, mode: Type.Union([Type.Literal('LINK'), Type.Literal('SITEMAP')]) }, { additionalProperties: false });
export const pageScheduleInput = Type.Object({ environmentId: idSchema, enabled: Type.Boolean(), intervalMinutes: Type.Integer({ minimum: 30, maximum: 10080 }) }, { additionalProperties: false });
export type PageCoverage = { approved: number; pending: number; excluded: number; covered: number; available: number; failed: number; ratio: number | null; windowHours: number };
export type PageProbeItem = { id: string; pageId: string; snapshot: PageRecord; status: string; result: PageProbeResult | null };
export type PageProbeResult = { status: 'AVAILABLE' | 'DEGRADED' | 'FAILED' | 'SKIPPED'; reason: string; method?: string;
  httpStatus?: number; durationMs?: number; title?: string; bytes?: number; redirectChain?: string[]; tls?: string;
  checkedAt?: string; discovered?: number; candidates?: PageCandidate[]; discoverySkipped?: number; discoveryScanned?:number;
  sitemapSources?:{url:string;httpStatus?:number;outcome:string}[];discoveryTruncated?:boolean; browser?: { title: string; textLength: number } };
export type PageProbe = { id: string; environmentId: string; kind: 'PROBE' | 'LINK' | 'SITEMAP'; status: string; trigger: string;
  createdAt: string; finishedAt: string | null; cancelRequestedAt: string | null; inventoryCount: number; items?: PageProbeItem[] };
export type PageProbeSchedule = { environmentId: string; enabled: boolean; intervalMinutes: number; nextRunAt: string | null; lastError: string | null; revision: number };
