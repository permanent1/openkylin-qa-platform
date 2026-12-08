import { useEffect, useMemo, useRef, useState } from 'react';
import { Edit3, FileCode, GitCompare, Play } from 'lucide-react';
import { dslVersion, publicCommunityEnvironment } from '@openkylin/contracts';
import type { Batch, Environment, JourneyDraft, JourneyListEntry, JourneyVersion, Me, RunBatchInput, RunMatrix, VersionDiff } from '@openkylin/contracts';
import { ApiFailure, errorMessage, getAll, getResource, writeResource } from '../catalog/client';
import { primary, secondary } from '../catalog/Editors';
import { panel } from './JourneyCatalog';
import { defaultMatrix, RunMatrixFields } from './RunMatrixFields';
import { readPublicSourceMatrix, readSourceNodes } from './sourceNodes';

export async function readJourneySources(id: string, mayWrite: boolean, signal: AbortSignal) {
  const path = '/journeys/' + id;
  const [versions, draft] = await Promise.all([getAll<JourneyVersion>(path + '/versions', signal), mayWrite
    ? getResource<JourneyDraft>(path + '/draft', signal).catch((error) => {
      if (error instanceof ApiFailure && error.status === 404) return null;
      throw error;
    }) : Promise.resolve(null)]);
  return { versions: versions.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)), draft };
}

type Props = {
  journey: JourneyListEntry; identity: Me; environments: Environment[]; preferDraft?: boolean; initialVersionId?: string; initialEnvironmentId?: string;
  onEdit: (versionId: string | undefined, environmentId: string) => void; onRun: (id: string) => void;
};

