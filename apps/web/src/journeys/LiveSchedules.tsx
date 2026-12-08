import { useEffect, useRef, useState } from 'react';
import { Play, Plus } from 'lucide-react';
import type { Batch, Environment, Journey, JourneyVersion, Me, Schedule, ScheduleInput } from '@openkylin/contracts';
import { errorMessage, getAll, getResource, saveResource, writeResource } from '../catalog/client';
import { field, primary, secondary } from '../catalog/Editors';
import { InspectionSwitch, inspectionAction } from './InspectionUI';
import { PreviewDialog } from '../preview/PreviewAdministration';
import { defaultMatrix, RunMatrixFields } from './RunMatrixFields';

const outcomes = { ENQUEUED: '已触发', SKIPPED_OVERLAP: '已有运行，跳过', SKIPPED_MISSED: '错过计划时刻，跳过', FAILED: '触发失败' };
const formatTime = (value: string | null, timeZone: string) => value
  ? new Date(value).toLocaleString('zh-CN', { hour12: false, timeZone }) : '—';

export default function LiveSchedules({ identity, onRun }: { identity: Me; onRun: (id: string) => void }) {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [edit, setEdit] = useState<Schedule | 'new'>();
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const triggerKey = useRef<{ id: string; key: string } | null>(null);
  const switching = useRef(false);
  const mayWrite = identity.permissions.includes('schedule:write') && identity.permissions.includes('run:trigger');
  useEffect(() => {
    const controller = new AbortController();
    getResource<Schedule[]>('/schedules', controller.signal).then((data) => {
      if (!controller.signal.aborted) setSchedules(data);
    })
      .catch((error) => { if (!controller.signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, [reload]);
  return <section className="rounded-[4px] border border-[#E7E7E7] bg-white">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E7E7] px-4 py-3">
      <div><h2 className="text-sm font-semibold">定时任务 Cron</h2><p className="mt-1 text-xs text-[#5E6D82]">按指定时间执行旅程；连续故障确认与恢复跟踪请使用持续巡检。</p></div>
      <div className="flex gap-2">
        <button type="button" className={secondary} onClick={() => { setError(''); setReload((value) => value + 1); }}>刷新策略</button>
        {mayWrite && <button type="button" className={primary} onClick={() => setEdit('new')}><Plus className="size-3.5" />新建定时策略</button>}
      </div>
    </div>
    {error && <p role="alert" className="p-4 text-sm text-[#B42335]">{error}</p>}
    {schedules.length ? <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-xs">
      <thead className="bg-[#FAFAFA] text-[#5E6D82]"><tr>
        {['策略名称', 'Cron / 时区', '下次运行', '最近计划结果', '状态', '操作'].map((title) => <th key={title} scope="col" className="px-3 py-2.5">{title}</th>)}
      </tr></thead>
      <tbody className="divide-y divide-[#F0F0F0]">
        {schedules.map((schedule) => <tr key={schedule.id}>
          <td className="px-3 py-3 font-medium">{schedule.name}</td>
          <td className="px-3 py-3"><code>{schedule.cron}</code><p className="mt-1 text-[#5E6D82]">{schedule.timeZone}</p></td>
          <td className="px-3 py-3">{formatTime(schedule.nextRunAt, schedule.timeZone)}</td>
          <td className="px-3 py-3">{schedule.lastOutcome ? outcomes[schedule.lastOutcome] : '—'}
            {schedule.lastError && <code className="block text-[#B42335]">{schedule.lastError}</code>}
            {schedule.lastPlannedAt && <small className="block text-[#5E6D82]">{formatTime(schedule.lastPlannedAt, schedule.timeZone)}</small>}</td>
          <td className="px-3 py-3"><div className="flex items-center gap-2"><InspectionSwitch checked={schedule.enabled}
            label={(schedule.enabled ? '停用' : '启用') + '定时策略 ' + schedule.name} disabled={!mayWrite || Boolean(pending)} onChange={() => {
              if (switching.current) return;
              switching.current = true; setPending(schedule.id); setError('');
              void saveResource<Schedule>('/schedules/' + schedule.id, identity.csrfToken, { enabled: !schedule.enabled }, schedule.revision)
                .then(saved => setSchedules(items => items.map(item => item.id === saved.id ? saved : item)))
                .catch(error => { setError(errorMessage(error)); setReload(value => value + 1); })
                .finally(() => { switching.current = false; setPending(''); });
            }} /><span className="whitespace-nowrap text-[#5E6D82]">{schedule.enabled ? '已启用' : '已停用'}</span></div></td>
          <td className="px-3 py-3"><div className="flex flex-wrap items-center gap-3">
            {mayWrite && <><button type="button" className={inspectionAction} disabled={Boolean(pending)} onClick={() => setEdit(schedule)}>编辑</button>
              <button type="button" className={secondary} disabled={!schedule.enabled || Boolean(pending)} onClick={async () => {
                setPending(schedule.id);
                setError('');
                if (triggerKey.current?.id !== schedule.id) triggerKey.current = { id: schedule.id, key: crypto.randomUUID() };
                try {
                  const batch = await writeResource<Batch>('/schedules/' + schedule.id + '/trigger', {
                    method: 'POST', body: {}, csrf: identity.csrfToken, idempotencyKey: triggerKey.current.key,
                  });
                  triggerKey.current = null;
                  onRun(batch.runIds[0]);
                } catch (error) { setError(errorMessage(error)); } finally { setPending(''); }
              }}><Play className="size-3" />立即执行</button></>}
            {schedule.lastBatchId && <button type="button" className={inspectionAction} disabled={Boolean(pending)} onClick={async () => {
              try {
                const batch = await getResource<Batch>('/run-batches/' + schedule.lastBatchId);
                if (batch.runIds[0]) onRun(batch.runIds[0]);
              } catch (error) { setError(errorMessage(error)); }
            }}>查看最近运行</button>}
          </div></td>
        </tr>)}
      </tbody>
    </table></div> : <p className="p-4 text-sm text-[#5E6D82]">暂无定时策略。</p>}
    {edit && <RunConfigDialog schedule={edit === 'new' ? undefined : edit} csrf={identity.csrfToken} close={() => setEdit(undefined)}
      onSave={() => { setEdit(undefined); setReload((value) => value + 1); }} />}
  </section>;
}

export function RunConfigDialog({ schedule, csrf, close, onSave, onRun }: {
  schedule?: Schedule; csrf: string; close: () => void; onSave?: () => void; onRun?: (id: string) => void;
}) {
  const [input, setInput] = useState<ScheduleInput>(() => schedule ?? ({
    name: '', enabled: true, cron: '0 * * * *', timeZone: 'Asia/Shanghai', template: { environmentId: '', journeys: [] },
  }));
  const [envs, setEnvs] = useState<Environment[]>([]);
  const [versions, setVersions] = useState<{ id: string; label: string }[]>([]);
  const [next, setNext] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const runKey = useRef<{ body: string; key: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function getVersions() {
      const journeys = await getAll<Journey>('/journeys', signal);
      return Promise.all(journeys.filter((journey) => journey.enabled).map(async (journey) => {
        const versions = await getAll<JourneyVersion>('/journeys/' + journey.id + '/versions', signal);
        return versions.map((version) => ({ id: version.id, label: journey.name + ' · ' + version.version }));
      }));
    }
    Promise.all([getAll<Environment>('/environments', signal), getVersions()])
      .then(([envs, versionLists]) => {
        if (signal.aborted) return;
        setEnvs(envs.filter((env) => env.enabled && env.kind !== 'PRODUCTION'));
        setVersions(versionLists.flat());
      }).catch((error) => { if (!signal.aborted) setError(errorMessage(error)); })
      .finally(() => { if (!signal.aborted) setLoadingOptions(false); });
    return () => controller.abort();
  }, []);

  const set = (updates: Partial<ScheduleInput>) => setInput((value) => ({ ...value, ...updates }));
  const template = (updates: Partial<ScheduleInput['template']>) => setInput((value) => ({ ...value, template: { ...value.template, ...updates } }));
  const matrix = input.template.matrix;
  const savedEnvironment = schedule?.template.environmentId;
  const savedVersions = schedule?.template.journeys.filter(({ journeyVersionId }) => !versions.some(({ id }) => id === journeyVersionId)) ?? [];
  async function action(callback: () => Promise<unknown>) {
    setBusy(true); setError('');
    try { await callback(); } catch (error) { setError(errorMessage(error)); } finally { setBusy(false); }
  }
  return <PreviewDialog title={onRun ? '新建测试任务' : schedule ? '编辑定时策略' : '新建定时策略'} onClose={close} wide>
    <form className="space-y-4 px-4 py-4" onSubmit={(event) => {
      event.preventDefault();
      const { name, enabled, cron, timeZone, template } = input;
      void action(async () => {
        if (onRun) {
          const body = { ...template, trigger: 'MANUAL', mode: 'STANDARD' };
          const fingerprint = JSON.stringify(body);
          if (runKey.current?.body !== fingerprint) runKey.current = { body: fingerprint, key: crypto.randomUUID() };
          const batch = await writeResource<Batch>('/run-batches', { method: 'POST', csrf, body, idempotencyKey: runKey.current.key });
          onRun(batch.runIds[0]);
          return;
        }
        await saveResource<Schedule>(schedule ? '/schedules/' + schedule.id : '/schedules', csrf,
          { name, enabled, cron, timeZone, template }, schedule?.revision);
        onSave?.();
      });
    }}>
      <div className="grid gap-3 sm:grid-cols-2">
        {!onRun && <label className="text-xs font-medium">策略名称<input className={field} required maxLength={100} value={input.name} onChange={(event) => set({ name: event.target.value })} /></label>}
        <label className="text-xs font-medium">执行环境<select className={field} required disabled={loadingOptions} value={input.template.environmentId}
          onChange={(event) => template({ environmentId: event.target.value })}>
          <option value="">请选择</option>
          {savedEnvironment && !envs.some(({ id }) => id === savedEnvironment) &&
            <option value={savedEnvironment}>{loadingOptions ? '正在读取已选环境…' : '原已选环境（当前不可选）'}</option>}
          {envs.map((env) => <option key={env.id} value={env.id}>{env.name}</option>)}
        </select></label>
        {!onRun && <><label className="text-xs font-medium">Cron 表达式<input className={field + ' font-mono'} required maxLength={120} value={input.cron}
          onChange={(event) => { set({ cron: event.target.value }); setNext([]); }} /></label>
        <label className="text-xs font-medium">时区<input className={field} required maxLength={64} value={input.timeZone}
          onChange={(event) => { set({ timeZone: event.target.value }); setNext([]); }} /></label></>}
      </div>
      <label className="block text-xs font-medium">已发布旅程版本<select className={field} size={Math.max(2, Math.min(5, versions.length))} multiple required disabled={loadingOptions}
        value={input.template.journeys.map(({ journeyVersionId }) => journeyVersionId)}
        onChange={(event) => template({ journeys: [...event.target.selectedOptions].map(({ value }) => ({ journeyVersionId: value })) })}>
        {savedVersions.map(({ journeyVersionId }) => <option key={journeyVersionId} value={journeyVersionId}>
          {loadingOptions ? '正在读取已选版本…' : '原已选版本 · ' + journeyVersionId.slice(0, 8)}
        </option>)}
        {versions.map((version) => <option key={version.id} value={version.id}>{version.label}</option>)}
      </select></label>
      {!onRun && <div className="flex items-center gap-2 text-xs"><InspectionSwitch label="启用定时策略" checked={input.enabled} disabled={busy} onChange={() => set({ enabled: !input.enabled })} />启用定时策略</div>}
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={Boolean(matrix)}
        onChange={(event) => template({ matrix: event.target.checked ? defaultMatrix : undefined })} />自定义浏览器与视口</label>
      {matrix && <RunMatrixFields value={matrix} onChange={(matrix) => template({ matrix })} disabled={busy} />}
      {!onRun && <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={secondary} disabled={busy || !input.cron || !input.timeZone} onClick={() => void action(async () => {
          const { nextRuns } = await writeResource<{ nextRuns: string[] }>('/schedules/preview', {
            method: 'POST', csrf, body: { cron: input.cron, timeZone: input.timeZone },
          });
          setNext(nextRuns);
        })}>预览下次运行</button>
        {!!next.length && <ol aria-label="接下来三次运行" className="flex flex-wrap gap-3 text-xs text-[#5E6D82]">
          {next.map((value) => <li key={value}>{formatTime(value, input.timeZone)}</li>)}
        </ol>}
      </div>}
      {loadingOptions && <p role="status" className="text-xs text-[#5E6D82]">正在读取执行环境和旅程版本…</p>}
      {error && <p role="alert" className="text-xs text-[#B42335]">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-[#E7E7E7] pt-3">
        <button type="button" className={secondary} onClick={close}>取消</button>
        <button type="submit" className={primary} disabled={busy || loadingOptions || input.template.journeys.length > 5
          || Boolean(matrix && (!matrix.browsers.length || !matrix.viewports.length))}>{onRun ? '触发任务' : '保存策略'}</button>
      </div>
    </form>
  </PreviewDialog>;
}
