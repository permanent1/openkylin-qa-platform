import { ArrowRight, Search } from 'lucide-react';
import { journeyPersonas } from '@openkylin/contracts';
import type { JourneyListEntry } from '@openkylin/contracts';
import { inspectionAction } from './InspectionUI';
import { JourneyPageControls } from './JourneyPagination';
import type { JourneyPagination } from './JourneyPagination';

export const panel = 'rounded-[4px] border border-[#E7E7E7] bg-white';
const olderPersonas = new Map([
  ['新用户', '社区小白'], ['系统使用者', '社区小白'], ['社区参与者', '社区爱好者'],
  ['反馈者', '社区爱好者'], ['贡献者', '开发者'], ['待参与贡献者', '开发者'],
]);
export const displayPersona = (persona: string) => olderPersonas.get(persona) ?? persona;
export type PersonaFilter = '全部' | typeof journeyPersonas[number];
const personaOrder = new Map<string, number>(journeyPersonas.map((persona, index) => [persona, index]));
export function compareJourneyRoles(a: JourneyListEntry, b: JourneyListEntry) {
  return (personaOrder.get(displayPersona(a.persona)) ?? journeyPersonas.length)
    - (personaOrder.get(displayPersona(b.persona)) ?? journeyPersonas.length) || a.slug.localeCompare(b.slug);
}

function siteChain(entry: JourneyListEntry) {
  return entry.siteChain.filter((site, index, chain) => site.id !== chain[index - 1]?.id);
}

export function filterJourneys(journeys: JourneyListEntry[], persona: PersonaFilter, query: string) {
  const term = query.trim().toLocaleLowerCase();
  return journeys.filter((entry) => (persona === '全部' || displayPersona(entry.persona) === persona)
    && (!term || [entry.slug, entry.name, ...entry.siteChain.flatMap((site) => [site.name, site.slug, site.origin ?? ''])]
      .some((value) => value.toLocaleLowerCase().includes(term))));
}

const statusLabels = {
  PENDING: '待投递', QUEUED: '排队中', RUNNING: '运行中', PASSED: '通过', FAILED: '失败',
  TIMED_OUT: '超时', CANCELLED: '已取消',
};
type Label = typeof statusLabels[keyof typeof statusLabels] | '未检测' | '质量告警' | '质量阻断' | '已停用';

function RunBadge({ entry }: { entry: JourneyListEntry }) {
  const run = entry.latestRun;
  const label: Label = !entry.enabled ? '已停用' : run?.qualityBlock ? '质量阻断'
    : run?.qualityWarning ? '质量告警' : run ? statusLabels[run.status] : '未检测';
  const tone = label === '通过' ? 'bg-[#E3F9E9] text-[#007A53]'
    : label === '质量告警' ? 'bg-[#FFF3E5] text-[#A4530A]'
      : ['质量阻断', '失败', '超时'].includes(label) ? 'bg-[#FFF0ED] text-[#B42335]'
        : label === '运行中' ? 'bg-[#EAF2FF] text-[#0052D9]' : 'bg-[#F0F2F5] text-[#5E6D82]';
  return <span className={'inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm px-2 py-1 font-medium ' + tone}>
    <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{label}
  </span>;
}

