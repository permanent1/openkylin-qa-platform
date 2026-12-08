import { useState } from 'react';
import type { PageProbe, PageProbeItem } from '@openkylin/contracts';
import { PreviewDialog } from '../preview/PreviewAdministration';
import { PageControls } from './JourneyPagination';
import { InspectionEmpty, InspectionStatus, inspectionHead, inspectionSelect, inspectionTable } from './InspectionUI';

const labels: Record<string, string> = { AVAILABLE: '可用', DEGRADED: '响应偏慢', FAILED: '异常', SKIPPED: '未检测',
  QUEUED: '排队中', PENDING: '待执行', RUNNING: '运行中', FINISHED: '已完成', CANCELLED: '已取消' };
const reasons: Record<string, string> = { OK: '响应正常', SLA_EXCEEDED: '响应超过站点阈值', HTTP_ERROR: 'HTTP 响应异常',
  SOFT_ERROR: '疑似错误页面', NETWORK_ERROR: '网络请求异常', CANCELLED: '任务已取消' };
const outcome = (item: PageProbeItem) => item.result?.status ?? item.status;

export default function PageProbeResultDialog({ detail, close }: { detail: PageProbe; close: () => void }) {
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState('');
  const items = detail.items ?? [];
  const filtered = items.filter(item => !filter || outcome(item) === filter);
  const pageCount = Math.max(1, Math.ceil(filtered.length / 5));
  const current = Math.min(page, pageCount), start = (current - 1) * 5, end = Math.min(start + 5, filtered.length);
  const discovery = detail.kind !== 'PROBE';
  return <PreviewDialog title="页面巡检结果" wide onClose={close}>
    <div className="max-h-[min(65dvh,560px)] overflow-auto text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <p className="font-medium">本轮固定页面数 {detail.inventoryCount} · {labels[detail.status] ?? detail.status}</p>
        <span className="font-mono text-[11px] text-[#5E6D82]" title={detail.id}>{detail.id.slice(0, 12)}</span>
        <p className="w-full text-[#5E6D82]">{discovery ? '发现结果仅供勾选预览，不自动加入清单或计入页面可用率。' : '显示本轮配置快照；可用表示访问与内容检测通过。'}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-y border-[#E7E7E7] bg-[#FAFAFA] px-4 py-2">
        <label className="flex items-center gap-2 text-[#5E6D82]">结果<select aria-label="页面巡检结果筛选" className={inspectionSelect} value={filter}
          onChange={e => { setFilter(e.target.value); setPage(1); }}>
          <option value="">全部结果</option>{['AVAILABLE', 'DEGRADED', 'FAILED', 'SKIPPED', 'QUEUED', 'RUNNING'].map(value => <option key={value} value={value}>{labels[value]}</option>)}
        </select></label>
        {['AVAILABLE', 'DEGRADED', 'FAILED', 'SKIPPED'].map(value => <span key={value} className={value === 'FAILED' ? 'text-[#B42335]' : value === 'DEGRADED' ? 'text-[#A55012]' : value === 'SKIPPED' ? 'text-[#5E6D82]' : 'text-[#007A53]'}>
          {labels[value]} {items.filter(item => outcome(item) === value).length}
        </span>)}
      </div>
      <div role="region" aria-label="页面巡检结果表格，可滚动" tabIndex={0} className="max-h-[min(38dvh,300px)] overflow-auto">
        <table aria-label="页面巡检结果明细" className={inspectionTable + ' min-w-[42rem]'}>
          <colgroup><col className="w-[38%]" /><col className="w-[13%]" /><col className="w-[17%]" /><col className="w-[32%]" /></colgroup>
          <thead className={inspectionHead + ' sticky top-0 z-10'}><tr>{['页面／平台', '结果', 'HTTP／响应耗时', '检测摘要'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody className="divide-y divide-[#EDEEF0]">{filtered.slice(start, end).map(item => {
            const result = item.result, status = outcome(item);
            return <tr key={item.id} className="hover:bg-[#F7F9FC] [&>td]:px-3 [&>td]:py-2.5 [&>td]:align-top">
              <td><p className="truncate font-medium" title={item.snapshot.name}>{item.snapshot.name}</p>
                <a className="mt-1 block truncate font-mono text-[11px] text-[#0052D9] hover:underline" title={item.snapshot.url}
                  href={item.snapshot.url} target="_blank" rel="noopener noreferrer">{item.snapshot.url}</a></td>
              <td><InspectionStatus label={labels[status] ?? status} value={status} /></td>
              <td className="font-mono text-[11px]"><p>{result?.httpStatus ?? '—'}</p><p className="mt-1 text-[#5E6D82]">{result?.durationMs === undefined ? '—' : result.durationMs + ' ms'}</p></td>
              <td><p className="truncate" title={result?.title || result?.reason}>{result?.discovered !== undefined ? `发现候选 ${result.discovered} 项` : result ? reasons[result.reason] ?? result.reason : labels[status] ?? status}</p>
                <details className="mt-1 text-[#5E6D82]"><summary className="w-fit cursor-pointer text-[#0052D9]">检测详情</summary>
                  <div className="mt-1 space-y-1 break-words leading-5"><p>{result?.title || '暂无页面标题'}</p><p>{result?.method ?? '—'} · {result?.tls ?? '—'} · {result?.reason ?? '等待检测'}</p>
                    {result?.browser && <p>浏览器正文 {result.browser.textLength} 字符 · {result.browser.title}</p>}
                    {!!result?.redirectChain?.length && <p className="break-all">跳转：{result.redirectChain.join(' → ')}</p>}
                  </div>
                </details></td>
            </tr>;
          })}</tbody>
        </table>
        {!filtered.length && <InspectionEmpty>暂无符合条件的检测结果。</InspectionEmpty>}
      </div>
      <PageControls label="页面巡检结果分页" pagination={{ start, end, total: filtered.length, page: current, pageCount,
        previous: () => setPage(Math.max(1, current - 1)), next: () => setPage(Math.min(pageCount, current + 1)) }} />
    </div>
  </PreviewDialog>;
}
