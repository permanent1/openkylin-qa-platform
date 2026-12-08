import { useEffect, useState } from 'react';
import { ExternalLink, Plus, RefreshCw } from 'lucide-react';
import { qualityChecks } from '@openkylin/contracts';
import type { GateReview, GateRule, GateRuleInput, Journey, Me } from '@openkylin/contracts';
import { errorMessage, getAll, getResource, saveResource } from '../catalog/client';
import { field, primary, secondary, textAction } from '../catalog/Editors';
import { PreviewDialog } from '../preview/PreviewAdministration';

const panel = 'rounded border border-[#E7E7E7] bg-white';
const labels = { PENDING: '待评审', PASS: '通过', WARN: '告警', BLOCK: '阻断', SKIPPED: '跳过' };
const tones = { PENDING: 'bg-[#F3F4F7] text-[#5E6D82]', PASS: 'bg-[#E3F9E9] text-[#007A53]', WARN: 'bg-[#FFF3E5] text-[#9B4C08]',
  BLOCK: 'bg-[#FFF0ED] text-[#B42335]', SKIPPED: 'bg-[#F3F4F7] text-[#5E6D82]' };
const checkLabels = { LINK: '链接', DOM: 'DOM 结构', A11Y: '无障碍', VISUAL: '视觉' };
const time = (value: string | null) => value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
const badge = (status: keyof typeof labels) => <span className={'inline-flex whitespace-nowrap rounded px-2 py-0.5 text-xs ' + tones[status]}>{labels[status]}</span>;
const blank: GateRuleInput = { repository: '', name: '', enabled: true, requiredJourneyIds: [], requiredChecks: ['DOM'],
  maxWarningCount: 3, maxDurationMs: 60000, requireApprovedVisualBaseline: false };

export default function LiveGates({ identity, onRun }: { identity: Me; onRun: (id: string) => void }) {
  const [rules, setRules] = useState<GateRule[]>([]);
  const [reviews, setReviews] = useState<GateReview[]>([]);
  const [editor, setEditor] = useState<GateRule | 'new'>();
  const [details, setDetails] = useState('');
  const [filters, setFilters] = useState({ repository: '', commitSha: '', pullRequestNumber: '' });
  const [query, setQuery] = useState('');
  const [reload, setReload] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const mayWrite = identity.permissions.includes('gate:write');

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([getResource<GateRule[]>('/gate-rules', controller.signal), getResource<GateReview[]>('/gate-reviews' + query, controller.signal)])
      .then(([rules, reviews]) => {
        if (controller.signal.aborted) return;
        setRules(rules); setReviews(reviews); setError('');
      }).catch((error) => { if (!controller.signal.aborted) setError(errorMessage(error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query, reload]);
  const refresh = () => { setLoading(true); setReload((value) => value + 1); };

  return <div className="space-y-4">
    <section className={panel} aria-label="门禁规则">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E7E7] p-4">
        <h2 className="text-sm font-semibold">门禁规则</h2>
        {mayWrite && <button type="button" className={primary} onClick={() => setEditor('new')}><Plus className="size-3.5" />配置门禁规则</button>}
      </header>
      {rules.length ? <div className="divide-y divide-[#F0F0F0]">
        {rules.map((rule) => <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs" key={rule.id}>
          <div><h3 className="text-sm font-medium">{rule.name}</h3><p className="mt-1 font-mono text-[#5E6D82]">{rule.repository} · v{rule.version}</p></div>
          <p className="text-[#384559]">告警 ≤ {rule.maxWarningCount} · 耗时 ≤ {rule.maxDurationMs} ms · {rule.enabled ? '已启用' : '已停用'}</p>
          {mayWrite && <button type="button" className={textAction} onClick={() => setEditor(rule)}>编辑规则</button>}
        </div>)}
      </div> : <p className="p-4 text-sm text-[#5E6D82]">{loading ? '正在读取规则…' : '暂无仓库门禁规则。'}</p>}
    </section>
    <section className={panel} aria-label="CI 评审记录">
      <header className="border-b border-[#E7E7E7] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">CI 评审记录</h2>
          <button type="button" className={secondary} onClick={refresh}><RefreshCw className="size-3.5" />刷新评审</button>
        </div>
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          const parameters = new URLSearchParams();
          for (const [name, value] of Object.entries(filters)) if (value.trim()) parameters.set(name, value.trim());
          setQuery('?' + parameters);
          refresh();
        }}>
          <label className="text-xs">仓库<input className={field} value={filters.repository} maxLength={140} pattern="[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+"
            onChange={(event) => setFilters({ ...filters, repository: event.target.value })} placeholder="组织/仓库" /></label>
          <label className="text-xs">提交 SHA<input className={field} value={filters.commitSha} pattern="[0-9a-fA-F]{7,40}"
            onChange={(event) => setFilters({ ...filters, commitSha: event.target.value })} /></label>
          <label className="text-xs">PR 编号<input className={field + ' max-w-28'} type="number" min={1} max={2147483647} value={filters.pullRequestNumber}
            onChange={(event) => setFilters({ ...filters, pullRequestNumber: event.target.value })} /></label>
          <button type="submit" className={secondary}>筛选评审</button>
        </form>
      </header>
      {error && <p role="alert" className="p-4 text-sm text-[#B42335]">{error}</p>}
      {reviews.length ? <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-xs">
        <thead className="bg-[#F7F8FA]"><tr>{['仓库与提交', 'PR / 发布引用', '规则版本', '门禁结论', '完成时间', '操作'].map((title) =>
          <th key={title} scope="col" className="p-3">{title}</th>)}</tr></thead>
        <tbody className="divide-y divide-[#F0F0F0]">{reviews.map((review) => <tr key={review.id}>
          <td className="p-3"><strong>{review.repository}</strong><div className="mt-1 font-mono text-[#5E6D82]">{review.commitSha.slice(0, 12)}</div></td>
          <td className="p-3">{review.pullRequestNumber ? '#' + review.pullRequestNumber : review.ref}</td>
          <td className="p-3">{review.rule ? review.rule.name + ' · v' + review.ruleVersion : '未配置'}</td>
          <td className="p-3">{badge(review.status)}</td><td className="p-3">{time(review.finishedAt)}</td>
          <td className="p-3"><button type="button" className={textAction} onClick={() => setDetails(review.id)}>评审详情</button></td>
        </tr>)}</tbody>
      </table></div> : <p className="p-4 text-sm text-[#5E6D82]">{loading ? '正在读取评审…' : '暂无符合条件的评审。'}</p>}
    </section>
    {editor && <RuleEditor identity={identity} existing={editor === 'new' ? undefined : editor} close={() => setEditor(undefined)}
      saved={() => { setEditor(undefined); refresh(); }} />}
    {details && <ReviewDetails id={details} close={() => { setDetails(''); refresh(); }} onRun={onRun} />}
  </div>;
}

