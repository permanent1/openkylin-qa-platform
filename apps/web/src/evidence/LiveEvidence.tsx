import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Download, ExternalLink, Eye, FileCode, FileJson, FileText, Play, Plus, Shield, SlidersHorizontal, Terminal, XCircle } from 'lucide-react';
import type { Artifact, AttemptEvidence, Baseline, ConsoleEntry, Journey, Me, NetworkEntry, RuleResult, RunDetail, RunSummary, StepResult, Viewport } from '@openkylin/contracts';
import { isReadabilityWarning } from '@openkylin/contracts';
import { PageHeader } from '../preview/OpenKylinPreview.jsx';
import { PreviewDialog } from '../preview/PreviewAdministration';
import { apiBase, errorMessage, getAll, getResource, writeResource } from '../catalog/client';
import { field, primary, secondary } from '../catalog/Editors';
import { browserLabels } from '../journeys/RunMatrixFields';
import { displayPersona } from '../journeys/JourneyCatalog';
import { isStepWarning, triggerLabel } from '../journeys/runLabels';
import { findingHelp } from './assessment';
import { RerunJourneyButton } from '../journeys/RerunJourneyButton';

const panel = 'min-w-0 rounded-[4px] border border-[#E7E7E7] bg-white';
const states: Record<string, string> = { PENDING: '待投递', QUEUED: '排队中', RUNNING: '运行中', PASSED: '通过',
  FAILED: '失败', TIMED_OUT: '超时', CANCELLED: '已取消', SKIPPED: '已跳过' };
const ruleNames = { LINK: '死链与跳转可用性检测', DOM: 'DOM 结构与交互断言校验', A11Y: '无障碍规范扫描（axe-core）' };
const ruleStates = { PASS: '通过', WARN: '有告警', FAIL: '失败', NOT_CAPTURED: '未采集' };
const ruleIsAbnormal = ({ status }: RuleResult) => status === 'WARN' || status === 'FAIL';
const availability = { AVAILABLE: '可用', NOT_CAPTURED: '未采集', UPLOAD_FAILED: '上传失败', RESTRICTED: '受限', EXPIRED: '已过期' };
const contentUrl = ({ id }: Pick<Artifact, 'id'>) => apiBase + '/artifacts/' + id + '/content';
const percent = (value: number | null) => value === null ? '—' : (value / 100).toFixed(2) + '%';
const formatTime = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false });
const isActive = (status: string) => ['PENDING', 'QUEUED', 'RUNNING'].includes(status);
const stepColor = (status: string) => status === 'PASSED' ? 'text-[#007A53]' : ['FAILED', 'TIMED_OUT'].includes(status) ? 'text-[#B42335]' : 'text-[#5E6D82]';

const activeRun = (run: RunDetail) => isActive(run.status);
const failedStep = (step: StepResult) => step.status === 'FAILED' || step.status === 'TIMED_OUT';
const stepOutcome = (step: StepResult) => isStepWarning(step) ? '告警' : states[step.status];

function stepDomain(url: string | null) {
  try { return url ? new URL(url).host : ''; } catch { return ''; }
}

function useEvidenceData<T>(path: string | null, read: (path: string, signal: AbortSignal) => Promise<T>,
  poll: boolean | ((value: T) => boolean) = false, refresh = 0) {
  const [state, setState] = useState<{ path: string; value?: T; error?: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const value = await read(path!, controller.signal);
        if (!controller.signal.aborted) setState({ path: path!, value });
        if ((typeof poll === 'function' ? poll(value) : poll) && !controller.signal.aborted) timer = setTimeout(load, 2500);
      } catch (error) {
        if (!controller.signal.aborted) setState({ path: path!, error: errorMessage(error) });
      }
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, read, poll, refresh]);
  return state?.path === path ? state : undefined;
}

