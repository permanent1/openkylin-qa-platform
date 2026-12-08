import { useEffect, useRef, useState } from 'react';
import { Copy, Download, Eye, EyeOff, KeyRound, Play, Plus, RefreshCw } from 'lucide-react';
import type { Batch, Environment, ExecutionToken, JourneyListEntry, Me, RunBatchInput } from '@openkylin/contracts';
import { errorMessage, getAll, getResource, writeResource } from '../catalog/client';
import { notify } from '../catalog/notifications';
import { field, primary, secondary } from '../catalog/Editors';
import { inspectionAction, inspectionDanger, inspectionPanel } from './InspectionUI';
import { PreviewDialog } from '../preview/PreviewAdministration';

const download = (name: string, body: string) => {
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json;charset=utf-8' }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export default function LiveIntegrations({ identity, onRun }: { identity: Me; onRun: (id: string) => void }) {
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [journeys, setJourneys] = useState<JourneyListEntry[]>([]);
  const [tokens, setTokens] = useState<ExecutionToken[]>([]);
  const [environmentId, setEnvironmentId] = useState('');
  const [journeyVersionId, setVersion] = useState('');
  const [kind, setKind] = useState<'API' | 'CI'>('API');
  const [repository, setRepository] = useState('');
  const [commitSha, setCommitSha] = useState('');
  const [ref, setRef] = useState('refs/heads/main');
  const [pr, setPr] = useState('');
  const [secret, setSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [createdTokenId, setCreatedTokenId] = useState('');
  const [viewing, setViewing] = useState<ExecutionToken>();
  const [deleting, setDeleting] = useState<ExecutionToken>();
  const [tokenName, setTokenName] = useState('');
  const [tokenDays, setTokenDays] = useState('30');
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ExecutionToken>();
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const requestKey = useRef<{ body: string; key: string } | undefined>(undefined);
  const [error, setError] = useState('');
  const [batch, setBatch] = useState<Batch>();
  const [reload, setReload] = useState(0);
  const mayManage = identity.permissions.includes('token:manage');
  const mayTrigger = identity.permissions.includes('run:trigger');
  const mayDelete = mayManage && identity.permissions.includes('rbac:write');
  const mayViewTokenId = mayDelete;
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([getAll<Environment>('/environments', controller.signal), getAll<JourneyListEntry>('/journeys', controller.signal),
      mayManage ? getResource<ExecutionToken[]>('/tokens', controller.signal) : []])
      .then(([envs, entries, list]) => {
        if (controller.signal.aborted) return;
        const enabled = envs.filter(e => e.enabled && e.kind !== 'PRODUCTION');
        setEnvironments(enabled); setJourneys(entries.filter(j => j.enabled && j.currentVersionId)); setTokens(list);
        setEnvironmentId(id => id || enabled.find(e => e.slug === 'community-ci')?.id || enabled[0]?.id || '');
        setVersion(id => id || entries.find(j => j.enabled && j.currentVersionId)?.currentVersionId || '');
      }).catch(e => { if (!controller.signal.aborted) setError(errorMessage(e)); });
    return () => controller.abort();
  }, [mayManage, reload]);
  useEffect(() => {
    if (!batch || !['PENDING', 'QUEUED', 'RUNNING'].includes(batch.status) && batch.gate?.status !== 'PENDING') return;
    const controller = new AbortController();
    const timer = setTimeout(() => { void getResource<Batch>('/run-batches/' + batch.batchId, controller.signal).then(value => {
      if (!controller.signal.aborted) setBatch(value);
    }).catch(e => { if (!controller.signal.aborted) setError(errorMessage(e)); }); }, 2000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [batch]);
  const body: RunBatchInput = { trigger: kind, mode: 'STANDARD', environmentId, journeys: [{ journeyVersionId }],
    matrix: { browsers: ['chromium'], viewports: [{ id: 'desktop', width: 1440, height: 900 }], runnerArch: 'x86_64' },
    ...(kind === 'CI' ? { ci: { repository, commitSha, ref, ...(pr ? { pullRequestNumber: Number(pr) } : {}) } } : {}) };
  const json = JSON.stringify(body, null, 2);
  const command = kind === 'CI' ? '# 将 OPENKYLIN_CI_TOKEN 配置为 CI 密钥\nnode scripts/ci-quality-gate.mjs openkylin-request.json'
    : ['curl "$OPENKYLIN_API_URL/api/v1/run-batches"', '  -H "Authorization: Bearer $OPENKYLIN_API_TOKEN"',
      '  -H "Content-Type: application/json"', '  -H "Idempotency-Key: $OPENKYLIN_REQUEST_KEY"',
      '  --data-binary @openkylin-request.json'].join(String.fromCharCode(32, 92, 10));
  async function action(work: () => Promise<void>) {
    if (submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    try { await work(); } catch (e) { setError(errorMessage(e)); } finally { submitting.current = false; setBusy(false); }
  }
  return <div className="space-y-4">
    <section className={inspectionPanel} aria-label="API 与 CI 任务触发">
      <header className="flex items-center justify-between gap-3 border-b border-[#E7E7E7] px-4 py-3"><div><h2 className="text-sm font-semibold">API / CI 触发集成</h2><p className="mt-1 text-xs text-[#5E6D82]">使用执行令牌提交已发布旅程，关联任务、报告与门禁结论。</p></div>
        <button className={secondary} onClick={() => setReload(r => r + 1)}><RefreshCw className="size-3.5" />刷新配置</button></header>
      <form className="space-y-4 p-4" onSubmit={event => { event.preventDefault(); void action(async () => {
        const fingerprint = JSON.stringify(body) + secret;
        if (requestKey.current?.body !== fingerprint) requestKey.current = { body: fingerprint, key: crypto.randomUUID() };
        const result = await writeResource<Batch>('/run-batches', { method: 'POST', body, executionToken: secret.trim(), csrf: identity.csrfToken, idempotencyKey: requestKey.current.key });
        setBatch(result); requestKey.current = undefined;
      }); }}>
        <div className="grid gap-3 text-xs md:grid-cols-3">
          <label>触发方式<select aria-label="触发方式" className={field} value={kind} onChange={e => { setKind(e.target.value as 'API' | 'CI'); setSecret(''); setCreatedTokenId(''); setShowSecret(false); }}><option value="API">API 触发</option><option value="CI">CI 触发</option></select></label>
          <label>执行环境<select aria-label="执行环境" className={field} required value={environmentId} onChange={e => setEnvironmentId(e.target.value)}><option value="">请选择环境</option>{environments.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
          <label>已发布旅程<select aria-label="已发布旅程" className={field} required value={journeyVersionId} onChange={e => setVersion(e.target.value)}><option value="">请选择旅程</option>{journeys.map(j => <option key={j.id} value={j.currentVersionId!}>{j.name} · v{j.currentVersion}</option>)}</select></label>
          {kind === 'CI' && <><label>仓库<input className={field} required pattern={'[A-Za-z0-9_.\\-]+/[A-Za-z0-9_.\\-]+'} placeholder="组织/仓库" value={repository} onChange={e => setRepository(e.target.value)} /></label>
            <label>提交 SHA<input className={field} required pattern="[a-fA-F0-9]{40}" maxLength={40} placeholder="40 位提交 SHA" value={commitSha} onChange={e => setCommitSha(e.target.value)} /></label>
            <label>分支 / 标签引用<input className={field} required pattern={'refs/(heads|tags|pull)/[A-Za-z0-9_.\\/\\-]+'} value={ref} onChange={e => setRef(e.target.value)} /></label>
            <label>PR 编号（可选）<input className={field} type="number" min={1} max={2147483647} value={pr} onChange={e => setPr(e.target.value)} /></label></>}
          <div className="md:col-span-2"><label>执行令牌<input className={field} type={showSecret ? 'text' : 'password'} autoComplete="off" required pattern={'okexec_[A-Za-z0-9_\\-]{43}'} value={secret} onChange={e => { setSecret(e.target.value); setCreatedTokenId(''); }} placeholder="粘贴授权此环境的执行令牌" /></label>
            {secret && <button type="button" className={inspectionAction + ' mt-2'} aria-pressed={showSecret} onClick={() => setShowSecret(value => !value)}>
              {showSecret ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}{showSecret ? '隐藏令牌密钥' : '查看令牌密钥'}</button>}
            {createdTokenId && <p role="note" className="mt-2 rounded-sm border border-[#C5D7FA] bg-[#F2F6FF] p-2 text-[#0052D9]">令牌已创建并填入。请现在查看或复制密钥；离开本页后无法再次读取。</p>}
          </div>
        </div>
        {error && <p role="alert" className="text-xs text-[#B42335]">{error}</p>}
        <div className="flex flex-wrap gap-2"><button className={primary} disabled={busy || !mayTrigger} type="submit"><Play className="size-3.5" />验证并触发{kind}任务</button>
          {mayManage && <button className={secondary} type="button" disabled={!environmentId || kind === 'CI' && !repository} onClick={() => setCreating(true)}><KeyRound className="size-3.5" />新建{kind}令牌</button>}
          <button className={secondary} type="button" disabled={!environmentId || !journeyVersionId} onClick={() => { download('openkylin-request.json', json); notify('任务请求文件已下载'); }}><Download className="size-3.5" />下载请求 JSON</button>
          {secret && <button className={secondary} type="button" onClick={() => { void navigator.clipboard.writeText(secret).then(() => notify('执行令牌已复制')).catch(() => notify('复制失败', 'error')); }}><Copy className="size-3.5" />复制执行令牌</button>}
        </div>
        {batch && <div role="status" className="rounded-sm border border-[#D8E1EF] bg-[#F2F6FF] p-3 text-xs"><p>批次 {batch.batchId} · 执行状态 {batch.status}{batch.gate ? ` · 门禁 ${batch.gate.status}` : ''}</p>
          <div className="mt-2 flex flex-wrap gap-2">{batch.runIds.map(id => <button key={id} type="button" className={inspectionAction} onClick={() => onRun(id)}>查看运行 {id.slice(0, 12)}</button>)}</div></div>}
        <details className="rounded-sm border border-[#E7E7E7] text-xs"><summary className="cursor-pointer bg-[#F7F8FA] px-3 py-2">接入命令与请求预览</summary>
          <div className="space-y-3 p-3"><p className="text-[#5E6D82]">令牌只在浏览器内存中使用；流水线通过密钥变量传入，不写入请求文件。</p>
            <button type="button" className={secondary} onClick={() => { void navigator.clipboard.writeText(command).then(() => notify('接入命令已复制')).catch(() => notify('复制失败，请手动选择命令', 'error')); }}><Copy className="size-3.5" />复制接入命令</button>
            <pre className="overflow-auto rounded bg-[#1E222D] p-3 text-[#E5EAF3]">{command}</pre><pre className="max-h-56 overflow-auto rounded bg-[#F7F8FA] p-3">{json}</pre></div></details>
      </form>
    </section>
    {mayManage && <section className={inspectionPanel} aria-label="执行令牌管理"><header className="border-b border-[#E7E7E7] px-4 py-3 text-sm font-semibold">执行令牌</header>
      <div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-xs"><thead className="bg-[#F7F8FA] text-[#5E6D82]"><tr>{['名称 / 类型', '授权环境', '仓库', '有效期', '状态', '操作'].map(h => <th key={h} className="px-3 py-3 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-[#F0F0F0]">{tokens.map(token => <tr key={token.id} className="[&>td]:px-3 [&>td]:py-3"><td>{token.name}<p className="mt-1 text-[#5E6D82]">{token.scopes.includes('ci:trigger') ? 'CI' : 'API'}</p></td>
          <td>{token.environmentIds.map(id => environments.find(e => e.id === id)?.name ?? '已停用环境').join('、')}</td><td>{token.repository ?? '—'}</td><td>{new Date(token.expiresAt).toLocaleString('zh-CN')}</td>
          <td>{token.revokedAt ? '已撤销' : Date.parse(token.expiresAt) <= Date.now() ? '已过期' : '可用'}</td><td><div className="flex flex-wrap gap-1.5">
            <button className={inspectionAction} onClick={() => void action(async () => setViewing(await getResource<ExecutionToken>('/tokens/' + token.id)))}>查看详情</button>
            <button className={inspectionDanger} disabled={Boolean(token.revokedAt) || busy} onClick={() => setRevoking(token)}>撤销令牌</button>
            {mayDelete && <button className={inspectionDanger} disabled={busy} onClick={() => setDeleting(token)}>删除令牌</button>}
          </div></td></tr>)}</tbody></table></div>
      {!tokens.length && <p className="p-4 text-xs text-[#5E6D82]">尚未创建执行令牌。</p>}</section>}
    {creating && <PreviewDialog title={`新建${kind}执行令牌`} onClose={() => { if (!busy) setCreating(false); }}><form className="space-y-4 p-4 text-xs" onSubmit={event => {
      event.preventDefault(); void action(async () => {
        const token = await writeResource<ExecutionToken & { secret: string }>('/tokens', { method: 'POST', csrf: identity.csrfToken,
          body: { name: tokenName, scopes: [kind === 'CI' ? 'ci:trigger' : 'run:trigger', 'run:read'], environmentIds: [environmentId],
            ...(kind === 'CI' ? { repository } : {}), expiresAt: new Date(Date.now() + Number(tokenDays) * 86400000).toISOString() } });
        setSecret(token.secret); setCreatedTokenId(token.id); setShowSecret(false);
        const { secret: _secret, ...metadata } = token;
        setTokens(list => [metadata, ...list]); setCreating(false); setTokenName(''); notify('令牌已创建，请查看或复制一次性密钥');
      });
    }}><label className="block">令牌名称<input className={field} required maxLength={100} value={tokenName} onChange={e => setTokenName(e.target.value)} /></label>
      <label className="block">有效期（天）<input className={field} required type="number" min={1} max={365} value={tokenDays} onChange={e => setTokenDays(e.target.value)} /></label>
      <p className="text-[#5E6D82]">授权当前环境{kind === 'CI' ? `，仅仓库 ${repository}` : ''}。令牌仅返回一次。</p>
      {error && <p role="alert" className="text-[#B42335]">{error}</p>}<div className="flex justify-end gap-2"><button type="button" className={secondary} disabled={busy} onClick={() => setCreating(false)}>取消</button><button className={primary} disabled={busy}><Plus className="size-3.5" />创建令牌</button></div>
    </form></PreviewDialog>}
    {revoking && <PreviewDialog title="撤销执行令牌" onClose={() => { if (!busy) setRevoking(undefined); }}><div className="space-y-4 p-4 text-sm"><p>确认撤销“{revoking.name}”？使用它的新请求将被拒绝。</p>
      {error && <p role="alert" className="text-[#B42335]">{error}</p>}<div className="flex justify-end gap-2"><button className={secondary} disabled={busy} onClick={() => setRevoking(undefined)}>取消</button><button className={inspectionDanger} disabled={busy} onClick={() => void action(async () => {
        await writeResource('/tokens/' + revoking.id + '/revoke', { method: 'POST', csrf: identity.csrfToken, body: {} }); setRevoking(undefined); setSecret(''); setCreatedTokenId(''); setShowSecret(false); setReload(r => r + 1);
      })}>确认撤销</button></div></div></PreviewDialog>}
    {viewing && <PreviewDialog title="执行令牌详情" wide onClose={() => setViewing(undefined)}><div className="space-y-4 p-4 text-xs">
      <dl className="grid grid-cols-2 gap-4 [&_dt]:text-[#5E6D82] [&_dd]:mt-1 [&_dd]:break-all">
        <div><dt>名称</dt><dd>{viewing.name}</dd></div><div className="col-span-2"><dt>令牌 ID</dt><dd className="flex flex-wrap items-center gap-2"><code className="max-w-full overflow-x-auto whitespace-nowrap rounded-sm bg-[#F7F8FA] px-3 py-2 font-mono" aria-label="令牌 ID">{mayViewTokenId?viewing.id:'************************************'}</code>{mayViewTokenId&&<button className={inspectionAction} onClick={()=>void navigator.clipboard.writeText(viewing.id).then(()=>notify('令牌 ID 已复制')).catch(()=>notify('复制失败，请手动选择令牌 ID','error'))}><Copy className="size-3.5"/>复制令牌 ID</button>}</dd></div>
        <div><dt>权限范围</dt><dd>{viewing.scopes.join('、')}</dd></div><div><dt>仓库</dt><dd>{viewing.repository ?? '未绑定'}</dd></div>
        <div><dt>创建时间</dt><dd>{new Date(viewing.createdAt).toLocaleString('zh-CN')}</dd></div><div><dt>有效期</dt><dd>{new Date(viewing.expiresAt).toLocaleString('zh-CN')}</dd></div>
        <div className="col-span-2"><dt>授权环境</dt><dd>{viewing.environmentIds.map(id => environments.find(e => e.id === id)?.name ?? id).join('、')}</dd></div>
        <div><dt>状态</dt><dd>{viewing.revokedAt ? '已撤销' : Date.parse(viewing.expiresAt) <= Date.now() ? '已过期' : '可用'}</dd></div>
      </dl><p className="rounded-sm bg-[#F7F8FA] p-3 text-[#5E6D82]">密钥只在创建时返回一次。服务器保存哈希，管理员也无法恢复原密钥；遗失后请撤销并新建。</p>
      <div className="flex justify-end"><button className={secondary} onClick={() => setViewing(undefined)}>关闭</button></div>
    </div></PreviewDialog>}
    {deleting && <PreviewDialog title="删除执行令牌" onClose={() => { if (!busy) setDeleting(undefined); }}><div className="space-y-4 p-4 text-sm">
      <p>删除“{deleting.name}”并立即使密钥失效？历史任务和审计记录将保留。</p>
      {error && <p role="alert" className="text-[#B42335]">{error}</p>}<div className="flex justify-end gap-2">
        <button className={secondary} disabled={busy} onClick={() => setDeleting(undefined)}>取消</button>
        <button className={inspectionDanger} disabled={busy} onClick={() => void action(async () => {
          await writeResource('/tokens/' + deleting.id, { method: 'DELETE', csrf: identity.csrfToken });
          setTokens(list => list.filter(token => token.id !== deleting.id));
          if (createdTokenId === deleting.id) { setSecret(''); setCreatedTokenId(''); setShowSecret(false); }
          setDeleting(undefined);
        })}>确认删除</button>
      </div></div></PreviewDialog>}
  </div>;
}

