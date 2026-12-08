import { browsers, desktopViewport, runnerArchitectures } from '@openkylin/contracts';
import { useId } from 'react';
import type { RunMatrix } from '@openkylin/contracts';
import { field } from '../catalog/Editors';

export const defaultMatrix: RunMatrix = { browsers: ['chromium'], viewports: [desktopViewport], runnerArch: 'x86_64' };
export const browserLabels = { chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit' };
const presets = [desktopViewport, { id: 'mobile', width: 390, height: 844 }, { id: 'tablet', width: 768, height: 1024 }];

export function RunMatrixFields({ value, onChange, disabled, single = false }: { value: RunMatrix; onChange: (value: RunMatrix) => void; disabled?: boolean; single?: boolean }) {
  const group = useId();
  const viewports = [...presets.map((preset) => value.viewports.find(({ id }) => id === preset.id) ?? preset),
    ...value.viewports.filter(({ id }) => !presets.some((preset) => preset.id === id))];
  return <fieldset disabled={disabled} className="flex flex-wrap items-start gap-x-7 gap-y-3 rounded-sm border border-[#E7E7E7] px-3 py-2 text-xs">
    <legend className="px-1 font-medium">浏览器与视口矩阵</legend>
    <div className="flex flex-wrap items-center gap-3"><span className="text-[#5E6D82]">浏览器</span>
      {browsers.map((browser) => <label key={browser} className="inline-flex items-center gap-1.5">
        <input type={single ? 'radio' : 'checkbox'} name={single ? group + '-browser' : undefined} checked={value.browsers.includes(browser)} onChange={(event) => onChange({
          ...value, browsers: single ? [browser] : event.target.checked ? [...value.browsers, browser] : value.browsers.filter((item) => item !== browser),
        })} />{browserLabels[browser]}
      </label>)}
    </div>
    <div className="flex flex-wrap items-center gap-3"><span className="text-[#5E6D82]">视口</span>
      {viewports.map((viewport) => <label key={viewport.id} className="inline-flex items-center gap-1.5" title={viewport.id}>
        <input type={single ? 'radio' : 'checkbox'} name={single ? group + '-viewport' : undefined} checked={value.viewports.some(({ id }) => id === viewport.id)}
          disabled={value.viewports.length >= 3 && !value.viewports.some(({ id }) => id === viewport.id)}
          onChange={(event) => onChange({ ...value,
            viewports: single ? [viewport] : event.target.checked ? [...value.viewports, viewport] : value.viewports.filter(({ id }) => id !== viewport.id),
          })} />{viewport.width}×{viewport.height}
      </label>)}
    </div>
    <label className="flex items-center gap-2">执行器架构
      <select className={field + ' !mt-0 !w-auto !py-1'} value={value.runnerArch ?? 'x86_64'}
        onChange={(event) => onChange({ ...value, runnerArch: event.target.value as RunMatrix['runnerArch'] })}>
        {runnerArchitectures.map((arch) => <option key={arch}>{arch}</option>)}
      </select>
    </label>
  </fieldset>;
}