export default function LiveEvidence({ identity, selectedRun, selectRun }: {
  identity: Me; selectedRun: string | null; selectRun: (run: string) => void;
}) {
  const allowed = identity.permissions.includes('evidence:read') && identity.permissions.includes('run:read');
  const list = useEvidenceData<RunSummary[]>(allowed ? '/runs?limit=100' : null, getAll);
  const runs = list?.value ?? [];
  const runId = selectedRun || runs[0]?.id;
  const detail = useEvidenceData<RunDetail>(allowed && runId ? '/runs/' + runId : null, getResource, activeRun);
  const result = detail?.value;
  return <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
    <PageHeader><div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-xs text-[#5E6D82]">openKylin 质量观测台 / 证据与缺陷中心</p>
        <h1 className="mt-1 text-lg font-semibold">全链路执行证据、视觉回归与无障碍分析</h1></div>
      {allowed && <div className="flex min-w-0 flex-wrap items-center gap-2">
          <select aria-label="旅程 / 运行" className="h-9 w-full min-w-0 max-w-full rounded-sm border border-[#DCDCDC] bg-white px-3 text-xs focus:border-[#0052D9] sm:w-[22rem]"
            value={runId ?? ''} onChange={(event) => selectRun(event.target.value)}>
            {!runs.length && <option value="">暂无运行</option>}
            {runId && !runs.some(({ id }) => runId === id) && <option value={runId}>{runId}</option>}
            {runs.map((run) => <option key={run.id} value={run.id}>{run.id.slice(0, 12)} — {run.journeyName}</option>)}
          </select>
        {result && <>
          <RerunJourneyButton key={result.id} run={result} identity={identity} onRun={selectRun} label="重新运行当前旅程" />
          <a className={secondary + ' h-9'} href={apiBase + '/runs/' + result.id + '/report?format=html'} download>
            <FileText aria-hidden="true" className="size-4" />导出 HTML 报告
          </a>
          <a className={primary + ' h-9'} href={apiBase + '/runs/' + result.id + '/report?format=json'} download>
            <FileJson aria-hidden="true" className="size-4" />导出 JSON 证据包
          </a>
        </>}
      </div>}
    </div></PageHeader>
    {!allowed && <p className={panel + ' p-4 text-sm'}>当前账号无权读取证据。</p>}
    {(list?.error || detail?.error) && <p role="alert" className="text-sm text-[#B42335]">{list?.error || detail?.error}</p>}
    {allowed && !result && !detail?.error && <p className={panel + ' p-4 text-sm text-[#5E6D82]'}>{list?.value && !runId ? '暂无执行记录。' : '正在读取运行证据…'}</p>}
    {result && <RunEvidence key={result.id} run={result} identity={identity} />}
  </div>;
}

function RunEvidence({ run, identity }: { run: RunDetail; identity: Me }) {
  const [variantId, setVariant] = useState('');
  const [reviewRevision, setReviewRevision] = useState(0);
  const variant = run.variants.find(({ id }) => id === variantId) ?? run.variants[0];
  const journey = useEvidenceData<Journey>(identity.permissions.includes('catalog:read') ? '/journeys/' + run.journeyId : null, getResource)?.value;
  const path = variant ? '/runs/' + run.id + '/variants/' + variant.id + '/steps' : null;
  const poll = Boolean(variant && isActive(variant.status));
  const list = useEvidenceData<StepResult[]>(path, getResource, poll, reviewRevision);
  const nodes = list?.value ?? [];
  const passed = nodes.filter((node) => node.status === 'PASSED').length;
  const warnings = nodes.filter(isStepWarning).length;
  const failed = nodes.filter(failedStep).length;
  const remaining = nodes.length - passed - failed;
  const trace = variant?.artifacts?.find(({ kind }) => kind === 'TRACE');
  return <>
    <dl aria-label="运行摘要" className={panel + ' grid grid-cols-2 gap-x-5 gap-y-3 px-4 py-3 text-sm md:grid-cols-3 2xl:grid-cols-6 [&_dt]:text-xs [&_dt]:text-[#5E6D82] [&_dd]:mt-1'}>
      <div><dt>任务 ID</dt><dd className="break-all font-mono text-xs font-semibold text-[#0052D9]">{run.id}</dd></div>
      <div><dt>用户旅程 / 版本</dt><dd>{run.journeyName} <span className="text-xs text-[#5E6D82]">
        {run.version ? 'v' + run.version : '草稿'}{journey?.persona && ' · ' + displayPersona(journey.persona)}</span></dd></div>
      <div><dt>触发来源</dt><dd className="break-words">{triggerLabel(run)}</dd></div>
      <div><dt>浏览器 / 视口</dt><dd>
        <select aria-label="浏览器 / 视口" className="max-w-full rounded-sm border border-[#E7E7E7] bg-white px-2 py-1 text-xs"
          value={variant?.id ?? ''} onChange={(event) => setVariant(event.target.value)}>
          {run.variants.map((item) => <option value={item.id} key={item.id}>{browserLabels[item.browser]} · {item.viewport.width}×{item.viewport.height}</option>)}
        </select>
      </dd></div>
      <div><dt>总耗时</dt><dd className="font-mono text-xs">{run.durationMs === null ? '—' : (run.durationMs / 1000).toFixed(2) + 's'}</dd></div>
      <div><dt>节点统计</dt><dd className="flex flex-wrap gap-x-2 text-xs font-medium">
        {list?.value ? <>
          <span className="text-[#007A53]">通过 {passed - warnings}</span>
          <span className="text-[#A55012]">告警 {warnings}</span>
          <span className="text-[#B42335]" title="执行失败或超时的节点">失败 {failed}</span>
          {remaining > 0 && <span className="text-[#5E6D82]">其他 {remaining}</span>}
        </> : '—'}
      </dd></div>
    </dl>
    {variant && path && <VariantEvidence key={variant.id} path={path} identity={identity} nodes={nodes} error={list?.error} trace={trace}
      viewport={variant.viewport} runFinished={Boolean(run.finishedAt)} poll={poll} reviewRevision={reviewRevision}
      onBaselineApproved={() => setReviewRevision((value) => value + 1)} />}
  </>;
}

function VariantEvidence({ path, identity, viewport, runFinished, poll, nodes, error, trace, reviewRevision, onBaselineApproved }: {
  path: string; identity: Me; viewport: Viewport; runFinished: boolean; poll: boolean;
  nodes: StepResult[]; error?: string; trace?: Artifact; reviewRevision: number; onBaselineApproved: () => void;
}) {
  const [nodeId, setNode] = useState('');
  const [replay, setReplay] = useState(false);
  const node = nodes.find(({ id }) => id === nodeId) ?? nodes.find(failedStep) ?? nodes.find(isStepWarning) ?? nodes[0];
  const total = nodes.reduce((sum, step) => sum + (step.durationMs ?? 0), 0);
  let elapsed = 0;
  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(220px,1fr)_minmax(0,2fr)]">
    <section className={panel + ' overflow-hidden'} aria-label="Playwright 执行步骤时间轴">
      <div className="flex items-center justify-between border-b border-[#E7E7E7] bg-[#F7F8FA] px-4 py-3 text-sm">
        <h2 className="font-semibold">Playwright 执行步骤时间轴</h2><span className="text-xs text-[#5E6D82]">{nodes.length} 个节点</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E7E7E7] px-4 py-2.5 text-[#0052D9]">
        <button type="button" className={secondary + ' !text-[#0052D9]'} disabled={!nodes.length} onClick={() => setReplay(true)}>
          <Play aria-hidden="true" className="size-3.5" />打开 Trace
        </button>
        <ArtifactLink artifact={trace} label="下载 Trace" />
      </div>
      {error && <p role="alert" className="p-3 text-sm text-[#B42335]">{error}</p>}
      <ol className="divide-y divide-[#EDEEF0]">{nodes.map((item, index) => {
        elapsed += item.durationMs ?? 0;
        const warning = isStepWarning(item);
        const failed = failedStep(item);
        const passed = item.status === 'PASSED';
        const Icon = failed ? XCircle : warning ? AlertTriangle : passed ? CheckCircle2 : Clock;
        const domain = stepDomain(item.finalUrl);
        const previousDomain = stepDomain(nodes[index - 1]?.finalUrl ?? null);
        const crossSite = Boolean(domain && previousDomain && domain !== previousDomain);
        const color = failed ? 'text-[#B42335]' : warning ? 'text-[#A55012]' : stepColor(item.status);
        const bar = failed ? 'bg-[#E34D59]' : warning ? 'bg-[#ED7B2F]' : passed ? 'bg-[#00A870]' : 'bg-[#9AA5B8]';
        return <li key={item.id}><button type="button" onClick={() => setNode(item.id)} aria-pressed={node?.id === item.id}
          className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2.5 gap-y-1.5 px-4 py-3 text-left hover:bg-[#FAFAFA] aria-pressed:bg-[#F2F6FF]">
          <Icon aria-hidden="true" className={'mt-0.5 size-4 ' + color} />
          <span className="min-w-0 break-words text-sm"><span className="sr-only">{stepOutcome(item)}：</span>{item.position}. {item.step.name}</span>
          <span className="mt-0.5 font-mono text-xs text-[#5E6D82]">{item.durationMs === null ? '—' : item.durationMs + 'ms'}</span>
          <span className="col-span-2 col-start-2 flex flex-wrap items-center gap-1.5">
            {crossSite && <span className="rounded-xs bg-[#FFF1E9] px-1 text-xs text-[#A55012]">跨站</span>}
            <span className="break-all font-mono text-xs text-[#5E6D82]">{domain || item.step.action}</span>
            {item.nextRetryAt && <span className="text-xs text-[#A55012]">等待重试 · {formatTime(item.nextRetryAt)}</span>}
            {item.status === 'PASSED' && item.retryCount > 0 && <span className="text-xs text-[#007A53]">重试恢复后通过</span>}
          </span>
          <span className="col-span-2 col-start-2 h-1 overflow-hidden rounded-full bg-[#EBEDF0]">
            <span className={'block h-full ' + bar} style={{ width: (total ? elapsed / total * 100 : 0) + '%' }} />
          </span>
        </button></li>;
      })}</ol>
    </section>
    {replay && <TraceReplay nodes={nodes} activeId={node?.id} close={() => setReplay(false)} />}
    {node && <NodeEvidence key={node.id} path={path + '/' + node.id} identity={identity} viewport={viewport}
      runFinished={runFinished} poll={poll} reviewRevision={reviewRevision} onBaselineApproved={() => {
        setNode(node.id);
        onBaselineApproved();
      }} />}
  </div>;
}

function TraceReplay({ nodes, activeId, close }: { nodes: StepResult[]; activeId?: string; close: () => void }) {
  const [index, setIndex] = useState(() => Math.max(0, nodes.findIndex(({ id }) => id === activeId)));
  const [playing, setPlaying] = useState(false);
  const node = nodes[index];
  const hasNext = index + 1 < nodes.length;
  useEffect(() => {
    if (!playing || !hasNext) return;
    const timer = setTimeout(() => setIndex((value) => value + 1), 750);
    return () => clearTimeout(timer);
  }, [playing, hasNext, index]);
  return <PreviewDialog title="Trace 回放 · 执行步骤" wide onClose={close}>
    {node && <div className="space-y-4 p-4 text-sm">
      <div className="space-y-2 rounded-sm border border-[#E7E7E7] bg-[#F7F8FA] p-4">
        <h3 className="font-semibold">{node.position}. {node.step.name}</h3>
        <p className="break-all font-mono text-xs">{node.finalUrl ?? '尚无导航地址'}</p>
        <p className="text-xs text-[#5E6D82]">{node.step.action} · {stepOutcome(node)} · {node.durationMs === null ? '—' : node.durationMs + ' ms'} · 重试 {node.retryCount} 次</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-[#5E6D82]">{index + 1} / {nodes.length} 节点</span>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondary} disabled={index === 0} onClick={() => { setPlaying(false); setIndex(index - 1); }}>上一步</button>
          <button type="button" className={secondary} onClick={() => {
            if (!hasNext) { setIndex(0); setPlaying(true); } else setPlaying(!playing);
          }}>{playing && hasNext ? '暂停回放' : '播放回放'}</button>
          <button type="button" className={secondary} disabled={!hasNext} onClick={() => { setPlaying(false); setIndex(index + 1); }}>下一步</button>
        </div>
      </div>
    </div>}
  </PreviewDialog>;
}

function NodeEvidence({ path, identity, viewport, runFinished, poll, reviewRevision, onBaselineApproved }: {
  path: string; identity: Me; viewport: Viewport; runFinished: boolean; poll: boolean;
  reviewRevision: number; onBaselineApproved: () => void;
}) {
  const resource = useEvidenceData<StepResult>(path, getResource, poll, reviewRevision);
  const node = resource?.value;
  const [tab, setTab] = useState<'visual' | 'rules' | 'logs'>('visual');
  const [attemptNo, setAttempt] = useState(0);
  const evidence = node?.evidence?.find((item) => item.attemptNo === attemptNo) ?? node?.evidence?.at(-1);
  const abnormalRules = evidence?.rules.filter(ruleIsAbnormal).reduce((total, rule) =>
    total + Math.max(1, rule.findings.filter((finding) => rule.rule === 'A11Y' && rule.status === 'WARN'
      ? isReadabilityWarning(finding) : finding.code !== 'LINKS_SKIPPED').length), 0) ?? 0;
  const hasRuleResult = evidence?.rules.some(({ status }) => status !== 'NOT_CAPTURED');
  const Tabs = [
    { id: 'visual', title: '视觉回归对比 (Visual Diff)', icon: Eye, alert: evidence?.visual.status === 'DIFFERENT' && !evidence.visualBaselineReview },
    { id: 'rules', title: '检测规则结果' + (hasRuleResult ? ' (' + abnormalRules + ' 异常)' : ''), icon: Shield, alert: abnormalRules > 0 },
    { id: 'logs', title: '网络与控制台日志' + (evidence ? ' (' + evidence.networkCount + ')' : ''), icon: Terminal,
      alert: Boolean(node && failedStep(node) && (evidence?.networkErrorCount || evidence?.consoleErrorCount)) },
  ] as const;
  return <section className={panel + ' overflow-hidden'} aria-label="节点证据">
    {resource?.error && <p role="alert" className="p-3 text-sm text-[#B42335]">{resource.error}</p>}
    {node && <>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E7E7] bg-[#F7F8FA] p-4">
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-2">
          <code className="break-all text-xs text-[#5E6D82]">{node.step.id}</code>
          <h2 className="text-base font-semibold">{node.step.name}</h2>
          <ResultBadge tone={failedStep(node) ? 'fail' : isStepWarning(node) ? 'warn' : node.status === 'PASSED' ? 'pass' : 'neutral'}>{stepOutcome(node)}</ResultBadge>
        </div>
          <p className="mt-1 break-all font-mono text-xs text-[#0052D9]">{node.finalUrl && /^https?:\/\//i.test(node.finalUrl)
            ? <a href={node.finalUrl} target="_blank" rel="noopener noreferrer" className="hover:underline">{node.finalUrl}</a>
            : node.step.action}</p>
          </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {node.finalUrl && /^https?:\/\//i.test(node.finalUrl) && <a className={secondary} href={node.finalUrl}
            target="_blank" rel="noopener noreferrer" title="打开当前网站，证据截图保留采集时的页面">
            <ExternalLink aria-hidden className="size-3.5" />打开原网站</a>}
          {(node.evidence?.length ?? 0) > 1 && <label className="flex shrink-0 items-center gap-2 whitespace-nowrap text-xs">执行尝试
          <select className={field + ' !mt-0 !py-1.5'} value={evidence?.attemptNo ?? ''} onChange={(event) => setAttempt(Number(event.target.value))}>
            {!node.evidence?.length && <option value="">暂无已采集尝试</option>}
            {node.evidence?.map((item) => <option key={item.attemptNo} value={item.attemptNo}>
              第 {item.attemptNo} 次 · {states[node.attempts.find((attempt) => attempt.attemptNo === item.attemptNo)?.status ?? 'PENDING']}
            </option>)}
          </select>
          </label>}
          <code className="break-all rounded-sm border border-[#E7E7E7] bg-white px-2 py-1 text-xs text-[#4E5969]">{node.step.action}</code>
        </div>
      </header>
      <nav aria-label="证据类型" className="flex gap-x-4 overflow-x-auto border-b border-[#E7E7E7] px-4">
        {Tabs.map(({ id, title, icon: Icon, alert }) => <button type="button" aria-pressed={tab === id} key={id} onClick={() => setTab(id)}
          className={'flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 py-3 text-sm ' + (tab === id ? 'border-[#0052D9] text-[#0052D9]' : 'border-transparent text-[#384559]')}>
          <Icon className="size-4" />{title}{alert && <span role="img" aria-label="有异常" className="size-2 rounded-full bg-[#E34D59]" />}
        </button>)}
      </nav>
      <div className="p-4">
        {!evidence && <p className="text-sm text-[#5E6D82]">{node.reason === 'QUEUE_TIMEOUT' ? '等待执行器超时，浏览器尚未启动，未采集节点证据。' : '此节点暂无采集证据。' + (node.reason ? ' 原因 ' + node.reason : '')}</p>}
        {evidence && tab === 'visual' && <VisualEvidence key={evidence.attemptNo} evidence={evidence} viewport={viewport} pageUrl={node.finalUrl}
          mayWrite={runFinished && identity.permissions.includes('baseline:write')} csrf={identity.csrfToken} onBaselineApproved={onBaselineApproved} />}
        {evidence && tab === 'rules' && <RulesEvidence key={evidence.attemptNo} evidence={evidence} action={node.step.action} />}
        {evidence && tab === 'logs' && <LogsEvidence key={evidence.attemptNo} evidence={evidence} path={path} />}
      </div>
    </>}
  </section>;
}

function ArtifactLink({ artifact, label }: { artifact?: Artifact; label: string }) {
  if (artifact?.availability !== 'AVAILABLE') return <span className="text-xs text-[#5E6D82]">{label} · {artifact ? availability[artifact.availability] : '未采集'}</span>;
  return <a className={secondary} href={contentUrl(artifact) + '?download=true'} download><Download aria-hidden className="size-3.5" />{label}</a>;
}

function EvidenceImage({ artifact, fullArtifact, alt, className }: { artifact: Pick<Artifact, 'id'>; fullArtifact?: Pick<Artifact, 'id'>; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  return failed ? <p role="status" className="p-4 text-sm text-[#B42335]">{alt}无法读取，该证据可能已过期或文件缺失。</p>
    : <><img src={contentUrl(artifact)} alt={alt} fetchPriority="high" decoding="async" onError={() => setFailed(true)} className={(className ?? 'block h-auto w-full') + ' cursor-zoom-in'}
      tabIndex={0} title="点击放大查看完整截图" onClick={() => setOpen(true)}
      onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setOpen(true); } }} />
      {open && <PreviewDialog title={'完整截图 · ' + alt} wide onClose={() => setOpen(false)}>
        <div className="p-4"><a className="text-sm text-[#0052D9]" href={contentUrl(fullArtifact ?? artifact)} target="_blank" rel="noopener">新标签页查看原尺寸截图</a>
          <div className="mt-3 max-h-[75dvh] overflow-auto"><img decoding="async" src={contentUrl(fullArtifact ?? artifact)} alt={alt + '原图'} className="mx-auto h-auto max-w-full" /></div></div>
      </PreviewDialog>}
    </>;
}

