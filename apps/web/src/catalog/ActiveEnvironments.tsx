import { useEffect, useState } from 'react';
import type { Environment, Me } from '@openkylin/contracts';
import { getAll } from './client';

export default function ActiveEnvironments({ identity }: { identity: Me }) {
  const [environments, setEnvironments] = useState<Environment[]>();
  useEffect(() => {
    if (!identity.permissions.includes('catalog:read')) return;
    const controller = new AbortController();
    const load = () => { void getAll<Environment>('/environments', controller.signal).then(items => {
      if (!controller.signal.aborted) setEnvironments(items.filter(item => item.enabled));
    }).catch(() => { if (!controller.signal.aborted) setEnvironments(undefined); }); };
    load(); window.addEventListener('catalog-environment-changed', load); window.addEventListener('focus', load);
    return () => { controller.abort(); window.removeEventListener('catalog-environment-changed', load); window.removeEventListener('focus', load); };
  }, [identity.id, identity.permissions]);
  if (!environments) return null;
  const names = environments.map(item => item.name).join('、');
  return <span aria-label="当前启用环境" title={names || '没有启用的执行环境'}
    className="hidden max-w-64 items-center gap-1.5 truncate rounded-[3px] border border-[#3B4254] bg-[#282D3B] px-2 py-1 text-[11px] text-[#E5EAF3] md:inline-flex">
    <span aria-hidden="true" className={'size-1.5 shrink-0 rounded-full ' + (environments.length ? 'bg-[#00A870]' : 'bg-[#8A94A6]')} />
    <span className="truncate">{environments.length > 1 ? `已启用 ${environments.length} 个环境` : names || '暂无启用环境'}</span>
  </span>;
}
