import { Activity, GitBranch, PlayCircle, TriangleAlert } from 'lucide-react';
import type { Dashboard, DashboardRun, DashboardSite, RunState, RunTrigger } from '@openkylin/contracts';
import { textAction } from '../catalog/Editors';
import { displayPersona } from '../journeys/JourneyCatalog';
import { browserLabels } from '../journeys/RunMatrixFields';
import { triggers } from '../journeys/runLabels';
import type { TaskView } from '../journeys/taskNavigation';

export const card = 'min-w-0 rounded-sm border border-[#E7E7E7] bg-white';
export const archLabels = { x86_64: 'x86_64', arm64: 'ARM64', riscv64: 'RISC-V' } as const;
const statuses: Record<RunState, string> = {
  PENDING: '待投递', QUEUED: '排队中', RUNNING: '运行中', PASSED: '通过', FAILED: '失败',
  TIMED_OUT: '超时', CANCELLED: '已取消',
};
const tones = {
  pass: 'bg-[#E3F9E9] text-[#007A53]', warn: 'bg-[#FFF1E9] text-[#A55012]',
  fail: 'bg-[#FFF0ED] text-[#B42335]', quiet: 'bg-[#F0F2F5] text-[#5E6D82]',
  active: 'bg-[#EAF2FF] text-[#0052D9]',
};
const siteStates = {
  HEALTHY: ['健康', 'pass'], DEGRADED: ['告警', 'warn'], FAILED: ['异常', 'fail'], UNOBSERVED: ['暂无样本', 'quiet'],
} as const;
const triggerColors: Record<RunTrigger, string> = {
  MANUAL: 'border-[#AEEBD7] bg-[#E7F7F1] text-[#007A53]', SCHEDULE: 'border-[#E7E7E7] bg-[#F3F4F7] text-[#5E6D82]',
  API: 'border-[#FFDCBF] bg-[#FFF3E5] text-[#9B4C08]', CI: 'border-[#D4E3FC] bg-[#F2F6FF] text-[#0052D9]',
};
const passTarget = 95;
const tableCell = 'px-3 py-2.5 first:pl-4 last:pr-4';
export const percent = (value: number | null) => value === null ? '—' : Number(value.toFixed(2)) + '%';

function Badge({ tone, children }: { tone: keyof typeof tones; children: React.ReactNode }) {
  return <span className={'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm px-2 py-0.5 text-xs font-medium ' + tones[tone]}>
    <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />{children}
  </span>;
}

