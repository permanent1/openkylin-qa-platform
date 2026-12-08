import { useEffect, useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import type { Batch, Environment, Journey, Me, MonitorIncident, MonitorInput, MonitorObservation, MonitorPolicy } from '@openkylin/contracts';
import { errorMessage, getAll, getResource, saveResource, writeResource } from '../catalog/client';
import { field, primary, secondary } from '../catalog/Editors';
import { PreviewDialog } from '../preview/PreviewAdministration';

import { PageControls } from './JourneyPagination';
import { useTaskPagination } from './TaskPagination';
import { InspectionEmpty, InspectionFilters, InspectionStatus, InspectionSwitch, inspectionAction, inspectionDanger, inspectionHead, inspectionPanel, inspectionRow, inspectionSelect, inspectionTable } from './InspectionUI';
const states: Record<string, string> = { UNKNOWN: '未观测', HEALTHY: '可用', SUSPECT: '待确认', DOWN: '故障已确认', RECOVERING: '恢复中', RESOLVED: '已恢复', CONFIRMED: '故障已确认' };
const attributions: Record<string, string> = { RUNNER: '执行器异常', NETWORK_UNCONFIRMED: '网络／渲染异常，来源待确认', TARGET_HTTP: '目标 HTTP 异常', ASSERTION_OR_CONFIGURATION: '断言或配置需核查', NONE: '执行成功' };
const time = (value: string | null) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
let recent: { key: string; at: number; policies?: MonitorPolicy[]; incidents?: MonitorIncident[] } | undefined;
export default function LiveMonitors({ identity, onRun }: { identity: Me; onRun: (id: string) => void }) {
  const cacheKey = identity.id + ':' + identity.csrfToken;
  const cached = recent?.key === cacheKey && Date.now() - recent.at < 60000 ? recent : undefined;
  const [policies, setPolicies] = useState<MonitorPolicy[]>(cached?.policies ?? []);
  const [incidents, setIncidents] = useState<MonitorIncident[]>(cached?.incidents ?? []);
  const [observations, setObservations] = useState<MonitorObservation[]>();
  const [detailTitle, setDetailTitle] = useState('');
  const [edit, setEdit] = useState<MonitorPolicy | 'new'>();
  const [removing, setRemoving] = useState<MonitorPolicy>();
  const [removingIncident, setRemovingIncident] = useState<MonitorIncident>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [filter, setFilter] = useState('');
  const [enabled, setEnabled] = useState('');
  const [query, setQuery] = useState('');
  const [incidentFilter, setIncidentFilter] = useState('');
  const [loadingPolicies, setLoadingPolicies] = useState(!cached?.policies);
  const [loadingIncidents, setLoadingIncidents] = useState(!cached?.incidents);
  const visible = policies.filter(p => (!filter || p.state === filter) && (!enabled || String(p.enabled) === enabled) && p.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const visibleIncidents = incidents.filter(i => !incidentFilter || i.status === incidentFilter);
  const pagination = useTaskPagination(visible.length, -1, () => {});
  const incidentPagination = useTaskPagination(visibleIncidents.length, -1, () => {});
  const writable = identity.permissions.includes('schedule:write') && identity.permissions.includes('run:trigger');
  const deletable = identity.permissions.includes('rbac:write') && identity.permissions.includes('schedule:write') && identity.permissions.includes('run:read');
  useEffect(() => {
    const controller = new AbortController(); const timers: ReturnType<typeof setTimeout>[] = [];
    // Policies render as soon as available; incident history never blocks the primary table.
    const load = async (kind: 'policies' | 'incidents') => {
      if (document.hidden) { timers.push(setTimeout(() => void load(kind), 15000)); return; }
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
      try {
        if (kind === 'policies') {
          const p = await getResource<MonitorPolicy[]>('/monitor-policies', signal);
          if (!controller.signal.aborted) { setPolicies(p); recent = { ...(recent?.key === cacheKey ? recent : {}), key: cacheKey, at: Date.now(), policies: p }; }
        } else {
          const i = await getResource<MonitorIncident[]>('/monitor-incidents', signal);
          if (!controller.signal.aborted) { setIncidents(i); recent = { ...(recent?.key === cacheKey ? recent : {}), key: cacheKey, at: Date.now(), incidents: i }; }
        }
      } catch (e) { if (!controller.signal.aborted) setError(errorMessage(e)); }
      finally { if (!controller.signal.aborted) (kind === 'policies' ? setLoadingPolicies : setLoadingIncidents)(false); }
      if (!controller.signal.aborted) timers.push(setTimeout(() => void load(kind), kind === 'policies' ? 10000 : 30000));
    }; void load('policies'); void load('incidents');
    return () => { controller.abort(); timers.forEach(clearTimeout); };
  }, [refresh, cacheKey]);
  async function action(work: () => Promise<void>) {
    setBusy(true); setError(''); try { await work(); setRefresh(n => n + 1); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }
  return <div className="space-y-4">
    <section className={inspectionPanel} aria-label="持续巡检策略">
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
        <div><h2 className="text-sm font-semibold">持续巡检与故障恢复</h2><p className="mt-1 text-xs text-[#5E6D82]">按周期跟踪旅程可用性，连续观测确认故障与恢复。</p></div>
        <div className="flex flex-wrap gap-2"><button className={secondary} disabled={busy} onClick={() => setRefresh(n => n + 1)}><RefreshCw aria-hidden="true" className="size-3.5" />刷新</button>
          <button className={primary} disabled={!writable || busy} title={!writable ? '需要定时调度和任务触发权限' : undefined} onClick={() => setEdit('new')}><Plus aria-hidden="true" className="size-3.5" />新增巡检策略</button></div>
      </header>
      <InspectionFilters>
        <select aria-label="巡检状态筛选" className={inspectionSelect} value={filter} onChange={e => { setFilter(e.target.value); pagination.reset(); }}><option value="">全部巡检状态</option>{['UNKNOWN', 'HEALTHY', 'SUSPECT', 'DOWN', 'RECOVERING'].map(s => <option value={s} key={s}>{states[s]}（{policies.filter(p => p.state === s).length}）</option>)}</select>
        <select aria-label="策略启用筛选" className={inspectionSelect} value={enabled} onChange={e => { setEnabled(e.target.value); pagination.reset(); }}><option value="">全部启用状态</option><option value="true">已启用</option><option value="false">已暂停</option></select>
        <input aria-label="搜索巡检策略" placeholder="搜索策略名称" className={inspectionSelect + ' !w-48'} value={query} onChange={e => { setQuery(e.target.value); pagination.reset(); }} />
        <span className="ml-auto text-[#5E6D82]">共 {policies.length} 条策略</span>
      </InspectionFilters>
      {error && <p role="alert" className="px-4 py-3 text-sm text-[#B42335]">{error}</p>}
      <div role="region" aria-label="持续巡检策略列表，可横向滚动" tabIndex={0} className="overflow-x-auto"><table className={inspectionTable + ' min-w-[70rem]'} aria-label="持续巡检策略列表">
        <colgroup><col className="w-[19%]" /><col className="w-[13%]" /><col className="w-[18%]" /><col className="w-[19%]" /><col className="w-[13%]" /><col className="w-[18%]" /></colgroup>
        <thead className={inspectionHead}><tr>{['策略／状态', '周期与重试', '故障／恢复阈值', '最近观测／下次执行', '启用状态', '操作'].map(t => <th scope="col" key={t} className={t === '操作' ? 'text-right' : ''}>{t}</th>)}</tr></thead>
        <tbody className="divide-y divide-[#EDEEF0]">{visible.slice(pagination.start, pagination.end).map(p => <tr key={p.id} className={inspectionRow}>
          <td className="break-words"><div className="flex items-start gap-2"><InspectionStatus label={states[p.state]} value={p.state} /><span className="text-sm font-medium">{p.name}</span></div></td>
          <td>每 {p.intervalMinutes} 分钟<p className="mt-1 text-[#5E6D82]">最多重试 {p.maxRetries} 次</p></td>
          <td>失败 {p.failureThreshold} 轮确认 · 成功 {p.recoveryThreshold} 轮恢复<p className="mt-1 text-[#5E6D82]">当前失败 {p.failureStreak}／成功 {p.recoveryStreak}</p></td>
          <td className="font-mono text-[11px] text-[#4E5969]"><p>{time(p.lastObservedAt)}</p><p className="mt-1 text-[#5E6D82]">下次 {time(p.nextRunAt)}</p></td>
          <td><div className="flex items-center gap-2"><InspectionSwitch checked={p.enabled} disabled={!writable || busy} label={(p.enabled ? '暂停' : '启用') + '巡检策略 ' + p.name} onChange={() => void action(async () => {
            const updated = await saveResource<MonitorPolicy>('/monitor-policies/' + p.id, identity.csrfToken, { enabled: !p.enabled }, p.revision);
            setPolicies(items => items.map(item => item.id === p.id ? updated : item));
          })} /><span className={p.enabled ? 'text-[#007A53]' : 'text-[#5E6D82]'}>{p.enabled ? '已启用' : '已暂停'}</span></div>{p.lastError && <p className="mt-1 break-words text-[#A55012]">{p.lastError}</p>}</td>
          <td><div className="flex flex-wrap justify-end gap-1.5">
            <button className={inspectionAction} disabled={!writable || busy} onClick={() => setEdit(p)}>编辑策略</button>
            <button className={inspectionAction} disabled={!writable || busy || !p.enabled} onClick={() => void action(async () => {
              const batch = await writeResource<Batch>('/monitor-policies/' + p.id + '/run', { method: 'POST', body: {}, csrf: identity.csrfToken, idempotencyKey: crypto.randomUUID() }); onRun(batch.runIds[0]);
            })}>立即巡检</button>
            <button className={inspectionAction} disabled={busy} onClick={() => void action(async () => { setObservations(await getResource('/monitor-policies/' + p.id + '/observations')); setDetailTitle(p.name + ' · 最近观测'); })}>观测历史</button>
            {deletable && <button className={inspectionDanger} disabled={busy || p.enabled} title={p.enabled ? '请先暂停策略' : '删除策略并保留观测与事件历史'}
              onClick={() => { setError(''); setRemoving(p); }}>删除策略</button>}
          </div></td>
        </tr>)}</tbody>
      </table></div>{!visible.length && <InspectionEmpty>{loadingPolicies ? '正在加载巡检策略…' : policies.length ? '暂无符合条件的巡检策略。' : '暂无巡检策略，新增后可按周期自动执行。'}</InspectionEmpty>}
      <PageControls label="巡检策略分页" pagination={pagination} />
      <details className="border-t border-[#E7E7E7] px-4 py-2.5 text-xs text-[#5E6D82]"><summary className="w-fit cursor-pointer">巡检说明</summary><p className="mt-2 leading-6">可用性与无障碍、视觉质量分别评审。公开环境按单旅程、单组合串行执行，不补跑积压轮次。临时异常最多重试 2 次，退避 2s / 5s；取消不计入成功或失败。</p></details>
    </section>
    <section className={inspectionPanel} aria-label="巡检故障事件">
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3.5"><div><h2 className="text-sm font-semibold">故障与恢复事件</h2><p className="mt-1 text-xs text-[#5E6D82]">最近 100 条事件，网络异常来源需结合证据核查。</p></div><span className="text-xs text-[#5E6D82]">已恢复 {incidents.filter(i => i.status === 'RESOLVED').length} 条</span></header>
      <InspectionFilters><select aria-label="故障事件状态筛选" className={inspectionSelect} value={incidentFilter} onChange={e => { setIncidentFilter(e.target.value); incidentPagination.reset(); }}><option value="">全部事件状态</option>{['SUSPECT', 'CONFIRMED', 'RECOVERING', 'RESOLVED'].map(s => <option value={s} key={s}>{states[s]}</option>)}</select></InspectionFilters>
      <div role="region" aria-label="故障恢复事件列表，可横向滚动" tabIndex={0} className="overflow-x-auto"><table aria-label="故障恢复事件列表" className={inspectionTable + ' min-w-[62rem]'}>
        <colgroup><col className="w-[20%]" /><col className="w-[12%]" /><col className="w-[28%]" /><col className="w-[28%]" /><col className="w-[12%]" /></colgroup>
        <thead className={inspectionHead}><tr>{['巡检策略', '事件状态', '归因与原因', '事件时间', '操作'].map(t => <th key={t} scope="col" className={t === '操作' ? 'text-right' : ''}>{t}</th>)}</tr></thead>
        <tbody className="divide-y divide-[#EDEEF0]">{visibleIncidents.slice(incidentPagination.start, incidentPagination.end).map(i => <tr key={i.id} className={inspectionRow}>
          <td className="break-words font-medium">{i.policyName}</td><td><InspectionStatus label={states[i.status]} value={i.status} /></td>
          <td className="break-words">{attributions[i.attribution] ?? i.attribution}<p className="mt-1 text-[#5E6D82]">{i.lastReason}</p></td>
          <td className="font-mono text-[11px] text-[#5E6D82]"><p>首次 {time(i.firstSeenAt)}</p><p className="mt-1">确认 {time(i.confirmedAt)}</p><p className="mt-1">恢复 {time(i.resolvedAt)}</p></td>
          <td className="text-right"><button className={inspectionAction} disabled={busy} onClick={() => void action(async () => {
            const detail = await getResource<MonitorIncident & { observations: MonitorObservation[] }>('/monitor-incidents/' + i.id); setObservations(detail.observations); setDetailTitle(i.policyName + ' · 故障恢复时间线');
          })}>查看事件详情</button>{deletable && <button className={inspectionDanger + ' ml-1.5'} disabled={busy}
            onClick={() => { setError(''); setRemovingIncident(i); }}>删除事件</button>}</td>
        </tr>)}</tbody>
      </table></div>{!visibleIncidents.length && <InspectionEmpty>{loadingIncidents ? '正在加载故障事件…' : '暂无符合条件的故障事件。'}</InspectionEmpty>}
      <PageControls label="故障事件分页" pagination={incidentPagination} />
    </section>
    {edit && <MonitorEditor policy={edit === 'new' ? undefined : edit} identity={identity} close={() => setEdit(undefined)} saved={() => { setEdit(undefined); setRefresh(n => n + 1); }} />}
    {removingIncident && <PreviewDialog title="删除故障与恢复事件" onClose={() => { if (!busy) setRemovingIncident(undefined); }}>
      <div className="space-y-3 p-4 text-sm"><p>确认删除“{removingIncident.policyName}”的这条事件？</p>
        <p className="text-xs text-[#5E6D82]">关联观测与运行证据保留。删除不会将故障标为恢复；后续仍有故障时会产生新事件。</p>
        {error && <p role="alert" className="text-[#B42335]">{error}</p>}
        <div className="flex justify-end gap-2"><button className={secondary} disabled={busy} onClick={() => setRemovingIncident(undefined)}>取消</button>
          <button className={inspectionDanger} disabled={busy} onClick={() => void action(async () => {
            await writeResource('/monitor-incidents/' + removingIncident.id, { method: 'DELETE', csrf: identity.csrfToken });
            setIncidents(items => items.filter(item => item.id !== removingIncident.id)); recent = undefined; setRemovingIncident(undefined);
          })}>确认删除事件</button></div>
      </div>
    </PreviewDialog>}
    {removing && <PreviewDialog title="删除巡检策略" onClose={() => { if (!busy) setRemoving(undefined); }}>
      <div className="space-y-3 p-4 text-sm"><p>确认删除“{removing.name}”？</p><p className="text-xs text-[#5E6D82]">删除后停止调度并移出策略列表，已有运行、观测和事件历史保留。</p>
        {error && <p role="alert" className="text-xs text-[#B42335]">{error}</p>}
        <div className="flex justify-end gap-2"><button className={secondary} disabled={busy} onClick={() => setRemoving(undefined)}>取消</button>
          <button className={inspectionDanger} disabled={busy} onClick={() => void action(async () => {
            await writeResource('/monitor-policies/' + removing.id, { method: 'DELETE', csrf: identity.csrfToken, revision: removing.revision });
            setPolicies(items => items.filter(p => p.id !== removing.id)); recent = undefined; setRemoving(undefined);
          })}>确认删除</button></div>
      </div>
    </PreviewDialog>}
    {observations && <PreviewDialog title={detailTitle} wide onClose={() => setObservations(undefined)}><div className="max-h-[65dvh] space-y-3 overflow-auto p-4 text-sm">
      {observations.length ? observations.map(o => <div key={o.id} className="rounded border border-[#E7E7E7] p-3">
        <p>{time(o.observedAt)} · {o.outcome === 'PENDING' ? '等待本轮完成／归档' : o.outcome} · {o.reason}</p>
        <p className="text-xs text-[#5E6D82]">{o.attribution && (attributions[o.attribution] ?? o.attribution)} · 本轮配置：重试 {o.config.maxRetries}，失败阈值 {o.config.failureThreshold}，恢复阈值 {o.config.recoveryThreshold}</p>
        {o.runIds.map(id => <button key={id} className="mr-3 mt-2 text-xs text-[#0052D9]" onClick={() => onRun(id)}>查看运行与节点证据 {id.slice(0, 12)}</button>)}
      </div>) : <p>暂无观测。</p>}
    </div></PreviewDialog>}
  </div>;
}

function MonitorEditor({ policy, identity, close, saved }: { policy?: MonitorPolicy; identity: Me; close: () => void; saved: () => void }) {
  const [envs, setEnvs] = useState<Environment[]>([]); const [journeys, setJourneys] = useState<Journey[]>([]);
  const [form, setForm] = useState<MonitorInput>(policy ?? { name: '', environmentId: '', journeyVersionId: '', enabled: true,
    intervalMinutes: 30, maxRetries: 2, failureThreshold: 3, recoveryThreshold: 2 });
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { const c = new AbortController(); Promise.all([getAll<Environment>('/environments', c.signal), getAll<Journey>('/journeys', c.signal)])
    .then(([e, j]) => { if (!c.signal.aborted) { setEnvs(e.filter(v => v.enabled && v.kind !== 'PRODUCTION')); setJourneys(j.filter(v => v.enabled && v.currentVersionId)); } })
    .catch(e => { if (!c.signal.aborted) setError(errorMessage(e)); }); return () => c.abort(); }, []);
  const update = (value: Partial<MonitorInput>) => setForm(p => ({ ...p, ...value }));
  return <PreviewDialog title={policy ? '编辑持续巡检策略' : '新增持续巡检策略'} onClose={close}>
    <form className="space-y-3 p-4 text-sm" onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); try {
      const { name, enabled, intervalMinutes, maxRetries, failureThreshold, recoveryThreshold } = form;
      await saveResource('/monitor-policies' + (policy ? '/' + policy.id : ''), identity.csrfToken,
        policy ? { name, enabled, intervalMinutes, maxRetries, failureThreshold, recoveryThreshold } : form, policy?.revision); saved();
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); } }}>
      <label className="block">策略名称<input required maxLength={100} className={field} value={form.name} onChange={e => update({ name: e.target.value })} /></label>
      <label className="block">巡检环境<select required disabled={Boolean(policy)} className={field} value={form.environmentId} onChange={e => update({ environmentId: e.target.value })}>
        <option value="">请选择环境</option>{envs.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
      <label className="block">已发布旅程版本<select required disabled={Boolean(policy)} className={field} value={form.journeyVersionId} onChange={e => update({ journeyVersionId: e.target.value })}>
        <option value="">请选择已发布旅程</option>{policy && !journeys.some(j => j.currentVersionId === policy.journeyVersionId) && <option value={policy.journeyVersionId}>已锁定发布版本</option>}
        {journeys.map(j => <option key={j.id} value={j.currentVersionId!}>{j.name} · 当前发布版本</option>)}</select></label>
      <div className="grid grid-cols-2 gap-3">{([['intervalMinutes', '巡检间隔（分钟）', 30, 10080], ['maxRetries', '最大重试次数', 0, 2],
        ['failureThreshold', '连续失败确认阈值', 1, 10], ['recoveryThreshold', '连续成功恢复阈值', 1, 10]] as const).map(([key, text, min, max]) => <label key={key}>{text}
        <input required className={field} type="number" min={min} max={max} value={form[key]} onChange={e => update({ [key]: Number(e.target.value) })} /></label>)}</div>
      <label className="flex gap-2"><input type="checkbox" checked={form.enabled} onChange={e => update({ enabled: e.target.checked })} />启用策略</label>
      <p className="text-xs text-[#5E6D82]">固定 Chromium · 1440×900。仅对临时导航异常重试，404 和稳定断言失败不重试；429 按 Retry-After 延后。</p>
      {error && <p role="alert" className="text-[#B42335]">{error}</p>}
      <div className="flex justify-end gap-2"><button className={secondary} type="button" onClick={close}>取消</button><button className={primary} disabled={busy}>保存巡检策略</button></div>
    </form>
  </PreviewDialog>;
}
