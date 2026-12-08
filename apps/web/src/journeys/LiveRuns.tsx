import { Fragment, useEffect, useRef, useState } from 'react';
import { Activity, CalendarClock, ChevronDown, Filter, Plus, RefreshCw, ShieldCheck, Webhook } from 'lucide-react';
import { browsers } from '@openkylin/contracts';
import type { Dashboard, Me, RunDetail, RunListItem, RunState, RunTrigger, StepResult } from '@openkylin/contracts';
import { PageHeader } from '../preview/OpenKylinPreview.jsx';
import { PreviewDialog } from '../preview/PreviewAdministration';
import { errorMessage, getAll, getResource, writeResource } from '../catalog/client';
import { field, primary, secondary, textAction } from '../catalog/Editors';
import { inspectionAction, inspectionDanger } from './InspectionUI';
import LiveSchedules, { RunConfigDialog } from './LiveSchedules';
import { browserLabels } from './RunMatrixFields';
import LiveGates from '../quality/LiveGates';
import LiveMonitors from './LiveMonitors';
import LivePages from './LivePages';
import LiveIntegrations from './LiveIntegrations';
import { PageControls } from './JourneyPagination';
import { useTaskPagination } from './TaskPagination';
import { isStepWarning, runDisplayStatus, triggerLabel, triggers } from './runLabels';
import { matchesTaskView, taskViewLabel } from './taskNavigation';
import type { TaskView } from './taskNavigation';
import { RerunJourneyButton } from './RerunJourneyButton';

const panel = 'rounded-[4px] border border-[#E7E7E7] bg-white';
const running = (status: RunState) => ['PENDING', 'QUEUED', 'RUNNING'].includes(status);
const statuses = {
  PENDING: '待投递', QUEUED: '排队中', RUNNING: '运行中', PASSED: '通过', FAILED: '失败',
  TIMED_OUT: '超时', CANCELLED: '已取消', SKIPPED: '已跳过',
} as const;
const elapsed = (value: number | null) => value === null ? '—' : value < 1000 ? value + ' ms' : (value / 1000).toFixed(2) + ' s';
const time = (value: string | null) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
const runDateFormat = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' });
const triggerTone: Record<RunTrigger, string> = {
  MANUAL: 'bg-[#E7F7F1] text-[#007A53]', SCHEDULE: 'bg-[#F3F4F7] text-[#4E5969]',
  API: 'bg-[#FFF3E5] text-[#9B4C08]', CI: 'bg-[#F2F6FF] text-[#0052D9]',
};
const tabs = {
  runs: { label: '执行任务列表', icon: Activity }, schedules: { label: '定时任务 Cron', icon: CalendarClock },
  monitors: { label: '持续巡检与恢复', icon: RefreshCw },
  pages: { label: '全局页面巡检', icon: Activity },
  integrations: { label: 'API / CI 触发', icon: Webhook },
  gates: { label: 'CI 质量门禁', icon: ShieldCheck },
} as const;
const reasons: Record<string, string> = {
  POLICY_CHANGED: '环境或站点的只读范围发生变化', TARGET_DENIED: '目标超出允许路径',
  REDIRECT_DENIED: '重定向已拦截', NON_HTML_DENIED: '目标响应不符合 HTML 访问策略',
  NAVIGATION_TIMEOUT: '导航超时', NETWORK_ERROR: '网络请求失败', WRONG_SITE: '当前页面不属于节点配置的站点',
  URL_ASSERTION: 'URL 断言失败', LOCATOR_NOT_UNIQUE_OR_MISSING: '定位器未找到唯一元素', LOCATOR_NOT_VISIBLE: '元素不可见',
  TEXT_ASSERTION: '文本断言失败', TITLE_ASSERTION: '网页标题断言失败', LINK_TARGET_DENIED: '链接目标超出允许范围', STEP_TIMEOUT: '节点超时',
  RUN_TIMEOUT: '整次运行超时', BROWSER_ACTION_FAILED: '浏览器操作失败', WORKER_ERROR: '执行器中断', WORKER_LOST: '执行器租约已过期',
  CANCEL_REQUESTED: '任务已取消', QUEUE_TIMEOUT: '等待执行器或站点配额超时',
  QUEUE_RETRY: '排队已自动补试一次，等待执行器或站点配额',
};