function RuleEditor({ identity, existing, close, saved }: { identity: Me; existing?: GateRule; close: () => void; saved: () => void }) {
  const [rule, setRule] = useState<GateRuleInput>(existing ?? blank);
  const [journeys, setJourneys] = useState<Journey[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    getAll<Journey>('/journeys', controller.signal).then(setJourneys)
      .catch((error) => { if (!controller.signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, []);
  const update = <K extends keyof GateRuleInput>(key: K, value: GateRuleInput[K]) => setRule((current) => ({ ...current, [key]: value }));
  return <PreviewDialog title={existing ? '编辑门禁规则' : '配置门禁规则'} onClose={close}>
    <form className="space-y-4 p-4 text-sm" onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true); setError('');
      try {
        const { name, repository, enabled, requiredJourneyIds, requiredChecks, maxWarningCount, maxDurationMs, requireApprovedVisualBaseline } = rule;
        const config = { name, enabled, requiredJourneyIds, requiredChecks, maxWarningCount, maxDurationMs, requireApprovedVisualBaseline };
        await saveResource(existing ? '/gate-rules/' + existing.id : '/gate-rules', identity.csrfToken,
          existing ? config : { ...config, repository }, existing?.version);
        saved();
      } catch (error) { setError(errorMessage(error)); }
      finally { setBusy(false); }
    }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs">规则名称<input className={field} required maxLength={100} value={rule.name} onChange={(event) => update('name', event.target.value)} /></label>
        <label className="text-xs">仓库<input className={field} required maxLength={140} value={rule.repository} readOnly={Boolean(existing)}
          pattern="[A-Za-z0-9_.\-]+/[A-Za-z0-9_.\-]+" onChange={(event) => update('repository', event.target.value)} placeholder="组织/仓库" /></label>
        <label className="text-xs">最大告警数<input className={field} type="number" required min={0} max={10000} value={rule.maxWarningCount}
          onChange={(event) => update('maxWarningCount', event.target.valueAsNumber)} /></label>
        <label className="text-xs">运行耗时上限（ms）<input className={field} type="number" required min={1000} max={3600000} value={rule.maxDurationMs}
          onChange={(event) => update('maxDurationMs', event.target.valueAsNumber)} /></label>
      </div>
      <label className="block text-xs">必需旅程（留空包含本批次各旅程）<select className={field} multiple size={4}
        value={rule.requiredJourneyIds} onChange={(event) => update('requiredJourneyIds', Array.from(event.target.selectedOptions, (option) => option.value))}>
        {journeys.map((journey) => <option key={journey.id} value={journey.id}>{journey.name}</option>)}
      </select></label>
      <fieldset className="flex flex-wrap gap-3 text-xs"><legend className="mb-2">必需检查</legend>
        {qualityChecks.map((check) => <label key={check} className="flex items-center gap-1.5">
          <input type="checkbox" checked={rule.requiredChecks.includes(check)} onChange={(event) => update('requiredChecks', event.target.checked
            ? [...rule.requiredChecks, check] : rule.requiredChecks.filter((item) => item !== check))} />{checkLabels[check]}</label>)}
      </fieldset>
      <div className="flex flex-wrap gap-3 text-xs">
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={rule.enabled} onChange={(event) => update('enabled', event.target.checked)} />启用规则</label>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={rule.requireApprovedVisualBaseline}
          onChange={(event) => update('requireApprovedVisualBaseline', event.target.checked)} />要求已批准视觉基线</label>
      </div>
      {error && <p role="alert" className="text-xs text-[#B42335]">{error}</p>}
      <div className="flex justify-end gap-2 border-t border-[#E7E7E7] pt-3">
        <button type="button" className={secondary} onClick={close}>取消</button>
        <button type="submit" className={primary} disabled={busy || rule.requiredJourneyIds.length > 5}>保存规则</button>
      </div>
    </form>
  </PreviewDialog>;
}

function ReviewDetails({ id, close, onRun }: { id: string; close: () => void; onRun: (id: string) => void }) {
  const [review, setReview] = useState<GateReview>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const result = await getResource<GateReview>('/gate-reviews/' + id, controller.signal);
        if (controller.signal.aborted) return;
        setReview(result);
        if (result.status === 'PENDING') timer = setTimeout(read, 2000);
      } catch (error) { if (!controller.signal.aborted) setError(errorMessage(error)); }
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id]);
  return <PreviewDialog title="评审详情" onClose={close} wide>
    <div className="space-y-4 p-4 text-sm">
      {error && <p role="alert" className="text-[#B42335]">{error}</p>}
      {!review && !error && <p role="status">正在读取评审…</p>}
      {review && <>
        <div className="flex flex-wrap items-center justify-between gap-2"><strong>{review.repository}</strong>{badge(review.status)}</div>
        <dl className="grid gap-2 text-xs sm:grid-cols-2">
          <div><dt className="text-[#5E6D82]">提交 SHA</dt><dd className="break-all font-mono">{review.commitSha}</dd></div>
          <div><dt className="text-[#5E6D82]">引用</dt><dd className="break-all">{review.ref}{review.pullRequestNumber && ' · PR #' + review.pullRequestNumber}</dd></div>
          <div><dt className="text-[#5E6D82]">规则快照</dt><dd>{review.rule ? review.rule.name + ' · v' + review.ruleVersion : '未配置'}</dd></div>
          <div><dt className="text-[#5E6D82]">批次</dt><dd className="break-all font-mono">{review.batchId}</dd></div>
        </dl>
        {review.summary && <>
          <div className="overflow-x-auto"><table className="w-full min-w-[400px] text-left text-xs">
            <thead className="bg-[#F7F8FA]"><tr>{['检查项', '观测值', '要求值', '结论'].map((text) => <th key={text} scope="col" className="p-2">{text}</th>)}</tr></thead>
            <tbody className="divide-y divide-[#F0F0F0]">{review.summary.checks.map((check) => <tr key={check.code}>
              <td className="p-2">{check.label}</td><td className="max-w-56 break-all p-2">{check.actual}</td>
              <td className="p-2">{check.expected}</td><td className="p-2">{badge(check.status)}</td>
            </tr>)}</tbody>
          </table></div>
          <div><h3 className="mb-2 text-xs font-semibold">关联运行</h3><ul className="space-y-2">
            {review.summary.runIds.map((id) => <li key={id}><button type="button" className={textAction + ' inline-flex items-center gap-1 font-mono'}
              onClick={() => { close(); onRun(id); }}><ExternalLink className="size-3" />{id}</button></li>)}
          </ul></div>
        </>}
      </>}
    </div>
  </PreviewDialog>;
}
