import { useEffect, useMemo, useState } from 'react';
import { Download, Plus, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { runnerArchitectures } from '@openkylin/contracts';
import type { Dashboard, DashboardFilter, Environment, Me, RunnerArchitecture } from '@openkylin/contracts';
import { apiBase, getAll, getResource, errorMessage } from '../catalog/client';
import { field, primary, secondary, textAction } from '../catalog/Editors';
import { RunConfigDialog } from '../journeys/LiveSchedules';
import { PageHeader } from '../preview/OpenKylinPreview.jsx';
import { archLabels, card, JourneyHealth, Metrics, RecentRuns, SiteMatrix } from './DashboardPanels';
import { DashboardTrend, periods } from './DashboardTrend';
import type { DashboardPeriod } from './DashboardTrend';
import type { TaskView } from '../journeys/taskNavigation';

function reportLink(filters: DashboardFilter) {
  const query = new URLSearchParams({ format: 'json', from: filters.from, to: filters.to, granularity: filters.granularity, timeZone: filters.timeZone });
  if (filters.environmentId) query.set('environmentId', filters.environmentId);
  if (filters.runnerArch) query.set('runnerArch', filters.runnerArch);
  if (filters.q) query.set('q', filters.q);
  if (filters.recentSiteId) query.set('recentSiteId', filters.recentSiteId);
  return apiBase + '/reports/quality?' + query;
}

export default function LiveDashboard({ identity, query, onRun, onTasks, onJourneys, onCreated }: {
  identity: Me; query: string; onRun: (id: string) => void; onTasks: (view?: TaskView) => void; onJourneys: () => void; onCreated: (id: string) => void;
}) {
  const mayRead = identity.permissions.includes('run:read');
  const mayReadCatalog = identity.permissions.includes('catalog:read');
  const mayReadEvidence = identity.permissions.includes('evidence:read');
  const mayCreate = mayRead && mayReadCatalog && identity.permissions.includes('run:trigger');
  const [period, setPeriod] = useState<DashboardPeriod>('7d');
  const [timeZone, setTimeZone] = useState('Asia/Shanghai');
  const [environment, setEnvironment] = useState('');
  const [architecture, setArchitecture] = useState<RunnerArchitecture | ''>('');
  const [siteId, setSiteId] = useState('');
  const [creating, setCreating] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [state, setState] = useState<{ key: string; overview?: Dashboard; error?: string }>();
  const search = query.trim().slice(0, 100);
  const filters = useMemo(() => {
    const params = new URLSearchParams({ period, timeZone });
    if (environment) params.set('environmentId', environment);
    if (architecture) params.set('runnerArch', architecture);
    if (search) params.set('q', search);
    if (siteId) params.set('recentSiteId', siteId);
    return params.toString();
  }, [period, timeZone, environment, architecture, search, siteId]);
  const key = filters + ':' + refresh + ':' + mayReadCatalog;
  const overview = state?.overview;
  const pending = state?.key !== key;
  const error = pending ? undefined : state?.error;
  const scope = [environments.find((item) => item.id === environment)?.name ?? '全部环境',
    architecture ? archLabels[architecture] : '全部架构'].join(' / ');

  useEffect(() => {
    if (!mayReadCatalog || !mayRead) return;
    const controller = new AbortController();
    void getAll<Environment>('/environments', controller.signal)
      .then((items) => { if (!controller.signal.aborted) setEnvironments(items); }).catch(() => {});
    return () => controller.abort();
  }, [mayRead, mayReadCatalog, refresh]);

  useEffect(() => {
    if (!mayRead) return;
    const controller = new AbortController();
    void getResource<Dashboard>('/dashboard?' + filters, controller.signal).then((result) => {
      if (!controller.signal.aborted) setState({ key, overview: result });
    }).catch((cause) => {
      if (!controller.signal.aborted) setState((previous) => ({ key, overview: previous?.overview, error: errorMessage(cause) }));
    });
    return () => controller.abort();
  }, [filters, key, mayRead]);

  const filterControl = <details className="group relative">
    <summary title="筛选质量数据" aria-label="筛选质量数据"
      className="grid size-8 cursor-pointer list-none place-items-center rounded-sm border border-[#DCDCDC] text-[#5E6D82] hover:bg-[#F7F8FA] group-open:text-[#0052D9] [&::-webkit-details-marker]:hidden">
      <SlidersHorizontal className="size-4" aria-hidden="true" />
    </summary>
    <div className={card + ' absolute right-0 z-10 mt-1 grid w-48 gap-2 p-3 shadow-md'}>
      <label>时间范围<select aria-label="时间范围" className={field + ' !py-1'} value={period} onChange={(event) => setPeriod(event.target.value as DashboardPeriod)}>
        <option value="24h">近 24 小时</option>{periods.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
      <label>时区<select aria-label="时区" className={field + ' !py-1'} value={timeZone} onChange={(event) => setTimeZone(event.target.value)}>
        {['Asia/Shanghai', 'UTC', 'Europe/London', 'America/New_York'].map((zone) => <option key={zone}>{zone}</option>)}
      </select></label>
      {mayReadCatalog && <label>执行环境<select aria-label="执行环境" className={field + ' !py-1'} value={environment} onChange={(event) => { setEnvironment(event.target.value); setSiteId(''); }}>
        <option value="">全部环境</option>{environments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
      <label>执行架构<select aria-label="执行架构" className={field + ' !py-1'} value={architecture} onChange={(event) => setArchitecture(event.target.value as RunnerArchitecture | '')}>
        <option value="">全部架构</option>{runnerArchitectures.map((value) => <option key={value} value={value}>{archLabels[value]}</option>)}
      </select></label>
    </div>
  </details>;

  return <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
    <PageHeader>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-xs text-[#5E6D82]">openKylin 质量观测台 / 质量概览</p>
          <h1 className="mt-0.5 text-[18px] font-semibold leading-tight">社区基础设施质量总览</h1></div>
        {mayRead && <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={secondary} onClick={() => setRefresh((value) => value + 1)}>
            <RefreshCw className={'size-3.5 ' + (pending ? 'animate-spin' : '')} aria-hidden="true" />刷新
          </button>
          {overview && !pending && !error ? <a href={reportLink(overview.filters)} className={secondary}>
            <Download className="size-3.5" aria-hidden="true" />导出周报
          </a> : <button type="button" className={secondary} disabled><Download className="size-3.5" aria-hidden="true" />导出周报</button>}
          <button type="button" className={primary} disabled={!mayCreate} onClick={() => setCreating(true)}>
            <Plus className="size-3.5" aria-hidden="true" />新建巡检任务
          </button>
        </div>}
      </div>
    </PageHeader>
    {creating && mayCreate && <RunConfigDialog csrf={identity.csrfToken} close={() => setCreating(false)} onRun={onCreated} />}
    {!mayRead && <p className={card + ' px-4 py-3 text-sm'}>当前账号无权读取质量看板。</p>}
    {mayRead && !overview && !error && <p role="status" className={card + ' p-4 text-sm'}>正在读取质量数据…</p>}
    {error && mayRead && <p role="alert" className={card + ' p-4 text-sm text-[#B42335]'}>{error} <button type="button" className={textAction}
      onClick={() => setRefresh((value) => value + 1)}>重试</button></p>}
    {overview && mayRead && <>
      <Metrics overview={overview} scope={scope} mayReadCatalog={mayReadCatalog} onTasks={onTasks} onJourneys={onJourneys} />
      <SiteMatrix sites={overview.sites} selectedId={siteId} onSelect={setSiteId} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <DashboardTrend overview={overview} period={period} setPeriod={setPeriod} filters={filterControl} />
        <JourneyHealth journeys={mayReadCatalog ? overview.journeys : []} mayReadCatalog={mayReadCatalog} onJourneys={onJourneys} />
      </div>
      <RecentRuns overview={overview} query={search} onRun={onRun} onTasks={() => onTasks()} mayReadEvidence={mayReadEvidence} pending={pending} />
    </>}
  </div>;
}