type DisplayStatus = keyof typeof statuses | 'WARN' | 'BLOCK';
const statusLabel = (value: DisplayStatus) => value === 'WARN' ? '告警' : value === 'BLOCK' ? '质量未通过' : statuses[value];

function Status({ value }: { value: DisplayStatus }) {
  const tone = value === 'PASSED' ? 'bg-[#E3F9E9] text-[#007A53]'
    : value === 'FAILED' || value === 'TIMED_OUT' || value === 'BLOCK' ? 'bg-[#FFF0ED] text-[#B42335]'
      : value === 'WARN' ? 'bg-[#FFF3E5] text-[#9B4C08]'
      : value === 'RUNNING' ? 'bg-[#F2F6FF] text-[#0052D9]' : 'bg-[#F3F4F7] text-[#5E6D82]';
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2 py-0.5 text-xs font-medium ${tone}`}>
    <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
    {statusLabel(value)}
  </span>;
}

function showReason(reason: string) {
  return reasons[reason] ?? reason;
}

function MatrixSummary({ browsers: engines, viewports, runnerArchitectures }: RunListItem['matrix']) {
  if (!engines.length) return <span className="text-[#5E6D82]">—</span>;
  const sizes = [...new Set(viewports.map(({ width, height }) => `${width}×${height}`))];
  return <>
    <div className="flex flex-wrap gap-1">{engines.map((engine) => <span key={engine} className="rounded-xs bg-[#F3F4F7] px-1.5 py-0.5">{browserLabels[engine]}</span>)}</div>
    <div className="mt-1 font-mono text-[11px] text-[#5E6D82]">{[sizes.join(' / '), runnerArchitectures.join(' / ')].filter(Boolean).join(' · ')}</div>
  </>;
}

function RunProgress({ status, progress, quality, cancelRequestedAt }: RunListItem) {
  const { total, passed, warnings, missingBaselines, failed, timedOut, cancelled, skipped, reason } = progress;
  const completed = passed + failed + timedOut + cancelled + skipped;
  const conclusion = reason ? showReason(reason)
    : running(status) && cancelRequestedAt ? '正在取消'
      : status === 'PASSED' && quality === 'BLOCK' ? '存在未通过的质量检查'
        : status === 'PASSED' && missingBaselines > 0 ? missingBaselines + ' 个节点待建立基线'
          : status === 'PASSED' && quality === 'WARN' ? '检测规则或视觉对比产生告警'
            : status === 'PASSED' && total > 0 && passed === total ? '全部节点通过' : statuses[status];
  return <>
    {total > 0 && <div className="flex flex-wrap gap-x-2 gap-y-0.5" title="按浏览器与视口组合汇总节点结果">
      <span className="text-[#007A53]">通过 {passed - warnings}/{total}</span>
      {warnings > 0 && <span className="text-[#A55012]">告警 {warnings}</span>}
      {failed > 0 && <span className="text-[#B42335]">失败 {failed}</span>}
      {timedOut > 0 && <span className="text-[#B42335]">超时 {timedOut}</span>}
      {cancelled > 0 && <span className="text-[#5E6D82]">取消 {cancelled}</span>}
      {skipped > 0 && <span className="text-[#5E6D82]">跳过 {skipped}</span>}
    </div>}
    {total > 0 && status === 'RUNNING' && <progress aria-label="节点完成进度" value={completed} max={total}
      className="mt-1.5 block h-1.5 w-full accent-[#0052D9]" />}
    <div className="mt-1 break-words text-[#5E6D82]">{conclusion}</div>
  </>;
}

export default function LiveRuns({ identity, selectedRun, selectRun, onEvidence, view, clearView }: {
  identity: Me; selectedRun: string | null; selectRun: (id: string | null) => void; onEvidence: (id: string) => void;
  view?: TaskView; clearView?: () => void;
}) {
  const [runs, setRuns] = useState<RunListItem[] | null>(null);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [tab, setTab] = useState<keyof typeof tabs>('runs');
  const [origin, setOrigin] = useState('');
  const [browser, setBrowser] = useState('');
  const [pendingAlerts, setPendingAlerts] = useState(false);
  const alertScope = view?.kind === 'alerts' || pendingAlerts;
  const [create, setCreate] = useState(false);
  const [deleting, setDeleting] = useState<RunListItem | null>(null);
  const mayRead = identity.permissions.includes('run:read');
  const mayReadEvidence = identity.permissions.includes('evidence:read');
  const mayDelete = mayRead && identity.permissions.includes('rbac:write') && identity.permissions.includes('run:cancel');
  const pagination = useTaskPagination(runs?.length ?? 0, runs?.findIndex(({ id }) => id === selectedRun) ?? -1, () => selectRun(null));

  useEffect(() => {
    if (!mayRead || tab !== 'runs') return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const query = new URLSearchParams();
        if (filter) query.set('status', filter);
        if (origin) query.set('trigger', origin);
        if (browser) query.set('browser', browser);
        if (view?.environmentId) query.set('environmentId', view.environmentId);
        if (view?.q) query.set('q', view.q);
        const healthQuery = new URLSearchParams();
        if (view?.environmentId) healthQuery.set('environmentId', view.environmentId);
        if (view?.runnerArch) healthQuery.set('runnerArch', view.runnerArch);
        if (view?.q) healthQuery.set('q', view.q);
        const [data, dashboard] = await Promise.all([
          getAll<RunListItem>('/runs?' + query, controller.signal),
          alertScope ? getResource<Dashboard>('/dashboard?' + healthQuery, controller.signal) : undefined,
        ]);
        if (controller.signal.aborted) return;
        const alertIds = new Set(dashboard?.currentHealth.alertRunIds ?? []);
        setRuns(data.filter(run => (alertScope ? alertIds.has(run.id) : !view || matchesTaskView(run, view))
          && (!view?.runnerArch || run.matrix.runnerArchitectures.includes(view.runnerArch))));
        setError('');
        if (data.some(({ status }) => running(status))) timer = setTimeout(() => void load(), 2500);
      } catch (error) { if (!controller.signal.aborted) setError(errorMessage(error)); }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [mayRead, filter, origin, browser, reload, tab, view, alertScope]);

  const showRun = (id: string) => {
    clearView?.();
    setTab('runs');
    pagination.setPage(1);
    selectRun(id);
    setFilter('');
    setOrigin('');
    setBrowser('');
    setPendingAlerts(false);
    setReload((value) => value + 1);
  };

  function toggleDetails(id: string) {
    pagination.setPage(pagination.page);
    selectRun(selectedRun === id ? null : id);
  }

  return <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
    <PageHeader><div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-[18px] font-semibold">任务调度与执行</h1><p className="mt-0.5 text-xs text-[#5E6D82]">查看受控任务状态、运行快照和步骤结果</p></div>
      {tab === 'runs' && <div className="flex gap-2">
        <button type="button" className={secondary} disabled={!mayRead} onClick={() => setReload((value) => value + 1)}><RefreshCw className="size-3.5" />刷新</button>
        {mayRead && identity.permissions.includes('run:trigger') && <button type="button" className={primary} onClick={() => setCreate(true)}>
          <Plus className="size-3.5" />新建测试任务</button>}
      </div>}
    </div></PageHeader>
    {view && tab === 'runs' && <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-[#C5D7FA] bg-[#F2F6FF] px-4 py-2 text-xs" role="status">
      <span>{taskViewLabel(view.kind)} · {alertScope ? '各旅程 / 环境最新已完成运行' : view.runIds ? '各旅程 / 环境最新已完成运行 · 截至 ' + time(view.to) : time(view.from) + ' — ' + time(view.to)}</span><button className={secondary} onClick={() => { clearView?.(); setPendingAlerts(false); pagination.reset(); }}>清除快捷筛选</button>
    </div>}
    {create && <RunConfigDialog csrf={identity.csrfToken} close={() => setCreate(false)} onRun={(id) => { setCreate(false); showRun(id); }} />}
    {deleting && <DeleteRunDialog run={deleting} csrf={identity.csrfToken} close={() => setDeleting(null)} deleted={() => {
      setRuns((items) => items?.filter(({ id }) => id !== deleting.id) ?? null);
      if (selectedRun === deleting.id) selectRun(null);
      setDeleting(null);
      setReload((value) => value + 1);
    }} />}
    {!mayRead && <p className={panel + ' p-4 text-sm'}>当前账号无权读取运行记录。</p>}
    {mayRead && <nav aria-label="任务调度视图" className={panel + ' flex gap-5 overflow-x-auto px-4' + (tab === 'runs' ? ' rounded-b-none' : '')}>
      {(Object.keys(tabs) as (keyof typeof tabs)[]).map((value) => {
        const { icon: Icon, label } = tabs[value];
        return <button type="button" aria-pressed={tab === value} key={value}
          className={'flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 py-3 text-xs font-medium ' + (tab === value
            ? 'border-[#0052D9] text-[#0052D9]' : 'border-transparent text-[#5E6D82] hover:text-[#1D2129]')}
          onClick={() => setTab(value)}><Icon aria-hidden="true" className="size-3.5" />{label}
          {value === 'runs' && runs && !filter && !origin && !browser && <span>({runs.length})</span>}
        </button>;
      })}
    </nav>}
    {mayRead && tab === 'schedules' && <LiveSchedules identity={identity} onRun={showRun} />}
    {mayRead && tab === 'monitors' && <LiveMonitors identity={identity} onRun={showRun} />}
    {mayRead && tab === 'pages' && <LivePages identity={identity} />}
    {mayRead && tab === 'integrations' && <LiveIntegrations identity={identity} onRun={mayReadEvidence ? onEvidence : showRun} />}
    {mayRead && tab === 'gates' && <LiveGates identity={identity} onRun={mayReadEvidence ? onEvidence : showRun} />}
    {mayRead && tab === 'runs' && <section className={panel + ' -mt-4 overflow-hidden rounded-t-none border-t-0 [container-type:inline-size]'}>
      <div className="flex flex-wrap items-center gap-2.5 border-b border-[#E7E7E7] bg-[#FAFAFA] px-4 py-3.5 text-xs">
        <span className="flex items-center gap-1.5 text-[#5E6D82]"><Filter aria-hidden="true" className="size-3.5" />筛选</span>
        <select aria-label="触发来源筛选" className={field + ' !mt-0 !w-auto !py-1'} value={origin} onChange={(event) => { setOrigin(event.target.value); pagination.reset(); }}>
          <option value="">全部触发方式</option>{Object.entries(triggers).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select aria-label="任务状态筛选" className={field + ' !mt-0 !w-auto !py-1'} value={filter} onChange={(event) => { setFilter(event.target.value); pagination.reset(); }}>
          <option value="">全部状态</option>
          {Object.entries(statuses).filter(([value]) => value !== 'SKIPPED').map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
        <select aria-label="浏览器筛选" className={field + ' !mt-0 !w-auto !py-1'} value={browser} onChange={(event) => { setBrowser(event.target.value); pagination.reset(); }}>
          <option value="">全部浏览器</option>
          {browsers.map((engine) => <option value={engine} key={engine}>{browserLabels[engine]}</option>)}
        </select>
        <select aria-label="结果范围筛选" className={field + ' !mt-0 !w-auto !py-1'} value={alertScope ? 'alerts' : 'all'}
          onChange={event => { setPendingAlerts(event.target.value === 'alerts'); clearView?.(); pagination.reset(); }}>
          <option value="all">全部执行记录</option><option value="alerts">待处理告警（旅程最新运行）</option>
        </select>
      </div>
      {error && <p role="alert" className="p-4 text-sm text-[#B42335]">{error}</p>}
      {!runs && !error && <p role="status" className="p-4 text-sm">正在读取任务</p>}
      {runs && !error && (runs.length ? <div role="region" aria-label="执行任务列表，可横向滚动" tabIndex={0} className="overflow-x-auto">
        <table className="w-full min-w-[72rem] table-fixed border-collapse text-left text-xs">
          <colgroup><col className="w-[10%]" /><col className="w-[17%]" /><col className="w-[10%]" /><col className="w-[14%]" />
            <col className="w-[16%]" /><col className="w-[7%]" /><col className="w-[12%]" /><col className="w-[14%]" /></colgroup>
          <thead className="border-b border-[#E7E7E7] bg-[#F7F8FA] text-[#4E5969]"><tr className="[&>th]:px-3 [&>th]:py-3 [&>th]:font-medium">
            <th scope="col">任务 ID</th>
            <th scope="col">旅程与环境</th>
            <th scope="col">触发来源</th>
            <th scope="col">浏览器矩阵与视口</th>
            <th scope="col">执行进度与结论</th>
            <th scope="col">状态</th>
            <th scope="col">开始时间 / 耗时</th>
            <th scope="col" className="text-right">操作</th>
          </tr></thead>
          <tbody className="divide-y divide-[#EDEEF0]">
            {runs.slice(pagination.start, pagination.end).map((run) => {
              const expanded = run.id === selectedRun;
              const detailId = 'run-details-' + run.id;
              const idClass = 'whitespace-nowrap font-mono font-semibold';
              return <Fragment key={run.id}>
                <tr onClick={() => toggleDetails(run.id)} className={'cursor-pointer [&>td]:px-3 [&>td]:py-3.5 ' + (expanded ? 'bg-[#F2F6FF]' : 'hover:bg-[#F7F9FC]')}>
                  <td>{mayReadEvidence ? <button type="button" className={`${idClass} ${textAction}`} title={run.id}
                    onClick={(event) => { event.stopPropagation(); onEvidence(run.id); }}>{run.id.slice(0, 12)}</button>
                    : <span className={idClass} title={run.id}>{run.id.slice(0, 12)}</span>}</td>
                  <td className="break-words"><div className="text-sm font-medium">{run.journeyName}</div>
                    <div className="mt-1 text-[#5E6D82]">{run.environmentName} · {run.version ?? '草稿 · ' + run.sourceSha256.slice(0, 8)}</div></td>
                  <td><span className={'inline-block break-words rounded-[3px] px-2 py-0.5 ' + triggerTone[run.trigger]}>{triggerLabel(run)}</span></td>
                  <td><MatrixSummary {...run.matrix} /></td>
                  <td><RunProgress {...run} /></td>
                  <td><Status value={runDisplayStatus(run.status, run.quality)} /></td>
                  <td className="font-mono text-[11px] text-[#4E5969]">
                    {run.startedAt ? <time className="whitespace-nowrap" dateTime={run.startedAt}>{runDateFormat.format(new Date(run.startedAt))}</time> : <span>—</span>}
                    <div className="mt-1 text-[#5E6D82]">{elapsed(run.durationMs)}</div>
                  </td>
                  <td><div className="flex flex-wrap justify-end gap-1.5 whitespace-nowrap">
                    <RerunJourneyButton run={run} identity={identity} onRun={showRun} className={inspectionAction} />
                    {mayReadEvidence && <button type="button" className={inspectionAction} onClick={(event) => { event.stopPropagation(); onEvidence(run.id); }}>查看证据</button>}
                    <button type="button" className={inspectionAction} aria-expanded={expanded} aria-controls={expanded ? detailId : undefined}
                      onClick={(event) => { event.stopPropagation(); toggleDetails(run.id); }}>
                      {expanded ? '收起节点' : '查看节点'}<ChevronDown aria-hidden="true" className={'size-3' + (expanded ? ' rotate-180' : '')} />
                    </button>
                    {mayDelete && <button type="button" className={inspectionDanger}
                      disabled={running(run.status)} title={running(run.status) ? '请先取消并等待任务结束' : '删除此执行任务'}
                      onClick={(event) => { event.stopPropagation(); setDeleting(run); }}>删除任务</button>}
                  </div></td>
                </tr>
                {expanded && <tr><td colSpan={8} className="bg-[#F7F8FA] p-0">
                  <div id={detailId} className="sticky left-0 w-[100cqw] max-w-full p-3">
                    <RunDetails id={run.id} reload={reload} identity={identity} onChange={() => setReload((value) => value + 1)} />
                  </div>
                </td></tr>}
              </Fragment>;
            })}
          </tbody>
        </table>
      </div> : <p className="p-4 text-sm text-[#5E6D82]">暂无符合条件的运行。</p>)}
      {runs && !error && <PageControls label="任务分页" pagination={pagination} />}
    </section>}
  </div>;
}

function DeleteRunDialog({ run, csrf, close, deleted }: { run: RunListItem; csrf: string; close: () => void; deleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);
  async function remove() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true); setError('');
    try {
      await writeResource(`/runs/${run.id}`, { method: 'DELETE', csrf });
      deleted();
    } catch (error) { setError(errorMessage(error)); }
    finally { submitting.current = false; setBusy(false); }
  }
  return <PreviewDialog title="删除执行任务" onClose={() => { if (!submitting.current) close(); }}>
    <div className="space-y-3 p-4 text-sm">
      <p>确认删除「{run.journeyName}」的这次执行任务？</p>
      <p className="break-all font-mono text-xs text-[#5E6D82]">{run.id}</p>
      <p className="text-xs leading-6 text-[#5E6D82]">删除后，任务将从列表、看板统计与报告中移除。旅程配置、定时策略、巡检历史及已有视觉基线仍会保留。</p>
      {error && <p role="alert" className="text-xs text-[#B42335]">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={secondary} disabled={busy} onClick={close}>取消</button>
        <button type="button" className={primary + ' !bg-[#B42335] hover:!bg-[#921C2B]'} disabled={busy} onClick={() => void remove()}>
          {busy ? '正在删除…' : '确认删除'}</button>
      </div>
    </div>
  </PreviewDialog>;
}

function RunDetails({ id, reload, identity, onChange }: { id: string; reload: number; identity: Me; onChange: () => void }) {
  const [run, setRun] = useState<RunDetail | null>(null);
  const [steps, setSteps] = useState<StepResult[]>([]);
  const [selected, setSelected] = useState('');
  const [variantId, setVariantId] = useState('');
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let interval = 2000;
    let previous = '';
    async function update() {
      try {
        const detail = await getResource<RunDetail>('/runs/' + id, controller.signal);
        const variant = detail.variants.find(({ id }) => id === variantId) ?? detail.variants[0];
        const nodes = variant ? await getResource<StepResult[]>(`/runs/${id}/variants/${variant.id}/steps`, controller.signal) : [];
        if (controller.signal.aborted) return;
        setError('');
        setRun(detail);
        setSteps(nodes);
        setSelected((value) => nodes.some((node) => node.id === value) ? value : nodes[0]?.id ?? '');
        if (running(detail.status)) {
          const states = detail.status + ':' + nodes.map((node) => node.status).join(',');
          interval = states === previous ? Math.min(interval * 1.5, 10000) : 2000;
          previous = states;
          timer = setTimeout(() => void update(), interval);
        }
      } catch (error) { if (!controller.signal.aborted) setError(errorMessage(error)); }
    }
    void update();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, reload, variantId]);
  const node = steps.find(({ id }) => id === selected);
  const variant = run?.variants.find(({ id }) => id === variantId) ?? run?.variants[0];
  const reason = node?.reason || variant?.reason;
  async function cancel() {
    setBusy(true); setActionError('');
    try {
        const status = await writeResource<RunDetail>(`/runs/${id}/cancel`, { method: 'POST', csrf: identity.csrfToken, body: {} });
        setRun(status);
        onChange();
    } catch (error) { setActionError(errorMessage(error)); } finally { setBusy(false); }
  }
  return <section aria-labelledby="run-node-heading" className={panel + ' overflow-hidden'}>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E7E7] bg-[#FAFAFA] px-4 py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold" id="run-node-heading">节点详情</h2>
        <p className="break-all font-mono text-xs text-[#5E6D82]">{id}</p>
        {run && <Status value={runDisplayStatus(run.status, run.quality)} />}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {run && run.variants.length > 1 && <select aria-label="浏览器 / 视口" className={field + ' !mt-0 !w-auto max-w-full !px-2 !py-1 !text-xs'}
          value={variant?.id ?? ''} onChange={(event) => {
            setSteps([]); setSelected(''); setVariantId(event.target.value);
          }}>
          {run.variants.map((item) => <option value={item.id} key={item.id}>{browserLabels[item.browser]} · {item.viewport.width}×{item.viewport.height}
            {' · ' + statusLabel(runDisplayStatus(item.status, item.reviewQuality))}</option>)}
        </select>}
        {run && running(run.status) && identity.permissions.includes('run:cancel') && <button type="button" className={secondary}
          disabled={busy || Boolean(run.cancelRequestedAt)} onClick={() => void cancel()}>{run.cancelRequestedAt ? '正在取消' : '取消运行'}</button>}
      </div>
    </div>
    {error && <p role="alert" className="p-4 text-sm text-[#B42335]">{error}</p>}
    {actionError && <p role="alert" className="p-4 text-sm text-[#B42335]">{actionError}</p>}
    {!run && !error && <p role="status" className="p-4 text-sm">正在读取运行节点</p>}
    {run && <div className="grid gap-3 p-3 @[42rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <section className={panel + ' overflow-hidden'}>
        <h3 className="border-b border-[#E7E7E7] bg-[#FAFAFA] px-3 py-2 text-xs font-semibold">Playwright 执行步骤时间轴</h3>
        <div className="max-h-64 overflow-y-auto">
          {steps.map((item) => <button key={item.id} type="button" aria-pressed={node?.id === item.id} onClick={() => setSelected(item.id)}
            className={`flex w-full items-center justify-between gap-2 border-b border-[#F0F0F0] px-3 py-2 text-left text-xs last:border-b-0 ${node?.id === item.id ? 'bg-[#F2F6FF]' : 'hover:bg-[#FAFAFA]'}`}>
            <span className="min-w-0 break-words">{item.position}. {item.step.name}</span>
            <Status value={isStepWarning(item) ? 'WARN' : item.status} />
          </button>)}
          {!steps.length && <p className="px-3 py-2 text-xs text-[#5E6D82]">暂无节点记录。</p>}
        </div>
      </section>
      {(node || reason) && <section className={panel + ' min-w-0 space-y-2 p-3 text-xs'}>
        {node && <>
          <h3 className="text-sm font-semibold">{node.step.name}</h3>
          <p className="break-all font-mono text-[#0052D9]">{node.finalUrl ?? '尚无导航地址'}</p>
          <p className="text-[#5E6D82]">{node.step.action} · {elapsed(node.durationMs)} · 已重试 {node.retryCount} 次</p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-sm bg-[#F7F8FA] p-3 text-[#5E6D82] sm:grid-cols-4">
            <div><dt>节点 / DSL 行</dt><dd className="mt-1 break-all font-mono text-[#1D2129]">{node.step.id} · L{node.step.line}</dd></div>
            <div><dt>浏览器 / 视口</dt><dd className="mt-1 text-[#1D2129]">{variant ? `${browserLabels[variant.browser]} · ${variant.viewport.width}×${variant.viewport.height}` : '—'}</dd></div>
            <div><dt>单次超时 / 重试上限</dt><dd className="mt-1 text-[#1D2129]">{elapsed(node.step.timeoutMs)} / {node.step.maxRetries} 次</dd></div>
            <div><dt>运行版本 / 排队补试</dt><dd className="mt-1 text-[#1D2129]">{run.version ?? '草稿'} / {variant?.queueRetryCount ?? 0} 次</dd></div>
          </dl>
          {'locator' in node.step && <p className="break-all font-mono text-[11px] text-[#5E6D82]">定位器 {JSON.stringify(node.step.locator)}</p>}
          {node.attempts.length > 0 && <div className="max-h-32 overflow-auto rounded-sm border border-[#E7E7E7]"><table className="w-full text-left text-[11px]" aria-label="节点执行尝试">
            <thead className="bg-[#F7F8FA]"><tr>{['尝试', '结果', '耗时', '原因'].map(h => <th className="px-2 py-1.5 font-medium" key={h}>{h}</th>)}</tr></thead>
            <tbody>{node.attempts.map(a => <tr key={a.attemptNo} className="border-t border-[#F0F0F0]"><td className="px-2 py-1.5">第 {a.attemptNo} 次</td><td><Status value={a.status} /></td><td>{elapsed(a.durationMs)}</td><td className="break-words px-2">{a.errorCode ? showReason(a.errorCode) : '—'}</td></tr>)}</tbody>
          </table></div>}
          {node.nextRetryAt && <p className="text-[#A55012]">正在退避，下一次尝试 {time(node.nextRetryAt)}</p>}
          {node.status === 'PASSED' && node.retryCount > 0 && <p className="text-[#007A53]">重试恢复后通过，首次失败证据已保留。</p>}
          {isStepWarning(node) && <p className="text-[#A55012]">{node.missingBaseline ? '视觉回归 · 待建立基线' : '检测规则或视觉对比产生告警'}</p>}
        </>}
        {reason && <p className="text-[#B42335]">{node?.reason ? '' : '当前执行组合 · '}{showReason(reason)}</p>}
        {reason === 'QUEUE_TIMEOUT' && <p className="text-[#5E6D82]">浏览器尚未开始执行；排队补试 {variant?.queueRetryCount ?? 0} 次。节点重试仅在节点开始执行后生效。</p>}
      </section>}
    </div>}
  </section>;
}
