import { useId, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Area, Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Dashboard } from '@openkylin/contracts';
import { card } from './DashboardPanels';

export const periods = [['7d', '近 7 天'], ['14d', '近 14 天'], ['30d', '近 30 天']] as const;
export type DashboardPeriod = typeof periods[number][0] | '24h';
const views = [['both', '双指标'], ['pass', '通过率'], ['duration', '耗时'], ['breakdown', '失败归因']] as const;
const categories = [
  ['LINK', '链接与跳转', '#E34D59'], ['VISUAL', '视觉回归', '#ED7B2F'],
  ['DOM', 'DOM 结构', '#0052D9'], ['A11Y', '无障碍', '#7D90A8'],
] as const;
const group = 'inline-flex max-w-full flex-wrap rounded-sm border border-[#DCDCDC] p-0.5';
const segment = 'whitespace-nowrap rounded-xs px-2 py-1.5 text-[#4E5969] hover:bg-[#F3F4F7]';
const axis = { axisLine: false, tickLine: false } as const;
const dot = { r: 3, fill: '#fff', strokeWidth: 2 };

export function DashboardTrend({ overview, period, setPeriod, filters }: {
  overview: Dashboard; period: DashboardPeriod; setPeriod: (period: DashboardPeriod) => void; filters: ReactNode;
}) {
  const [view, setView] = useState<(typeof views)[number][0]>('both');
  const gradient = useId();
  const data = useMemo(() => {
    const time = new Intl.DateTimeFormat('en-CA', { timeZone: overview.filters.timeZone, month: '2-digit', day: '2-digit',
      ...(overview.filters.granularity === 'hour' ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}) });
    return overview.trend.map((point) => {
      const parts = Object.fromEntries(time.formatToParts(new Date(point.at)).map(({ type, value }) => [type, value]));
      return { label: parts.month + '-' + parts.day + (parts.hour ? ' ' + parts.hour + ':' + parts.minute : ''),
        passRate: point.passRate, seconds: point.avgDurationMs === null ? null : point.avgDurationMs / 1000, ...point.categories };
    });
  }, [overview.filters.granularity, overview.filters.timeZone, overview.trend]);
  const pass = view === 'both' || view === 'pass';
  const duration = view === 'both' || view === 'duration';
  const attribution = view === 'breakdown';
  const floor = Math.min(80, Math.max(0, Math.floor(Math.min(100, ...data.flatMap((point) => point.passRate ?? [])) / 5) * 5 - 5));
  const hasData = attribution ? data.some((point) => categories.some(([category]) => point[category] > 0))
    : data.some((point) => (pass && point.passRate !== null) || (duration && point.seconds !== null));

  return <section className={card + ' p-4'} aria-label="质量趋势">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-sm font-semibold">质量通过率与执行耗时趋势</h2>
        <p className="mt-0.5 text-xs text-[#5E6D82]">只读巡检与 CI 门禁数据</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <div role="group" aria-label="趋势指标" className={group}>
          {views.map(([key, label]) => <button type="button" key={key} aria-pressed={view === key}
            onClick={() => setView(key)} className={segment + ' aria-pressed:bg-[#EAF2FF] aria-pressed:font-medium aria-pressed:text-[#0052D9]'}>{label}</button>)}
        </div>
        <div role="group" aria-label="趋势时间范围" className={group}>
          {periods.map(([key, label]) => <button type="button" key={key} aria-pressed={period === key}
            onClick={() => setPeriod(key)} className={segment + ' aria-pressed:bg-[#0052D9] aria-pressed:text-white'}>{label}</button>)}
        </div>
        {filters}
      </div>
    </div>
    <div className="h-[282px] w-full">
      {!hasData ? <p className="grid h-full place-items-center px-4 text-center text-sm text-[#5E6D82]">
        {attribution ? '当前筛选下暂无失败归因。' : '当前筛选下暂无可判定样本。'}
      </p> : <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <ComposedChart data={data} margin={{ top: 8, right: 3, left: 3, bottom: 0 }}>
          <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#0052D9" stopOpacity={0.14} />
            <stop offset="95%" stopColor="#0052D9" stopOpacity={0.01} />
          </linearGradient></defs>
          <CartesianGrid yAxisId={pass ? 'pass' : duration ? 'duration' : 'findings'} vertical={false} stroke="#EFEFEF" strokeDasharray="3 3" />
          <XAxis dataKey="label" minTickGap={25} tickLine={false} tick={{ fontSize: 11, fill: '#5E6D82' }} />
          {pass && <YAxis yAxisId="pass" width={44} domain={[floor, 100]} tickCount={5} unit="%" {...axis} tick={{ fontSize: 11, fill: '#0052D9' }} />}
          {duration && <YAxis yAxisId="duration" width={42} orientation={pass ? 'right' : 'left'} unit="s" {...axis}
            domain={[(min: number) => Math.max(0, min - 1), (max: number) => max + 1]}
            tickFormatter={(value: number) => value.toFixed(2)} tick={{ fontSize: 11, fill: '#008B61' }} />}
          {attribution && <YAxis yAxisId="findings" width={32} allowDecimals={false} {...axis} tick={{ fontSize: 11, fill: '#5E6D82' }} />}
          <Tooltip contentStyle={{ borderRadius: 4, borderColor: '#DCDCDC', fontSize: 12 }} />
          <Legend wrapperStyle={{ fontSize: 12, paddingTop: 6 }} />
          {pass && <Area yAxisId="pass" type="monotone" dataKey="passRate" name="旅程通过率" unit="%" stroke="#0052D9"
            strokeWidth={2} fill={'url(#' + gradient + ')'} dot={dot} isAnimationActive={false} />}
          {duration && <Line yAxisId="duration" type="monotone" dataKey="seconds" name="平均执行耗时" unit="s" stroke="#00A870"
            strokeWidth={2} strokeDasharray="5 4" dot={dot} isAnimationActive={false} />}
          {attribution && categories.map(([id, label, color]) => <Bar key={id} yAxisId="findings" dataKey={id}
            name={label} fill={color} stackId="findings" barSize={22} isAnimationActive={false} />)}
        </ComposedChart>
      </ResponsiveContainer>}
    </div>
  </section>;
}
