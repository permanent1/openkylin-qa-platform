import { Globe2, Sliders } from 'lucide-react';
import type { Environment, Site } from '@openkylin/contracts';
import { kinds, secondary } from './Editors';

export default function EnvironmentCard({ environment: item, sites, editable, onEdit }: {
  environment: Environment; sites: Site[]; editable: boolean; onEdit: () => void;
}) {
  const variables = Object.entries(item.variables), credentials = Object.entries(item.credentialRefs);
  return <section className="min-w-0 overflow-hidden rounded-sm border border-[#E7E7E7] bg-white">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E7E7] px-5 py-4">
      <div className="flex items-center gap-3"><span className="rounded bg-[#EAF2FF] p-2 text-[#0052D9]"><Sliders className="size-5" /></span>
        <div><h3 className="text-sm font-semibold">{item.name}</h3><p className="mt-1 text-xs text-[#5E6D82]">{kinds[item.kind]} · r{item.revision} · {item.timeZone}</p></div>
        <span className={'rounded-sm px-2 py-1 text-xs ' + (item.enabled ? 'bg-[#E3F9E9] text-[#007A53]' : 'bg-[#F0F2F5] text-[#5E6D82]')}>{item.enabled ? '已启用' : '已停用'}</span>
      </div>
      <button type="button" disabled={!editable} className={secondary} aria-label={'编辑环境 ' + item.name} onClick={onEdit}>编辑环境</button>
    </header>
    <div className="grid gap-5 p-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
      <div className="space-y-3"><div className="rounded-sm bg-[#F7F8FA] p-3 text-xs"><p className="mb-2 text-[#5E6D82]">域名模板</p><p className="break-all font-mono">{item.domainTemplate ?? '未配置'}</p></div>
        {([['环境变量', variables], ['凭据引用', credentials]] as const).map(([label, entries]) => <details key={label} className="rounded-sm border border-[#E7E7E7] text-xs" open={entries.length > 0 && entries.length < 4}>
          <summary className="cursor-pointer p-3 text-[#44566D]">{label}<span className="float-right text-[#5E6D82]">{entries.length} 项</span></summary>
          <dl className="max-h-36 space-y-2 overflow-auto border-t border-[#E7E7E7] p-3">{entries.length ? entries.map(([key, value]) => <div key={key}><dt className="sr-only">{key}</dt><dd className="break-all font-mono">{key}={value}</dd></div>) : <dd className="text-[#5E6D82]">未配置</dd>}</dl>
        </details>)}
      </div>
      <div className="min-w-0 rounded-sm border border-[#E7E7E7]"><h4 className="flex items-center gap-2 bg-[#F7F8FA] px-3 py-2.5 text-xs font-medium"><Globe2 className="size-3.5" />站点来源 <span className="ml-auto text-[#5E6D82]">{Object.keys(item.siteOrigins).length} 项</span></h4>
        <div className="max-h-64 overflow-auto"><table aria-label={item.name + '站点来源'} className="w-full text-left text-xs"><tbody className="divide-y divide-[#EDEEF0]">{Object.entries(item.siteOrigins).map(([id, origin]) => <tr key={id}><th className="px-3 py-2 font-normal">{sites.find(site => site.id === id)?.name ?? id}</th><td className="break-all px-3 py-2 font-mono text-[#5E6D82]">{origin}</td></tr>)}</tbody></table></div>
      </div>
    </div>
  </section>;
}
