import { useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import type { Batch, Me, RunSummary } from '@openkylin/contracts';
import { writeResource } from '../catalog/client';
import { secondary } from '../catalog/Editors';

export function RerunJourneyButton({ run, identity, onRun, label = '重跑已发布版本', className = secondary }: {
  run: RunSummary; identity: Me; onRun: (id: string) => void; label?: string; className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const key = useRef<string | undefined>(undefined);
  if (!identity.permissions.includes('run:trigger') || run.mode !== 'STANDARD' || !run.journeyVersionId) return null;
  return <button type="button" className={className} disabled={busy || ['PENDING', 'QUEUED', 'RUNNING'].includes(run.status)}
    title="按此记录的已发布旅程版本、环境与执行组合重新运行"
    onClick={event => { event.stopPropagation(); if (submitting.current) return;
      submitting.current = true; setBusy(true); key.current ??= crypto.randomUUID();
      void writeResource<Batch>(`/runs/${run.id}/rerun`, { method: 'POST', csrf: identity.csrfToken, body: {}, idempotencyKey: key.current })
        .then(batch => { key.current = undefined; onRun(batch.runIds[0]); })
        // The shared client reports the failure through the global error toast.
        .catch(() => {}).finally(() => { submitting.current = false; setBusy(false); });
    }}><RotateCw aria-hidden="true" className={'size-3.5' + (busy ? ' animate-spin' : '')} />{busy ? '正在提交' : label}</button>;
}
