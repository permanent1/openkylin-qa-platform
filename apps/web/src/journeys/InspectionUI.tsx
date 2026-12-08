import type { ReactNode } from 'react';
import { Filter } from 'lucide-react';
import { field } from '../catalog/Editors';

export const inspectionPanel = 'overflow-hidden rounded-[4px] border border-[#E7E7E7] bg-white';
export const inspectionTable = 'w-full table-fixed border-collapse text-left text-xs';
export const inspectionHead = 'border-b border-[#E7E7E7] bg-[#F7F8FA] text-[#4E5969] [&_th]:px-3 [&_th]:py-3 [&_th]:font-medium';
export const inspectionRow = 'hover:bg-[#F7F9FC] [&>td]:px-3 [&>td]:py-3.5 [&>td]:align-top';
export const inspectionSelect = field + ' !mt-0 !w-auto max-w-full !py-1 !text-xs';
export const inspectionAction = 'inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-[3px] border border-[#D8E1EF] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0052D9] transition-colors hover:border-[#0052D9] hover:bg-[#F2F6FF] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0052D9] disabled:cursor-not-allowed disabled:border-[#E7E7E7] disabled:bg-[#F3F4F7] disabled:text-[#8A94A6]';
export const inspectionDanger = inspectionAction + ' !border-[#F3C8CD] !text-[#B42335] hover:!border-[#B42335] hover:!bg-[#FFF0ED] disabled:!text-[#8A94A6]';

export function InspectionSwitch({ checked, disabled, label, onChange }: { checked: boolean; disabled?: boolean; label: string; onChange: () => void }) {
  return <button type="button" role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={onChange}
    className={'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0052D9] disabled:cursor-not-allowed disabled:opacity-40 ' + (checked ? 'bg-[#0052D9]' : 'bg-[#B7BFCC]')}>
    <span aria-hidden="true" className={'size-4 rounded-full bg-white shadow-sm transition-transform ' + (checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
  </button>;
}

export function InspectionFilters({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2.5 border-b border-[#E7E7E7] bg-[#FAFAFA] px-4 py-3 text-xs">
    <span className="flex items-center gap-1.5 text-[#5E6D82]"><Filter aria-hidden="true" className="size-3.5" />筛选</span>{children}
  </div>;
}

export function InspectionStatus({ label, value }: { label: string; value: string }) {
  const tone = ['HEALTHY', 'RESOLVED', 'AVAILABLE', 'APPROVED', 'FINISHED'].includes(value) ? 'bg-[#E3F9E9] text-[#007A53]'
    : ['DOWN', 'CONFIRMED', 'FAILED'].includes(value) ? 'bg-[#FFF0ED] text-[#B42335]'
      : ['SUSPECT', 'RECOVERING', 'DEGRADED', 'PENDING'].includes(value) ? 'bg-[#FFF3E5] text-[#9B4C08]'
        : value === 'RUNNING' ? 'bg-[#F2F6FF] text-[#0052D9]' : 'bg-[#F3F4F7] text-[#5E6D82]';
  return <span className={'inline-flex items-center gap-1.5 whitespace-nowrap rounded-[3px] px-2 py-0.5 text-xs font-medium ' + tone}>
    <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{label}
  </span>;
}

export function InspectionEmpty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-8 text-center text-xs text-[#5E6D82]">{children}</p>;
}
