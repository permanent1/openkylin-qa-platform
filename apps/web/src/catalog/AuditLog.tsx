import { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type { AuditEvent, Member } from '@openkylin/contracts';
import { apiBase, errorMessage, getAll } from './client';
import { notify } from './notifications';
import { secondary } from './Editors';

const labels: Record<string, string> = { site: '站点', environment: '环境', execution_defaults: '全局默认值', role: '角色', member: '成员',
  journey: '旅程', journey_version: '旅程版本', run: '执行任务', monitor_policy: '巡检策略', monitor_incident: '故障事件',
  page_schedule: '页面巡检策略', page: '页面资产', execution_token: '执行令牌' };
const headings = ['时间', '操作者', '资源与动作', '变更字段', '修订', '请求编号'];
const actionLabel = (event: AuditEvent) => event.changedFields.includes('deletedAt') ? '删除' : event.action === 'CREATE' ? '新增' : '更新';
const csvCell = (value: string) => '"' + (/^[=+@\-\t\r]/.test(value) ? "'" + value : value).replaceAll('"', '""') + '"';

export default function AuditLog({ members }: { members: Member[] }) {
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ data: AuditEvent[]; page: { nextCursor: string | null } }>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [reload, setReload] = useState(0);
  const cursor = cursors[page];
  useEffect(() => {
    const controller = new AbortController(); setLoading(true); setError('');
    void fetch(apiBase + '/audit-events?limit=10' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), { signal: controller.signal, cache: 'no-store' })
      .then(async response => { const body = await response.json(); if (!response.ok) throw Error(body.error?.message ?? '审计记录读取失败'); return body; })
      .then(value => { if (!controller.signal.aborted) setData(value); })
      .catch(e => { if (!controller.signal.aborted) setError(errorMessage(e)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [cursor, reload]);
  const actor = (event: AuditEvent) => members.find(m => m.id === event.actorId)?.displayName ?? event.actorId;
  async function download() {
    setExporting(true);
    try {
      const rows = await getAll<AuditEvent>('/audit-events');
      const body = '\uFEFF' + [headings, ...rows.map(event => [new Date(event.createdAt).toISOString(), actor(event),
        (labels[event.resourceType] ?? event.resourceType) + ' · ' + actionLabel(event) + ' · ' + event.resourceId,
        event.changedFields.join('、'), `r${event.beforeRevision ?? '—'} → r${event.afterRevision}`, event.requestId])]
        .map(row => row.map(csvCell).join(',')).join('\r\n');
      const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a'); link.href = url; link.download = 'openkylin-audit-' + new Date().toISOString().slice(0, 10) + '.csv'; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); notify(`已下载 ${rows.length} 条审计记录`);
    } catch (e) { notify(errorMessage(e), 'error'); } finally { setExporting(false); }
  }
  return <section aria-label="审计记录" className="-mt-4 overflow-hidden rounded-b border border-t-0 border-[#E7E7E7] bg-white">
    <header className="flex items-center justify-between gap-3 border-b border-[#E7E7E7] px-4 py-3"><h2 className="text-sm font-semibold">操作审计</h2>
      <div className="flex gap-2"><button className={secondary} onClick={() => { setPage(0); setCursors([null]); setReload(r => r + 1); }}><RefreshCw className="size-3.5" />刷新记录</button>
        <button className={secondary} disabled={exporting} onClick={() => void download()}><Download className="size-3.5" />{exporting ? '正在导出…' : '下载审计记录 CSV'}</button></div></header>
    {error && <p role="alert" className="p-4 text-xs text-[#B42335]">{error}</p>}
    <div className="overflow-x-auto" aria-busy={loading}><table className="w-full min-w-[850px] table-fixed text-left text-xs">
      <colgroup><col className="w-[15%]" /><col className="w-[11%]" /><col className="w-[23%]" /><col className="w-[23%]" /><col className="w-[10%]" /><col className="w-[18%]" /></colgroup>
      <thead className="bg-[#F7F8FA] text-[#5E6D82]"><tr>{headings.map(h => <th className="px-3 py-3 font-medium" key={h}>{h}</th>)}</tr></thead>
      <tbody className="divide-y divide-[#F0F0F0]">{data?.data.map(event => <tr key={event.id} className="hover:bg-[#F7F9FC] [&>td]:break-words [&>td]:px-3 [&>td]:py-3">
        <td>{new Date(event.createdAt).toLocaleString('zh-CN', { hour12: false })}</td><td>{actor(event)}</td>
        <td>{labels[event.resourceType] ?? event.resourceType} · {actionLabel(event)}<p className="mt-1 truncate font-mono text-[11px] text-[#5E6D82]" title={event.resourceId}>{event.resourceId}</p></td>
        <td>{event.changedFields.join('、')}</td><td>r{event.beforeRevision ?? '—'} → r{event.afterRevision}</td><td className="font-mono text-[11px]" title={event.requestId}>{event.requestId}</td>
      </tr>)}</tbody></table></div>
    {!data?.data.length && <p className="p-4 text-xs text-[#5E6D82]">{loading ? '正在读取审计记录…' : '暂无审计记录。'}</p>}
    <footer className="flex items-center justify-between border-t border-[#E7E7E7] px-3 py-2 text-xs text-[#5E6D82]">
      <span>第 {page + 1} 页 · 每页 10 条{data?.data.length ? ` · 当前 ${page * 10 + 1}–${page * 10 + data.data.length} 条` : ''}</span>
      <div className="flex gap-2"><button className={secondary} disabled={loading || page === 0} onClick={() => setPage(p => p - 1)}>上一页</button>
        <button className={secondary} disabled={loading || !data?.page.nextCursor} onClick={() => { if (data?.page.nextCursor) { setCursors(c => [...c.slice(0, page + 1), data.page.nextCursor]); setPage(p => p + 1); } }}>下一页</button></div>
    </footer>
  </section>;
}