export default function JourneyDetails({ journey, identity, environments, preferDraft, initialVersionId, initialEnvironmentId, onEdit, onRun }: Props) {
  const mayWrite = identity.permissions.includes('journey:write');
  const mayRun = identity.permissions.includes('run:trigger');
  const [data, setData] = useState<Awaited<ReturnType<typeof readJourneySources>>>();
  const [versionId, setVersion] = useState(initialVersionId);
  const [environment, setEnvironment] = useState(initialEnvironmentId ?? journey.validationEnvironmentId ?? '');
  const [matrix, setMatrix] = useState<RunMatrix>();
  const [publicRetries, setPublicRetries] = useState(2);
  const [comparison, setComparison] = useState<VersionDiff>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [focused, setFocused] = useState('');
  const sourceInput = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const comparePanel = useRef<HTMLDivElement>(null);
  const pendingRun = useRef<{ input: string; key: string }>(null);
  const path = '/journeys/' + journey.id;

  useEffect(() => {
    const controller = new AbortController();
    readJourneySources(journey.id, mayWrite, controller.signal).then((result) => {
      if (!controller.signal.aborted) setData(result);
    }).catch((error) => { if (!controller.signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, [journey.id, mayWrite]);

  const versions = data?.versions ?? [];
  const currentId = journey.currentVersionId ?? versions[0]?.id;
  const selected = versionId ?? (preferDraft && data?.draft ? '' : currentId ?? '');
  const published = versions.find(({ id }) => id === selected);
  const display = published ?? data?.draft;
  const nodes = useMemo(() => readSourceNodes(display?.source ?? ''), [display?.source]);
  const sourceMatrix = useMemo(() => readPublicSourceMatrix(display?.source ?? '') ?? defaultMatrix, [display?.source]);
  const environmentId = environments.find(({ id }) => id === environment)?.id
    ?? environments.find(({ slug }) => slug === 'staging')?.id ?? environments[0]?.id ?? '';
  const publicRun = environments.find(({ id }) => id === environmentId)?.slug === publicCommunityEnvironment;
  const compareWith = published && (versions[versions.indexOf(published) + 1] ?? versions.find(({ id }) => id !== published.id));
  const siteName = (slug: string) => journey.siteChain.find((site) => site.slug === slug || site.id === slug)?.name ?? slug;

  function jump(line: number, id: string) {
    setFocused(id);
    const input = sourceInput.current;
    if (!input) return;
    const lines = input.value.split('\n');
    const offset = lines.slice(0, line - 1).reduce((length, text) => length + text.length + 1, 0);
    input.focus({ preventScroll: true });
    input.setSelectionRange(offset, offset + (lines[line - 1]?.length ?? 0));
    input.scrollTop = Math.max(0, (line - 1) * 20 - input.clientHeight / 3);
    if (gutter.current) gutter.current.scrollTop = input.scrollTop;
  }

  async function action(callback: () => Promise<void>) {
    setPending(true);
    setError('');
    try { await callback(); }
    catch (error) {
      setError(errorMessage(error) + (error instanceof ApiFailure && Array.isArray(error.details) && error.details[0]?.message
        ? ' · ' + error.details[0].message : ''));
    } finally { setPending(false); }
  }

  function run() {
    if (!display || !environmentId || pending || (publicRun && !published)) return;
    const body: RunBatchInput = {
      trigger: 'MANUAL', mode: published ? 'STANDARD' : 'TRIAL', environmentId,
      ...(matrix ? { matrix } : publicRun ? { matrix: sourceMatrix } : {}),
      ...(publicRun ? { runtimeOverrides: { maxRetries: publicRetries } } : {}),
      journeys: published ? [{ journeyVersionId: published.id }]
        : [{ draft: { source: display.source, format: display.format, journeyId: journey.id, schemaVersion: dslVersion } }],
    };
    void action(async () => {
      const input = JSON.stringify(body);
      if (pendingRun.current?.input !== input) pendingRun.current = { input, key: crypto.randomUUID() };
      const batch = await writeResource<Batch>('/run-batches', { method: 'POST', csrf: identity.csrfToken, body, idempotencyKey: pendingRun.current.key });
      pendingRun.current = null;
      onRun(batch.runIds[0]);
    });
  }

  function compare(fromId: string) {
    if (!published) return;
    void action(async () => {
      setComparison(await getResource<VersionDiff>(`${path}/diff?fromVersionId=${fromId}&toVersionId=${published.id}`));
      requestAnimationFrame(() => comparePanel.current?.scrollIntoView({ block: 'nearest' }));
    });
  }

  return <section aria-label="旅程节点详情" className={panel + ' min-w-0 overflow-hidden'}>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E7E7] bg-[#F7F8FA] px-4 py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <FileCode aria-hidden="true" className="size-4 shrink-0 text-[#0052D9]" />
        <code className="break-all text-xs text-[#0052D9]">{journey.slug}</code><h2 className="text-sm font-semibold">{journey.name}</h2>
        <select aria-label="旅程 DSL 版本" value={selected} disabled={!data || pending}
          className="rounded-sm border border-[#DCDCDC] bg-white px-2 py-1.5 font-mono text-xs"
          onChange={(event) => { setVersion(event.target.value); setComparison(undefined); setFocused(''); setError(''); }}>
          {(data?.draft || !versions.length) && <option value="">{data?.draft ? '草稿' : '暂无版本'}</option>}
          {versions.map((entry) => <option value={entry.id} key={entry.id}>v{entry.version}{entry.id === currentId ? '（当前）' : ''}</option>)}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={secondary} disabled={!compareWith || pending} aria-expanded={Boolean(comparison)} onClick={() => {
          if (comparison) { setComparison(undefined); return; }
          if (compareWith) compare(compareWith.id);
        }}><GitCompare aria-hidden="true" className="size-3.5" />版本对比 Diff</button>
        {mayWrite && <button type="button" className={secondary} disabled={pending}
          onClick={() => onEdit(published?.id ?? (data?.draft ? '' : undefined), environmentId)}><Edit3 aria-hidden="true" className="size-3.5" />编辑 DSL</button>}
        <button type="button" className={primary} disabled={!display || !environmentId || pending || !mayRun || !journey.enabled
          || (publicRun && !published) || Boolean(matrix && (!matrix.browsers.length || !matrix.viewports.length))} onClick={run}>
          <Play aria-hidden="true" className="size-3.5 fill-current" />试运行（Playwright）</button>
      </div>
    </div>
    {error && <p role="alert" className="border-b border-[#F6D4CE] bg-[#FFF0ED] px-4 py-2.5 text-xs text-[#B42335]">{error}</p>}
    {!data && !error && <p role="status" className="p-4 text-sm">正在读取旅程详情</p>}
    {data && <>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D7F1E3] bg-[#EFFAF5] px-4 py-2 text-xs text-[#007A53]">
        <span>{published ? `已发布 · ${nodes.length} 个节点` : data.draft ? `已保存草稿 · ${nodes.length} 个节点` : '尚未保存 DSL'}</span>
        {mayRun && display && <div className="flex flex-wrap items-center gap-3 text-[#44566D]">
          <label className="flex items-center gap-2">执行环境<select value={environmentId} disabled={pending}
            className="rounded-sm border border-[#DCDCDC] bg-white px-2 py-1" onChange={(event) => {
              setEnvironment(event.target.value);
              if (environments.find(({ id }) => id === event.target.value)?.slug === publicCommunityEnvironment) {
                setMatrix((previous) => previous && { ...previous, browsers: [previous.browsers[0] ?? 'chromium'],
                  viewports: [previous.viewports[0] ?? defaultMatrix.viewports[0]] });
              }
            }}>
            <option value="">请选择</option>{environments.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
          </select></label>
          {publicRun && <label className="flex items-center gap-2">临时异常重试<select className="rounded-sm border border-[#DCDCDC] bg-white px-2 py-1"
            value={publicRetries} disabled={pending} onChange={event => setPublicRetries(Number(event.target.value))}>
            {[0, 1, 2].map(value => <option key={value} value={value}>{value} 次</option>)}</select></label>}
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={Boolean(matrix)} disabled={pending}
            onChange={(event) => setMatrix(event.target.checked ? sourceMatrix : undefined)} />自定义浏览器与视口</label>
        </div>}
      </div>
      {publicRun && <p className="border-b border-[#E7E7E7] px-4 py-2 text-xs text-[#5E6D82]">
        {published ? `运行所选已发布版本 · 每次选择一个浏览器和一个视口，默认 ${sourceMatrix.browsers[0]} · ${sourceMatrix.viewports[0].width}×${sourceMatrix.viewports[0].height}。` : '社区公开站点请先发布版本，再运行。'}
      </p>}
      {matrix && <div className="border-b border-[#E7E7E7] px-4 py-2"><RunMatrixFields value={matrix} onChange={setMatrix} disabled={pending} single={publicRun} /></div>}
      {comparison && <div ref={comparePanel} className="scroll-mt-24 space-y-2 border-b border-[#E7E7E7] px-4 py-3 text-xs">
        <label className="flex items-center gap-2">对比版本<select value={versions.find(({ version }) => version === comparison.from.version)?.id ?? ''}
          disabled={pending} className="rounded-sm border border-[#DCDCDC] bg-white px-2 py-1" onChange={(event) => compare(event.target.value)}>
          {versions.filter(({ id }) => id !== published?.id).map(({ id, version }) => <option key={id} value={id}>v{version}</option>)}
        </select></label>
        <p>新增 {comparison.added.join('、') || '—'} · 移除 {comparison.removed.join('、') || '—'} · 变更 {comparison.changed.join('、') || '—'}</p>
        <div className="grid gap-3 lg:grid-cols-2">{[comparison.from, comparison.to].map((entry) => <section key={entry.version} className={panel + ' min-w-0 p-3'}>
          <h3 className="mb-2 font-semibold">v{entry.version}</h3><pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all">{entry.source}</pre>
        </section>)}</div>
      </div>}
      <div className="grid min-w-0 lg:grid-cols-[minmax(0,0.84fr)_minmax(0,1.16fr)]">
        <section aria-label="可视化节点编排" className="max-h-[520px] overflow-y-auto border-b border-[#E7E7E7] bg-[#F7F8FA] p-4 lg:border-b-0 lg:border-r">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">可视化节点编排（{nodes.length} 节点）</h3>
            {nodes.length > 0 && <span className="text-xs text-[#5E6D82]">点击节点定位 DSL 行</span>}
          </div>
          {!nodes.length && <p className="text-xs text-[#5E6D82]">暂无可显示的节点。</p>}
          <ol className="space-y-2.5">{nodes.map((node, index) => {
            const compiled = published?.steps.find((step) => step.id === node.id);
            const timeout = compiled?.timeoutMs ?? node.timeout;
            const retries = compiled?.maxRetries ?? node.retries;
            const active = focused === node.id || (!focused && index === 0);
            return <li key={node.id + ':' + node.line}><button type="button" aria-pressed={active}
              className={'block w-full rounded-[4px] border bg-white p-3 text-left ' + (active
                ? 'border-[#0052D9] ring-1 ring-[#DAE6FF]' : 'border-[#E1E5EB] hover:border-[#9FB8E1]')}
              onClick={() => jump(node.line, node.id)}>
              <span className="flex items-start gap-2">
                <span className={'rounded-sm px-1.5 py-0.5 font-mono text-xs ' + (active ? 'bg-[#0052D9] text-white' : 'bg-[#F0F2F5] text-[#5E6D82]')}>
                  {String(index + 1).padStart(2, '0')}</span>
                <span className="min-w-0 flex-1 break-words text-sm font-medium">{node.name}</span>
                <code className="rounded-sm bg-[#F2F6FF] px-1.5 py-1 text-[11px] text-[#0052D9]">{node.action}</code>
              </span>
              <span className="ml-8 mt-2 flex flex-wrap justify-between gap-2 text-xs text-[#5E6D82]">
                <span className="break-words rounded-sm bg-[#F0F2F5] px-1.5 py-0.5">{siteName(node.site)}{node.destination && ' → ' + siteName(node.destination)}{node.path && ' · ' + node.path}</span>
                {typeof timeout === 'number' && typeof retries === 'number' && <span className="font-mono">重试 {retries} · {timeout} ms</span>}
              </span>
            </button></li>;
          })}</ol>
        </section>
        <div className="flex h-[520px] min-w-0 flex-col overflow-hidden bg-[#1B1F29]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#383F52] px-3 py-2 font-mono text-xs text-[#DCE2EC]">
            <span className="break-all">{journey.slug}.journey.{display?.format ?? 'yaml'}</span>
            <span className="rounded-sm bg-[#282D3B] px-1.5 py-1 text-[#B7CAEE]">只读 · DSL {dslVersion}</span>
          </div>
          <div className="flex min-h-0 flex-1">
            <div ref={gutter} aria-hidden="true" className="w-10 shrink-0 overflow-hidden border-r border-[#383F52] px-2 py-3 text-right font-mono text-xs leading-5 text-[#A6B3C6]">
              {display?.source.split('\n').map((_, index) => <div key={index}>{index + 1}</div>)}
            </div>
            <textarea ref={sourceInput} aria-label="DSL 源码" spellCheck={false} wrap="off" readOnly value={display?.source ?? ''}
              onScroll={(event) => { if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop; }}
              className="min-w-0 flex-1 resize-none bg-transparent px-3 py-3 font-mono text-xs leading-5 text-[#E5EAF3] outline-none" />
          </div>
        </div>
      </div>
      {published && <p className="border-t border-[#E7E7E7] px-4 py-2 text-xs text-[#5E6D82]">SHA-256 {published.sourceSha256.slice(0, 12)}</p>}
    </>}
  </section>;
}