export function Metrics({ overview, scope, mayReadCatalog, onTasks, onJourneys }: { overview: Dashboard; scope: string; mayReadCatalog: boolean;
  onTasks: (view?: TaskView) => void; onJourneys: () => void }) {
  const { summary, journeys, currentHealth: health } = overview;
  const daily = summary.runsLast24h;
  const total = Object.values(daily).reduce((count, value) => count + value, 0);
  const rate = health.passRate;
  const latestView = (kind: 'all' | 'alerts'): TaskView => ({ ...overview.filters, kind,
    runIds: kind === 'all' ? health.runIds : health.alertRunIds });
  const tile = card + ' relative min-h-[156px] p-4 sm:p-5 hover:border-[#A9C4FA]';
  const link = 'absolute inset-0 rounded-sm text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0052D9] disabled:cursor-not-allowed';
  return <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
    <section className={tile}>
      <button className={link} aria-label="查看健康执行明细" onClick={() => onTasks(latestView('all'))} />
      <h2 className="flex items-center justify-between gap-2 text-sm text-[#5E6D82]">整体健康通过率<Activity className="size-4 text-[#00A870]" aria-hidden /></h2>
      <p className="mt-3 flex items-baseline gap-3"><strong className="text-[30px] leading-none tabular-nums">{percent(rate)}</strong>
        <span className={'rounded-sm px-2 py-1 text-xs ' + (rate === null ? tones.quiet : rate >= passTarget ? tones.pass : tones.warn)}>目标 {passTarget}%</span></p>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-[#EEF0F3]" aria-hidden><div className="h-full rounded-full bg-[#00A870]" style={{ width: (rate ?? 0) + '%' }} /></div>
      <p className="mt-2 text-xs text-[#8A94A6]" title={scope}>最新已完成运行 · 健康 {health.healthyCount}/{health.journeyCount} 项旅程 / 环境</p>
    </section>
    <section className={tile}>
      <h2 className="flex items-center justify-between gap-2 text-sm text-[#5E6D82]">已纳管旅程与节点<GitBranch className="size-4 text-[#0052D9]" aria-hidden /></h2>
      <button className={link} aria-label="查看已纳管旅程与节点" disabled={!mayReadCatalog} onClick={onJourneys} />
      <p className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1"><strong className="text-[30px] leading-none">{mayReadCatalog ? journeys.length : '—'}</strong>
        <span className="text-xs text-[#5E6D82]">条核心旅程</span><span className="mx-1 text-xl text-[#D9DDE3]">/</span>
        <strong className="text-[30px] leading-none text-[#0052D9]">{mayReadCatalog ? journeys.reduce((n, j) => n + j.stepCount, 0) : '—'}</strong><span className="text-xs text-[#5E6D82]">个只读节点</span></p>
      <div className="mt-4 flex flex-wrap gap-1.5">{['社区小白', '爱好者', '开发者', '企业', '高校'].map((role) => <span key={role} className="rounded-sm bg-[#F3F4F7] px-1.5 py-1 text-[11px] text-[#5E6D82]">{role}</span>)}</div>
    </section>
    <section className={tile}>
      <h2 className="flex items-center justify-between gap-2 text-sm text-[#5E6D82]">近 24 小时执行任务<PlayCircle className="size-4 text-[#0052D9]" aria-hidden /></h2>
      <button className={link} aria-label="查看近24小时执行任务" onClick={() => onTasks({ ...overview.filters, from: new Date(Date.parse(overview.filters.to) - 86400000).toISOString(), kind: 'recent' })} />
      <p className="mt-3 flex items-baseline gap-2"><strong className="text-[30px] leading-none tabular-nums">{total}</strong><span className="text-xs text-[#8A94A6]">次执行</span></p>
      <dl className="mt-4 grid grid-cols-3 gap-1.5 text-xs">{[['定时', daily.SCHEDULE], ['CI 门禁', daily.CI], ['手动 / API', daily.MANUAL + daily.API]].map(([label, value]) =>
        <div key={label} className="flex flex-wrap justify-between gap-1 rounded-sm bg-[#F7F8FA] px-2 py-1.5"><dt className="text-[#8A94A6]">{label}</dt><dd className={'font-semibold ' + (label === 'CI 门禁' ? 'text-[#0052D9]' : '')}>{value}</dd></div>)}</dl>
    </section>
    <section className={tile}>
      <h2 className="flex items-center justify-between gap-2 text-sm text-[#5E6D82]">待处理回归告警<TriangleAlert className="size-4 text-[#ED7B2F]" aria-hidden /></h2>
      <button className={link} aria-label="查看待处理回归告警" onClick={() => onTasks(latestView('alerts'))} />
      <p className="mt-3 flex items-baseline gap-2"><strong className="text-[30px] leading-none tabular-nums text-[#E34D59]">{health.alertCount}</strong>
        <span className="rounded-sm bg-[#FFF1E9] px-2 py-1 text-xs text-[#ED7B2F]">需评审确认</span></p>
      <p className="mt-4 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#5E6D82]" title="各旅程 / 环境最新已完成运行的告警数；同一次运行可有多类告警">
        <span>链接 <b className="text-[#E34D59]">{health.categories.LINK}</b></span><span className="text-[#D9DDE3]">|</span>
        <span>无障碍 <b className="text-[#ED7B2F]">{health.categories.A11Y}</b></span><span className="text-[#D9DDE3]">|</span>
        <span>视觉 <b className="text-[#ED7B2F]">{health.categories.VISUAL}</b></span>
      </p>
    </section>
  </div>;
}

function domain(origin: string | null) {
  if (!origin) return '未配置域名';
  try { return new URL(origin).host; } catch { return origin; }
}

export function SiteMatrix({ sites, selectedId, onSelect }: { sites: DashboardSite[]; selectedId: string; onSelect: (id: string) => void }) {
  const healthy = sites.filter((site) => site.status === 'HEALTHY').length;
  return <section className={card + ' p-4'}>
    <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 className="text-sm font-semibold">社区基础设施健康矩阵（{sites.length} 个站点）</h2>
      {sites.length > 0 && <p className="text-xs text-[#8A94A6]">{healthy}/{sites.length} 健康 · 点击任意卡片按站点筛选执行记录</p>}
      {selectedId && <button type="button" className={textAction + ' ml-auto'} onClick={() => onSelect('')}>× 清除站点筛选（{sites.find(({ id }) => id === selectedId)?.name}）</button>}
    </div>
    {sites.length === 0 ? <p className="text-sm text-[#5E6D82]">当前环境暂无关联站点。</p>
      : <div className={'grid gap-2.5 ' + (sites.length === 10
        ? 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 min-[2400px]:grid-cols-10'
        : 'grid-cols-[repeat(auto-fit,minmax(min(148px,100%),1fr))]')}>
        {sites.map((site) => {
          const [status, tone] = siteStates[site.status];
          return <button type="button" key={site.id} aria-pressed={selectedId === site.id} aria-controls="dashboard-recent-runs"
            title={site.failureSummary ?? undefined} onClick={() => onSelect(selectedId === site.id ? '' : site.id)}
            className="min-w-0 rounded-sm border border-[#E7E7E7] bg-[#FAFBFD] p-3 text-left hover:border-[#B5C7FF] aria-pressed:border-[#0052D9] aria-pressed:bg-[#F4F7FF] aria-pressed:ring-1 aria-pressed:ring-[#0052D9] sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="break-words text-sm font-semibold">{site.name}</span>
              <span title={status} className={'size-2 shrink-0 rounded-full ' + (tone === 'pass' ? 'bg-[#00A870]' : tone === 'warn' ? 'bg-[#ED7B2F]' : tone === 'fail' ? 'bg-[#E34D59]' : 'bg-[#A6ADB8]')}><span className="sr-only">{status}</span></span>
            </div>
            <p className="mt-1.5 break-all font-mono text-xs text-[#5E6D82]" title={site.origin ?? undefined}>{domain(site.origin)}</p>
            <dl className="mt-3 space-y-1.5 text-xs text-[#8A94A6]">
              <div className="flex justify-between gap-2" title="当前区间内节点执行成功率，质量告警仍由右上角状态点表示"><dt>可用性</dt><dd className={'font-mono ' + (site.availabilityRate !== null && site.availabilityRate >= 99 ? 'text-[#00A870]' : 'text-[#ED7B2F]')}>{percent(site.availabilityRate)}</dd></div>
              <div className="flex justify-between gap-2"><dt>响应</dt><dd className="font-mono text-[#1D2129]">{site.avgResponseMs === null ? '—' : site.avgResponseMs + ' ms'}</dd></div>
              <div className="flex justify-between gap-2" title="最近一次运行的链接与无障碍发现项，按页面和规则去重；未采集显示横线"><dt>死链 / 无障碍</dt><dd className="font-mono">
                <span className={site.linkIssueCount ? 'text-[#E34D59]' : ''}>{site.linkIssueCount ?? '—'}</span><span className="mx-1 text-[#D9DDE3]">/</span>
                <span className={site.a11yIssueCount ? 'text-[#ED7B2F]' : 'text-[#00A870]'}>{site.a11yIssueCount ?? '—'}</span>
              </dd></div>
            </dl>
          </button>;
        })}
      </div>}
  </section>;
}

export function JourneyHealth({ journeys, mayReadCatalog, onJourneys }: {
  journeys: Dashboard['journeys']; mayReadCatalog: boolean; onJourneys: () => void;
}) {
  return <section className={card + ' p-4'}>
    <div className="mb-4 flex items-center justify-between gap-2">
      <div>
        <h2 className="text-sm font-semibold">用户旅程健康度</h2>
        <p className="mt-0.5 text-[11px] text-[#5E6D82]">各环境最新已完成运行 · 无告警组合占比</p>
      </div>
      {mayReadCatalog && <button type="button" className={textAction} onClick={onJourneys}>管理旅程</button>}
    </div>
    {journeys.length === 0 ? <p className="text-xs text-[#5E6D82]">{mayReadCatalog ? '暂无已纳管旅程。' : '当前账号无权读取旅程目录。'}</p>
      : <ul className="max-h-72 space-y-3 overflow-y-auto">
        {journeys.map((journey) => <li key={journey.id}>
          <div className="mb-1 flex items-start gap-2 text-xs">
            <span className="shrink-0 rounded-xs bg-[#EAF2FF] px-1.5 py-0.5 text-[#0052D9]">{displayPersona(journey.persona)}</span>
            <span className="min-w-0 flex-1 self-center break-words">{journey.name}</span>
            {journey.warningCount > 0 && <span className="shrink-0 self-center whitespace-nowrap text-[11px] text-[#A55012]">告警 {journey.warningCount}</span>}
            <span title={journey.sampleCount ? '通过 ' + journey.passed + '/' + journey.sampleCount + ' 个执行组合' : undefined}
              className={'shrink-0 self-center tabular-nums ' + (journey.passRate === null ? 'text-[#5E6D82]' : 'font-mono')}>
              {journey.passRate === null ? '未运行' : percent(journey.passRate)}
            </span>
          </div>
          {journey.passRate !== null && <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-[#EEF0F3]">
            <div className={'h-full rounded-full ' + (journey.passRate >= passTarget && journey.warningCount === 0 ? 'bg-[#00A870]' : 'bg-[#ED7B2F]')}
              style={{ width: journey.passRate + '%' }} />
          </div>}
        </li>)}
      </ul>}
  </section>;
}

function runConclusion(run: DashboardRun): [string, keyof typeof tones, string] {
  if (run.status === 'FAILED' || run.status === 'TIMED_OUT') return [statuses[run.status], 'fail', '存在执行异常'];
  if (run.status === 'PASSED' && run.quality === 'WARN') return ['告警', 'warn', '检测规则或视觉对比产生告警'];
  if (run.status === 'PASSED' && run.quality === 'BLOCK') return ['质量未通过', 'fail', '存在未通过的质量检查'];
  if (run.status === 'PASSED') return ['通过', 'pass', run.totalSteps && run.passedSteps === run.totalSteps ? '全部节点通过' : '执行完成'];
  return [statuses[run.status], run.status === 'RUNNING' ? 'active' : 'quiet', statuses[run.status]];
}

export function RecentRuns({ overview, query, onRun, onTasks, mayReadEvidence, pending }: {
  overview: Dashboard; query: string; onRun: (id: string) => void; onTasks: () => void; mayReadEvidence: boolean; pending: boolean;
}) {
  const runs = overview.recentRuns.slice(0, 6);
  const selected = overview.sites.find(({ id }) => id === overview.filters.recentSiteId);
  return <section className={card + ' scroll-mt-32 overflow-hidden'} id="dashboard-recent-runs" aria-busy={pending}>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E7E7] px-4 py-3">
      <div>
        <h2 className="text-sm font-semibold">最近执行记录与 CI 门禁动态</h2>
        <p className="mt-0.5 break-all text-xs text-[#5E6D82]" aria-live="polite">
          {selected && selected.name + ' · '}{query && '搜索「' + query + '」· '}显示 {runs.length} 条最新记录 · 按旅程 / 环境去重
        </p>
      </div>
      <button type="button" className={textAction} onClick={onTasks}>进入任务中心</button>
    </div>
    <div className="overflow-x-auto">
      <table className="w-full min-w-[780px] border-collapse text-left text-xs">
        <thead><tr className="border-b border-[#E7E7E7] bg-[#F8F8F8] text-[11px] text-[#5E6D82]">
          {['执行编号 (Run ID)', '用户旅程', '触发来源', '浏览器 / 架构', '节点状态', '耗时', '操作'].map((item) =>
            <th scope="col" className={tableCell + ' last:text-right'} key={item}>{item}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-[#F0F0F0]">
          {runs.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-sm text-[#5E6D82]">当前筛选下暂无运行。</td></tr>}
          {runs.map((run) => {
            const [status, tone, conclusion] = runConclusion(run);
            const duration = run.elapsedMs ?? run.durationMs;
            return <tr className="hover:bg-[#F7F9FC]" key={run.id}>
              <td className={tableCell}>
                <button type="button" className={textAction + ' font-mono'} title={run.id} onClick={() => onRun(run.id)}>{run.id.slice(0, 12)}</button>
              </td>
              <td className={tableCell}><p className="font-medium">{run.journeyName}</p>
                <p className="mt-0.5 text-[11px] text-[#5E6D82]" title={run.environmentName}>{conclusion}</p></td>
              <td className={tableCell}>
                <span className={'inline-block rounded-sm border px-1.5 py-0.5 text-[11px] whitespace-nowrap ' + triggerColors[run.trigger]}>
                  {run.trigger === 'CI' && run.pullRequestNumber ? 'CI PR #' + run.pullRequestNumber : triggers[run.trigger]}
                </span>
              </td>
              <td className={tableCell + ' font-mono text-[11px] text-[#4E5969]'}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span>{run.browsers.map((item) => browserLabels[item]).join(' / ') || '—'}</span>
                  {run.runnerArchitectures.map((item) => <span key={item} className="rounded-xs bg-[#F3F4F7] px-1 text-[#5E6D82]">{archLabels[item]}</span>)}
                </div>
              </td>
              <td className={tableCell + ' whitespace-nowrap'}><Badge tone={tone}>{status}</Badge>
                {run.totalSteps > 0 && <span className="ml-2 font-mono text-[11px] text-[#5E6D82]">{run.passedSteps}/{run.totalSteps}</span>}
                {run.warningSteps > 0 && <span className="ml-2 text-[11px] text-[#A55012]">节点告警 {run.warningSteps}</span>}
              </td>
              <td className={tableCell + ' font-mono text-[#5E6D82]'}>{duration === null ? '—' : (duration / 1000).toFixed(2) + 's'}</td>
              <td className={tableCell + ' text-right whitespace-nowrap'}>
                <button type="button" className={textAction} onClick={() => onRun(run.id)}>{mayReadEvidence ? '查看证据' : '查看任务'}</button>
              </td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  </section>;
}