export function JourneyCatalog({ entries, visible, persona, setPersona, query, setQuery, active, mayWrite, mayReadRuns, open, pagination, onDelete, onEvidence }: {
  entries: JourneyListEntry[]; visible: JourneyListEntry[]; persona: PersonaFilter; setPersona: (role: PersonaFilter) => void;
  query: string; setQuery: (value: string) => void; active?: string; mayWrite: boolean; mayReadRuns: boolean;
  open: (id: string, edit: boolean) => void; pagination: JourneyPagination;
  onDelete?: (entry: JourneyListEntry) => void;
  onEvidence?: (id: string) => void;
}) {
  return <>
    <div className={panel + ' flex flex-wrap items-center justify-between gap-3 px-3 py-3'}>
      <div role="group" aria-label="按目标角色筛选" className="flex flex-wrap gap-1">
        {(['全部', ...journeyPersonas] as const).map((role) => <button key={role} type="button" aria-pressed={role === persona}
          onClick={() => setPersona(role)} className={'whitespace-nowrap rounded-sm border px-3 py-1.5 text-xs ' +
            (role === persona ? 'border-[#C1D3FF] bg-[#F2F6FF] font-medium text-[#0052D9]' : 'border-transparent text-[#44566D] hover:bg-[#F7F8FA]')}>
          {role} <span className="tabular-nums opacity-80">({role === '全部' ? entries.length : entries.filter((entry) => displayPersona(entry.persona) === role).length})</span>
        </button>)}
      </div>
      <label className="flex w-full items-center gap-2 rounded-sm border border-[#DCDCDC] px-3 focus-within:border-[#0052D9] sm:w-72">
        <Search aria-hidden="true" className="size-4 shrink-0 text-[#8392A7]" />
        <input type="search" aria-label="搜索旅程" value={query} onChange={(event) => setQuery(event.target.value)}
          className="min-w-0 flex-1 py-2 text-xs outline-none" placeholder="搜索旅程编号、名称或站点…" />
      </label>
    </div>
    <section ref={pagination.sectionRef} className={panel + ' overflow-hidden'}>
      <div data-journey-table-scroll className="overflow-x-auto">
      <table aria-label="用户旅程列表" className="journey-table w-full min-w-[920px] border-collapse text-left text-xs">
        <thead className="bg-[#F7F8FA] text-[#5E6D82]"><tr>
          {['编号', '旅程名称', '目标角色', '跨站链路', '节点 / 版本', '最新状态', '操作'].map((column) =>
            <th key={column} scope="col" className={'whitespace-nowrap px-4 py-3 font-medium ' + (column === '操作' ? 'text-right' : '')}>{column}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-[#ECEEF2] border-t border-[#E7E7E7]">
          {visible.slice(pagination.start, pagination.end).map((entry) => <tr key={entry.id} onClick={() => open(entry.id, false)}
            className={'cursor-pointer ' + (entry.id === active ? 'bg-[#F2F6FF]' : 'hover:bg-[#FAFAFA]')}>
            <td title={entry.slug} className="truncate px-4 font-mono text-[#0052D9]">{entry.slug}</td>
            <td className="px-4"><button title={entry.name} type="button" aria-pressed={entry.id === active}
              className="block w-full truncate text-left text-sm font-medium hover:text-[#0052D9]">{entry.name}</button></td>
            <td className="truncate px-4"><span title={displayPersona(entry.persona)} className="inline-block max-w-full truncate rounded-sm bg-[#F0F2F5] px-2 py-1 align-middle text-[#44566D]">{displayPersona(entry.persona)}</span></td>
            <td className="px-4">
              {entry.siteChain.length ? <div className="flex items-center gap-1 overflow-hidden whitespace-nowrap text-[#44566D]"
                title={siteChain(entry).map(({ name }) => name).join(' → ')}>
                {siteChain(entry).map((site, index) => <span className="inline-flex shrink-0 items-center gap-1" key={index}>
                  {index > 0 && <ArrowRight aria-hidden="true" className="size-3 text-[#8392A7]" />}
                  <span title={site.origin ?? site.slug} className="whitespace-nowrap rounded-sm border border-[#E1E5EB] bg-white px-1.5 py-0.5">{site.name}</span>
                </span>)}
              </div> : <span className="text-[#778699]">—</span>}
            </td>
            <td className="whitespace-nowrap px-4">
              {entry.stepCount === null ? '—' : <span className="text-[#5E6D82]">{entry.stepCount} 节点</span>}
              {' · '}<span className="font-mono">{entry.currentVersion ? 'v' + entry.currentVersion : '草稿'}</span>
            </td>
            <td className="px-4">{mayReadRuns ? entry.latestRun?.id && onEvidence ? <button type="button" aria-label={'查看最新运行证据 ' + entry.name}
              className="rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0052D9] hover:ring-1 hover:ring-[#C1D3FF]"
              onClick={event => { event.stopPropagation(); onEvidence(entry.latestRun!.id); }}><RunBadge entry={entry} /></button> : <RunBadge entry={entry} /> : '—'}</td>
            <td className="whitespace-nowrap px-4 text-right"><button type="button" className={inspectionAction + ' !py-1'}
              onClick={(event) => { event.stopPropagation(); open(entry.id, mayWrite); }}>{mayWrite ? '编辑 DSL' : '查看 DSL'}</button>
              {onDelete && <button type="button" aria-label={'删除旅程 ' + entry.name}
                className="ml-2 rounded-sm border border-[#FFC4CC] px-2 py-1 text-[#C6283D] hover:bg-[#FFF0F2]"
                onClick={event => { event.stopPropagation(); onDelete(entry); }}>删除</button>}</td>
          </tr>)}
          {!visible.length && <tr><td colSpan={7} className="px-4 py-7 text-center text-sm text-[#5E6D82]">
            {entries.length ? '没有符合条件的旅程。' : '尚未创建旅程。'}</td></tr>}
        </tbody>
      </table>
      </div>
      <JourneyPageControls pagination={pagination} />
    </section>
  </>;
}
