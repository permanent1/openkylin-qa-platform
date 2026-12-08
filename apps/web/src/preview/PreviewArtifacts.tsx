import { useEffect, useState } from 'react';
import { Download, Pause, Play } from 'lucide-react';
import { PreviewDialog } from './PreviewAdministration';

type TraceStep = {
  id: string; name: string; action: string; pageUrl: string; status: string; durationMs: number;
  elapsed: number; retryAttempts: number; timeoutSec?: number;
};
type SnapshotStep = { id: string; name: string; action: string; status: string; pageUrl: string; domChecks: { label: string }[] };

const button = 'inline-flex items-center gap-1.5 rounded-sm border border-[#DCDCDC] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0052D9] hover:bg-[#F2F6FF] disabled:opacity-50';
const outcomeLabels: Record<string, string> = {
  passed: '通过', warning: '告警', failed: '失败', timed_out: '超时', pending: '待执行', skipped: '未执行'
};

export function TraceActions({ runId, matrix, steps, activeStepId, disabled }: {
  runId: string; matrix: string; steps: TraceStep[]; activeStepId: string; disabled: boolean;
}) {
  const [index, setIndex] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const active = index === null ? undefined : steps[index];
  const stepIndex = steps.findIndex((step) => step.id === activeStepId);
  const hasNext = index !== null && index + 1 < steps.length;

  useEffect(() => {
    if (!playing || !hasNext) return;
    const timer = setTimeout(() => setIndex((value) => value === null ? null : value + 1), 750);
    return () => clearTimeout(timer);
  }, [hasNext, index, playing]);

  const download = () => {
    const output = { format: 'openkylin-preview-trace', simulated: true, runId, matrix,
      steps: steps.map(({ id, name, action, pageUrl, status, durationMs, elapsed, retryAttempts }) =>
        ({ id, name, action, pageUrl, status, durationMs, elapsed, retryAttempts })) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(output, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = runId + '-trace-preview.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-wrap gap-2 border-b border-[#E7E7E7] px-4 py-2.5">
      <button type="button" className={button} disabled={disabled} onClick={() => { setPlaying(false); setIndex(Math.max(0, stepIndex)); }}><Play className="size-3.5" />打开 Trace</button>
      <button type="button" className={button} disabled={disabled} onClick={download}><Download className="size-3.5" />下载示例 Trace</button>
      {active && (
        <PreviewDialog title="Trace 回放（模拟）" wide onClose={() => { setIndex(null); setPlaying(false); }}>
          <div className="space-y-4 p-4 text-sm">
            <p className="break-all text-xs text-[#5E6D82]">{runId} · {matrix} · 示例事件</p>
            <div className="rounded-sm border border-[#E7E7E7] bg-[#F7F8FA] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{(index ?? 0) + 1}. {active.name}</p><span className="text-xs">{outcomeLabels[active.status]} · {active.durationMs}ms</span></div>
              <p className="mt-2 break-all font-mono text-xs">{active.action} · {active.pageUrl}</p>
              {active.retryAttempts > 0 && <p className="mt-2 text-xs">重试 {active.retryAttempts} 次</p>}
              {active.status === 'timed_out' && <p className="mt-2 text-xs text-[#B42335]">单次超时上限 {active.timeoutSec} 秒</p>}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-[#5E6D82]">{(index ?? 0) + 1} / {steps.length} 节点</span>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={button} disabled={index === 0} onClick={() => { setPlaying(false); setIndex((index ?? 1) - 1); }}>上一步</button>
                <button type="button" className={button} onClick={() => {
                  if (!hasNext) { setIndex(0); setPlaying(true); return; }
                  setPlaying(!playing);
                }}>{playing && hasNext ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}{playing && hasNext ? '暂停回放' : '播放回放'}</button>
                <button type="button" className={button} disabled={!hasNext} onClick={() => { setPlaying(false); setIndex((index ?? 0) + 1); }}>下一步</button>
              </div>
            </div>
          </div>
        </PreviewDialog>
      )}
    </div>
  );
}

export function DomSnapshot({ step }: { step: SnapshotStep }) {
  const [mode, setMode] = useState<'raw' | 'diff'>('raw');
  if (!step.domChecks.length) return <p className="text-xs text-[#5E6D82]">该节点没有 DOM 快照。</p>;
  const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const expected = '<main data-step="' + escape(step.id) + '">';
  const actual = '<main data-step="' + escape(step.id) + '" data-action="' + escape(step.action) + '">';
  const body = '  <h1>' + escape(step.name) + '</h1>';
  const raw = '<!doctype html>\n' + actual + '\n' + body + '\n</main>';
  const diff = '- ' + expected + '\n+ ' + actual + '\n  ' + body + '\n  </main>';
  return (
    <details className="rounded-sm border border-[#E7E7E7]">
      <summary className="cursor-pointer bg-[#F7F8FA] px-3 py-2.5 text-sm font-medium">DOM 快照（示例）</summary>
      <div className="space-y-2 p-3">
        <div role="group" aria-label="DOM 快照视图" className="flex gap-2">
          <button type="button" aria-pressed={mode === 'raw'} className={button + ' aria-pressed:bg-[#EAF2FF]'} onClick={() => setMode('raw')}>查看原文</button>
          <button type="button" aria-pressed={mode === 'diff'} className={button + ' aria-pressed:bg-[#EAF2FF]'} onClick={() => setMode('diff')}>比较差异</button>
        </div>
        <pre aria-label={mode === 'raw' ? 'DOM 快照原文' : 'DOM 快照差异'} className="overflow-x-auto rounded-sm bg-[#1E222D] p-3 text-xs text-white">{mode === 'raw' ? raw : diff}</pre>
      </div>
    </details>
  );
}