function VisualEvidence({ evidence, viewport, pageUrl, mayWrite, csrf, onBaselineApproved }: {
  evidence: AttemptEvidence; viewport: Viewport; pageUrl: string | null; mayWrite: boolean; csrf: string; onBaselineApproved: () => void;
}) {
  const [selectedMode, setMode] = useState<'slider' | 'side' | 'diff'>('slider');
  const [slider, setSlider] = useState(52);
  const [showFullPage, setShowFullPage] = useState(false);
  const [approval, setApproval] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const current = evidence.artifacts.find(({ kind }) => kind === 'SCREENSHOT_CURRENT');
  const visual = evidence.visual;
  const baselines = useEvidenceData<Baseline[]>((mayWrite || visual.status === 'NO_BASELINE') && current?.availability === 'AVAILABLE' ? '/baselines?artifactId=' + current.id : null,
    getResource, false, refresh);
  const activeBaseline = baselines?.value?.find(({ status }) => status === 'APPROVED');
  const currentRecord = baselines?.value?.find(({ artifactId }) => artifactId === current?.id);
  const isCurrentBaseline = evidence.visualBaselineReview === 'APPROVED';
  const visualWarning = visual.status === 'DIFFERENT' || visual.status === 'NO_BASELINE';
  const reviewed = visualWarning && Boolean(evidence.visualBaselineReview);
  const compareWithSelf = reviewed && isCurrentBaseline && current?.availability === 'AVAILABLE';
  const capturedBaseline = evidence.artifacts.find(({ kind, availability }) => kind === 'SCREENSHOT_BASELINE' && availability === 'AVAILABLE');
  const reference = !capturedBaseline && visual.status === 'NO_BASELINE' ? activeBaseline : undefined;
  const baseline = compareWithSelf ? current : capturedBaseline ?? (reference ? { id: reference.artifactId } : undefined);
  const previewOnly = compareWithSelf || Boolean(reference);
  const mode = previewOnly && selectedMode === 'diff' ? 'slider' : selectedMode;
  const diff = evidence.artifacts.find(({ kind, availability }) => kind === 'SCREENSHOT_DIFF' && availability === 'AVAILABLE');
  const updating = Boolean(activeBaseline);
  const approvalLabel = updating ? '确认无误，更新为新基线' : '新建基线';
  const visualLabels = { MATCH: '视觉一致', DIFFERENT: '超过阈值', NO_BASELINE: '待建立基线', NOT_CAPTURED: '未生成比较' };
  const visualTone = reviewed || visual.status === 'MATCH' ? 'pass' : visualWarning ? 'warn' : 'neutral';
  const frame = 'relative mx-auto w-full overflow-hidden bg-white';
  const imageClass = 'block h-auto w-full';
  const fullPage = evidence.artifacts.find(item => item.kind === 'SCREENSHOT_FULL' && item.availability === 'AVAILABLE');
  const snapshotSize = viewport.width < viewport.height ? { maxWidth: viewport.width } : undefined;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-[#E7E7E7] bg-[#F7F8FA] p-3 text-xs">
      <div className="flex flex-wrap items-center gap-3">
        <span>像素差异率 <strong className={compareWithSelf || visual.status === 'MATCH' ? 'text-[#007A53]' : !reviewed && visual.status === 'DIFFERENT' ? 'text-[#A55012]' : 'text-[#5E6D82]'}>{percent(compareWithSelf ? 0 : visual.differenceBps)}</strong></span>
        <span>告警阈值 <code>{percent(visual.thresholdBps)}</code></span>
        <span>视口 <code>{viewport.width}×{viewport.height}</code></span>
        {Boolean(visual.ignoredRegions?.length) && <span className="text-[#5E6D82]">已忽略动态内容</span>}
        <ResultBadge tone={visualTone}>
          {compareWithSelf ? '视觉一致' : reviewed ? '基线已确认' : visualLabels[visual.status]}
        </ResultBadge>
      </div>
      {fullPage && <button type="button" aria-pressed={showFullPage} onClick={() => setShowFullPage(value => !value)} className={secondary + ' ml-auto'}>
        <ExternalLink className="size-3.5" />{showFullPage ? '返回视口对比' : '完整网页截图'}</button>}
      {mayWrite && current?.availability === 'AVAILABLE' && <button className={secondary} type="button" disabled={!baselines?.value || visual.status === 'MATCH' || isCurrentBaseline || visual.status === 'NOT_CAPTURED'}
        onClick={() => setApproval(isCurrentBaseline ? '当前截图已设为基线' : approvalLabel)}>
        {updating ? <CheckCircle2 aria-hidden="true" className="size-3.5" /> : <Plus aria-hidden="true" className="size-3.5" />}
        {visual.status === 'MATCH' ? '视觉一致，无需更新基线' : isCurrentBaseline ? '当前截图已设为基线' : approvalLabel}
      </button>}
    </div>
    {baselines?.error && <p role="alert" className="text-xs text-[#B42335]">无法读取基线状态 · {baselines.error}
      <button className="ml-2 text-[#0052D9] hover:underline" type="button" onClick={() => setRefresh((value) => value + 1)}>重试</button></p>}
    {!showFullPage && baseline && current?.availability === 'AVAILABLE' && <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-label="视觉对比方式" className="inline-flex flex-wrap items-center rounded-sm border border-[#DCDCDC] p-0.5 text-xs">
      {([['slider', '滑动对比'], ['side', '并排对比'], ['diff', '差异高亮']] as const).map(([id, text]) =>
        <button key={id} type="button" aria-pressed={mode === id} disabled={previewOnly && id === 'diff'} onClick={() => setMode(id)}
          className="rounded-xs px-2.5 py-1.5 text-[#4E5969] hover:bg-[#F7F8FA] aria-pressed:bg-[#EAF2FF] aria-pressed:text-[#0052D9] disabled:opacity-50">{text}</button>)}
      </div>
    </div>}
    {current?.availability !== 'AVAILABLE' ? <p className="text-sm text-[#5E6D82]">当前截图 · {current ? availability[current.availability] : '未采集'}</p>
      : <div className="overflow-hidden rounded border border-[#E7E7E7] bg-[#F7F8FA]">
        <SnapshotBar url={pageUrl} artifact={showFullPage && fullPage ? fullPage : mode === 'diff' && diff ? diff : current} label={showFullPage ? '完整网页 · 点击查看原图' : baseline && mode === 'diff' ? '像素差异' : 'Current 本次采集'} />
        {showFullPage && fullPage ? <div role="region" aria-label="完整网页截图，可滚动" tabIndex={0} className="max-h-[65dvh] overflow-auto">
          <EvidenceImage key={fullPage.id} artifact={fullPage} alt="完整网页长截图" className="mx-auto block h-auto w-full" />
        </div> : baseline && mode === 'slider' ? <div className={frame + ' focus-within:ring-2 focus-within:ring-inset focus-within:ring-[#0052D9]'} style={snapshotSize}>
            <EvidenceImage artifact={current} fullArtifact={fullPage} alt="当前采集截图" className={imageClass} />
            <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ clipPath: 'inset(0 ' + (100 - slider) + '% 0 0)' }}>
              <EvidenceImage key={baseline.id} artifact={baseline} alt="基线截图" className={imageClass} />
            </div>
            <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 z-10 w-px -translate-x-1/2 bg-[#0052D9]" style={{ left: slider + '%' }}>
              <span className="absolute top-1/2 left-1/2 grid size-8 -translate-1/2 place-items-center rounded-full border-2 border-white bg-[#0052D9] text-white shadow-md">
                <SlidersHorizontal className="size-4" />
              </span>
            </div>
            <input aria-label="视觉对比滑块" className="absolute inset-0 z-20 h-full w-full cursor-ew-resize opacity-0"
              type="range" min="0" max="100" value={slider} onChange={(event) => setSlider(Number(event.target.value))} />
            <p aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-2 z-10 mx-auto w-fit rounded-sm bg-[#1D2129]/85 px-2 py-1 text-xs text-white">
              基线 / 当前 · {slider}%
            </p>
        </div> : baseline && mode === 'side' ? <div className="grid gap-2 sm:grid-cols-2">
          <figure><figcaption className="bg-[#1D2129] px-3 py-2 text-xs text-white">
            <a className="hover:underline" href={contentUrl(baseline)} target="_blank" rel="noopener">基线截图</a>
          </figcaption><div className={frame} style={snapshotSize}><EvidenceImage key={baseline.id} artifact={baseline} alt="基线截图" className={imageClass} /></div></figure>
          <figure><figcaption className="bg-[#1D2129] px-3 py-2 text-xs text-white">当前采集</figcaption>
            <div className={frame} style={snapshotSize}><EvidenceImage key={current.id} artifact={current} fullArtifact={fullPage} alt="当前采集截图" className={imageClass} /></div></figure>
        </div> : baseline && mode === 'diff' ? (diff ? <EvidenceImage key={diff.id} artifact={diff} alt="差异高亮图" className="mx-auto block max-h-[580px] max-w-full object-contain" />
          : <p className="p-3 text-sm">差异图未采集或不可用。</p>)
          : <div className={frame} style={snapshotSize}><EvidenceImage key={current.id} artifact={current} fullArtifact={fullPage} alt="当前采集截图" className={imageClass} /></div>}
      </div>}
    {approval && current && <BaselineDialog artifact={current} csrf={csrf} title={approval}
      baseline={currentRecord} history={baselines?.value ?? []} refresh={() => setRefresh((value) => value + 1)}
      onApproved={onBaselineApproved} close={() => setApproval(undefined)} />}
  </div>;
}

function SnapshotBar({ url, label, artifact }: { url: string | null; label: string; artifact: Artifact }) {
  return <div className="flex items-center gap-2 bg-[#1D2129] px-3 py-2 text-xs text-white">
    <span aria-hidden="true" className="flex shrink-0 gap-1">
      <span className="size-2 rounded-full bg-[#E34D59]" /><span className="size-2 rounded-full bg-[#ED7B2F]" /><span className="size-2 rounded-full bg-[#00A870]" />
    </span>
    <span title={url ?? undefined} className="min-w-0 flex-1 truncate font-mono">{url ?? '节点截图'}</span>
    <a title="打开完整截图" href={contentUrl(artifact)} target="_blank" rel="noopener"
      className="shrink-0 rounded-xs bg-[#0052D9] px-1.5 py-0.5 hover:underline">{label}</a>
  </div>;
}

const baselineLabels = { CANDIDATE: '待审批', APPROVED: '已批准', REJECTED: '已拒绝', SUPERSEDED: '已替换' };

function BaselineDialog({ artifact, csrf, title, baseline, history, refresh, onApproved, close }: {
  artifact: Artifact; csrf: string; title: string; baseline?: Baseline; history: Baseline[];
  refresh: () => void; onApproved: () => void; close: () => void;
}) {
  const [selected, setSelected] = useState<Baseline>();
  const [reason, setReason] = useState(title === '新建基线' ? '确认当前截图，建立视觉基线' : '确认当前截图无误，更新视觉基线');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const record = selected && selected.status !== 'CANDIDATE' ? selected : baseline ?? selected;
  const canDecide = !record || record.status === 'CANDIDATE';
  async function decide(action: 'approve' | 'reject') {
    setBusy(true); setError('');
    try {
      const candidate = await writeResource<Baseline>('/baselines/candidates', { method: 'POST', body: { artifactId: artifact.id }, csrf });
      setSelected(candidate);
      const result = candidate.status === 'CANDIDATE' ? await writeResource<Baseline>('/baselines/' + candidate.id + '/' + action,
        { method: 'POST', body: { reason: reason.trim() }, csrf }) : candidate;
      setSelected(result);
      if (result.status === 'APPROVED') onApproved();
      refresh();
    } catch (error) { setError(errorMessage(error)); refresh(); } finally { setBusy(false); }
  }
  return <PreviewDialog title={title} onClose={() => { if (!busy) close(); }}>
    <div className="space-y-3 p-4 text-sm">
      <p>确认后，当前截图将用于此节点后续运行的视觉对比。</p>
      {record?.status === 'APPROVED' && <p role="status" className="text-[#007A53]">当前截图已设为基线</p>}
      {record && ['REJECTED', 'SUPERSEDED'].includes(record.status) && <p>此截图的候选已{record.status === 'REJECTED' ? '拒绝' : '替换'}。</p>}
      {canDecide && <>
        <label className="block text-xs">审批说明<input className={field} value={reason} maxLength={500} disabled={busy}
          onChange={(event) => setReason(event.target.value)} /></label>
        <div className="flex flex-wrap justify-end gap-2">
          {record?.status === 'CANDIDATE' && <button type="button" className={secondary} disabled={busy || !reason.trim()}
            onClick={() => void decide('reject')}>拒绝候选</button>}
          <button type="button" className={primary} disabled={busy || !reason.trim()} onClick={() => void decide('approve')}>
            {busy ? '正在保存…' : '确认设为基线'}
          </button>
        </div>
      </>}
      {error && <p role="alert" className="text-[#B42335]">{error}</p>}
      {!!history.length && <details className="border-t border-[#E7E7E7] pt-3">
        <summary className="cursor-pointer font-medium">基线历史</summary>
        <ul className="mt-2 max-h-40 space-y-1 overflow-auto text-xs">{history.map((item) => <li key={item.id}>{formatTime(item.createdAt)} · {baselineLabels[item.status]}
          {item.reason && ' · ' + item.reason}</li>)}</ul>
      </details>}
    </div>
  </PreviewDialog>;
}

function ResultBadge({ tone, children }: { tone: 'pass' | 'warn' | 'fail' | 'neutral'; children: ReactNode }) {
  const colors = { pass: 'bg-[#E3F9E9] text-[#007A53]', warn: 'bg-[#FFF3E5] text-[#9B4C08]',
    fail: 'bg-[#FFF0ED] text-[#B42335]', neutral: 'bg-[#EBEEF2] text-[#5E6D82]' };
  return <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-sm px-2 py-1 text-xs ${colors[tone]}`}>
    <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{children}
  </span>;
}

function RulesEvidence({ evidence, action }: { evidence: AttemptEvidence; action: StepResult['step']['action'] }) {
  const [open, setOpen] = useState<Artifact>();
  const passSummary = {
    LINK: '已探测的链接均未发现异常。',
    DOM: action.startsWith('assert') ? '当前步骤的断言通过。' : '页面包含标题与主内容区域。',
    A11Y: '当前巡检策略无告警。',
  };
  const tones = { PASS: 'pass', WARN: 'warn', FAIL: 'fail', NOT_CAPTURED: 'neutral' } as const;
  return <div className="space-y-3">
    {(Object.keys(ruleNames) as RuleResult['rule'][]).map((name) => {
      const rule = evidence.rules.find((rule) => rule.rule === name);
      const status = rule?.status ?? 'NOT_CAPTURED';
      const findings = rule?.findings.filter(({ code }) => code !== 'LINKS_SKIPPED') ?? [];
      const skipped = rule?.findings.find(({ code }) => code === 'LINKS_SKIPPED');
      const advisory = name === 'A11Y' && status === 'PASS' && findings.length > 0;
      const warningCount = name === 'A11Y' ? findings.filter(isReadabilityWarning).length : 0;
      const badge = status === 'PASS' && name === 'A11Y' ? (advisory ? `${findings.length} 项建议` : '通过')
        : name === 'A11Y' && status === 'WARN' && warningCount ? `${warningCount} 项告警 · ${findings.length - warningCount} 项建议`
        : name === 'LINK' && findings.length && rule && ruleIsAbnormal(rule) ? `发现 ${findings.length} 处链接异常` : ruleStates[status];
      return <section key={name} className={panel + ' overflow-hidden'}>
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E7E7] bg-[#F7F8FA] px-3 py-2 text-sm">
          <h3 className="font-medium">{ruleNames[name]}</h3>
          <ResultBadge tone={tones[status]}>{badge}</ResultBadge>
        </header>
        <div className="space-y-2 p-3 text-xs">
          {status === 'PASS' && <p className="flex items-center gap-1.5 text-[#007A53]"><CheckCircle2 aria-hidden="true" className="size-3.5" />{passSummary[name]}</p>}
          {status === 'NOT_CAPTURED' && <p className="text-[#5E6D82]">此次尝试未获得可用的检测结果。</p>}
          {name === 'A11Y' && status === 'WARN' && <p className="text-[#9B4C08]">存在未命名的关键控件，影响读屏操作；需目标站点修复。</p>}
          {!!findings.length && <details open={!advisory}><summary className="cursor-pointer text-[#0052D9]">{advisory ? '查看建议' : '查看问题'}（{findings.length}）</summary>
          {findings.map((finding, index) => { const suggestion = advisory || name === 'A11Y' && !isReadabilityWarning(finding);
            return <div key={index} className={'mt-2 space-y-1 rounded-sm border p-2.5 ' + (suggestion ? 'border-[#E7E7E7] bg-[#F7F8FA]' : 'border-[#F4D5D8] bg-[#FFF4F3]')}>
            <div className="flex flex-wrap justify-between gap-1.5">
              <code className={'font-semibold ' + (suggestion ? 'text-[#4E5969]' : 'text-[#B42335]')}>{finding.code.replace(/^HTTP_(\d+)$/, 'HTTP $1')}</code>
              {finding.anchorText && <span className="break-words text-[#5E6D82]">锚文本 · {finding.anchorText}</span>}
              {finding.level && <span className="text-[#5E6D82]">{name === 'A11Y' ? (suggestion ? '建议 · ' : '触发告警 · ') : ''}{finding.level}</span>}
            </div>
            {finding.target && <p className="break-all font-mono">{finding.target}</p>}
            <p className="break-words text-[#5E6D82]">{finding.message}</p>
            {finding.iconReview ? <p>已核验 {finding.iconReview.label} 图标，按可视巡检策略仅作建议；建议补充读屏名称。</p>
              : finding.controlReview ? <p>已核验{finding.controlReview.label}的可见提示，按可视巡检策略仅作建议；建议关联读屏标签。</p>
              : findingHelp[finding.code] && <p>{findingHelp[finding.code]}</p>}
          </div>; })}</details>}
          {skipped && <p className="text-[#5E6D82]">{skipped.message}</p>}
        </div>
      </section>;
    })}
    <details className={panel + ' overflow-hidden'}>
      <summary className="cursor-pointer bg-[#F7F8FA] px-3 py-2.5 text-sm font-medium">DOM 快照</summary>
      <div className="flex flex-wrap gap-2 border-t border-[#E7E7E7] p-3">
          {(['DOM', 'DOM_DIFF'] as const).map((kind) => {
            const artifact = evidence.artifacts.find((item) => item.kind === kind);
            const title = kind === 'DOM' ? '查看 DOM 原文' : '查看 DOM 差异';
            return artifact?.availability === 'AVAILABLE' ? <button key={kind} type="button" className={secondary} onClick={() => setOpen(artifact)}>
              <FileCode aria-hidden className="size-3.5" />{title}</button> : <span key={kind} className="text-[#5E6D82]">{title} · {artifact ? availability[artifact.availability] : '未采集'}</span>;
          })}
      </div>
    </details>
    {open && <TextEvidence artifact={open} close={() => setOpen(undefined)} />}
  </div>;
}

async function readText(path: string, signal: AbortSignal) {
  const response = await fetch(path, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error(String(response.status));
  return response.text();
}

function TextEvidence({ artifact, close }: { artifact: Artifact; close: () => void }) {
  const text = useEvidenceData<string>(contentUrl(artifact), readText);
  return <PreviewDialog title={artifact.kind === 'DOM' ? 'DOM 快照原文' : 'DOM 快照差异'} onClose={close} wide>
    <div className="space-y-3 p-4">
      {!text?.error && text?.value === undefined && <p role="status">正在读取证据…</p>}
      {text?.error && <p role="alert" className="text-sm text-[#B42335]">证据无法读取，文件可能已过期、缺失或暂不可用。</p>}
      {text?.value !== undefined && <pre className="max-h-[65dvh] overflow-auto rounded bg-[#1D2129] p-3 text-xs leading-relaxed text-white">{text.value}</pre>}
      <ArtifactLink artifact={artifact} label="下载文本" />
    </div>
  </PreviewDialog>;
}

function LogsEvidence({ path, evidence }: { path: string; evidence: AttemptEvidence }) {
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [showPolicy, setShowPolicy] = useState(false);
  const network = useEvidenceData<NetworkEntry[]>(path + '/network?attempt=' + evidence.attemptNo + (errorsOnly ? '&statusGroup=errors' : ''), getResource);
  const console = useEvidenceData<ConsoleEntry[]>(path + '/console?attempt=' + evidence.attemptNo, getResource);
  const total = Math.max(1, ...(network?.value ?? []).map((item) => item.offsetMs + item.durationMs));
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Console 浏览器控制台日志</h3>
      <label className="flex items-center gap-2 text-xs text-[#5E6D82]"><input type="checkbox" checked={showPolicy} onChange={e => setShowPolicy(e.target.checked)} />
        显示采集策略诊断（{console?.value?.filter(item => item.category === 'policy').length ?? 0}）</label></div>
    {console?.error && <p role="alert" className="text-xs text-[#B42335]">{console.error}</p>}
    {console?.value && <ul className="max-h-80 space-y-2 overflow-auto rounded bg-[#1D2129] p-3 font-mono text-xs text-white">
      {console.value.filter(item => showPolicy || item.category !== 'policy').length ? console.value.filter(item => showPolicy || item.category !== 'policy').map((item, index) => <li key={index} className="break-words whitespace-pre-wrap"><span className="text-[#AAB8CF]">{item.offsetMs} ms</span>
        {' · '}<span className={item.level === 'error' ? 'text-[#FF97A0]' : item.level === 'warning' ? 'text-[#FFD18A]' : 'text-[#B5D0FF]'}>{item.level.toUpperCase()}</span>
        {item.source && <span className="ml-2 text-[#AAB8CF]">{item.source === 'runner' ? '执行器' : item.category === 'policy' ? '采集策略' : item.category === 'browser' ? '浏览器提示' : item.source === 'pageerror' ? '页面异常' : '网站输出'}</span>}
        {' · ' + item.message}{item.url && <div className="mt-1 text-[#AAB8CF]">{item.url}:{item.line}:{item.column}</div>}</li>) : <li className="text-[#AAB8CF]">没有网站控制台输出。</li>}
    </ul>}
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-sm font-semibold">Network 请求瀑布流</h3>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={errorsOnly} onChange={(event) => setErrorsOnly(event.target.checked)} />
        仅异常 ({evidence.networkErrorCount})</label></div>
    {network?.error && <p role="alert" className="text-xs text-[#B42335]">{network.error}</p>}
    {network?.value && (network.value.length ? <div className="overflow-x-auto"><table className="w-full min-w-[430px] text-left text-xs">
      <thead className="bg-[#F7F8FA]"><tr>{['方法', '地址', '状态', '耗时 / 瀑布'].map((label) => <th scope="col" key={label} className="px-2 py-2">{label}</th>)}</tr></thead>
      <tbody>{network.value.map((item, index) => <tr key={index} className="border-t border-[#E7E7E7]">
        <td className="px-2 py-2">{item.method}</td><td className="break-all px-2 py-2 font-mono">{item.url}</td>
        <td className={'px-2 py-2 font-mono ' + (item.error || (item.status ?? 0) >= 400 ? 'text-[#B42335]' : 'text-[#007A53]')}>{item.status ?? item.error ?? '—'}</td>
        <td className="min-w-28 px-2 py-2">{item.durationMs} ms<span className="relative mt-1 block h-1 bg-[#E7E7E7]">
          <span className="absolute h-full bg-[#0052D9]" style={{ left: 100 * item.offsetMs / total + '%', width: Math.max(1, 100 * item.durationMs / total) + '%' }} /></span></td>
      </tr>)}</tbody>
    </table></div> : <p className="text-xs text-[#5E6D82]">当前尝试没有符合条件的网络请求。</p>)}
  </div>;
}

