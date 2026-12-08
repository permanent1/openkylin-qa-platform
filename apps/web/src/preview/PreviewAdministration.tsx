import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ExternalLink, Plus, X } from 'lucide-react';
import { MemberTable } from '../catalog/MemberTable';
import type { PREVIEW_DEFAULTS } from './preview-dsl';

type Defaults = typeof PREVIEW_DEFAULTS;
type Environment = { name: string; domainTemplate: string; variables: Record<string, string> };
export type PreviewMember = { id: string; name: string; role: string; username?: string; enabled?: boolean; protected?: boolean };
export type PreviewMemberPatch = Partial<Pick<PreviewMember, 'name' | 'role' | 'username' | 'enabled'>> & { password?: string };
type Role = { role: string };
type GateRules = { enabled: boolean; maxWarnings: number; maxDuration: number };
type GateRun = {
  id: string; journeyName: string; triggerLabel: string; triggerType: string; status: string;
  warningSteps: number; failedSteps: number; duration: string; gateRules?: GateRules;
};
type GateCheck = { label: string; observed: string; expected: string; passed: boolean };

const fieldClass = 'mt-1 block w-full rounded-sm border border-[#DCDCDC] bg-white px-3 py-2 text-sm outline-none focus:border-[#0052D9] disabled:bg-[#F3F4F7]';
const primaryButton = 'inline-flex items-center gap-1.5 rounded-sm bg-[#0052D9] px-3 py-2 text-xs font-medium text-white hover:bg-[#266FE8] disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButton = 'inline-flex items-center gap-1.5 rounded-sm border border-[#DCDCDC] bg-white px-3 py-2 text-xs font-medium hover:bg-[#F7F8FA] disabled:cursor-not-allowed disabled:opacity-50';

export function PreviewDialog({ title, children, onClose, wide = false }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(event) => { event.preventDefault(); onClose(); }}
      className={`fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-sm border border-[#E7E7E7] bg-white text-[#1D2129] shadow-xl backdrop:bg-black/40 ${wide ? 'max-w-3xl' : 'max-w-lg'}`}>
      <div className="flex items-center justify-between gap-3 border-b border-[#E7E7E7] px-4 py-3">
        <h2 className="text-base font-semibold">{title}</h2>
        <button type="button" aria-label="关闭弹窗" onClick={onClose} className="p-1 text-[#5E6D82] hover:text-[#1D2129]"><X className="size-4" /></button>
      </div>
      {children}
    </dialog>
  );
}

const defaultFields = [
  { key: 'defaultRetry', label: '默认重试次数', min: 0, max: 5 },
  { key: 'defaultTimeout', label: '默认单步超时（秒）', min: 1, max: 120 },
  { key: 'maxConcurrency', label: '并发上限', min: 1, max: 16 },
  { key: 'rateLimitPerSec', label: '限流（req/s）', min: 1, max: 60 },
  { key: 'visualThreshold', label: '视觉告警阈值（%）', min: 0, max: 100, step: 0.01 }
] as const;

export function EnvironmentSettings({ environments, defaults, canEdit, onSaveEnvironment, onSaveDefaults }: {
  environments: Record<string, Environment>; defaults: Defaults; canEdit: boolean;
  onSaveEnvironment: (id: string, value: Environment) => void; onSaveDefaults: (value: Defaults) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const environment = editing ? environments[editing] : undefined;
  const changeEnvironment = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editing || !environment || !canEdit) return;
    const data = new FormData(event.currentTarget);
    const domainTemplate = String(data.get('domain')).trim();
    if (!/^https?:\/\/[\w.*:{}-]+$/.test(domainTemplate) ||
      !domainTemplate.replace(/^https?:\/\//, '').includes('.') ||
      /[{}]/.test(domainTemplate.replace(/\{id\}/g, ''))) {
      setError('请输入 HTTP／HTTPS 域名模板。可使用 * 通配符或 {id} 占位符。');
      return;
    }
    const variables: Record<string, string> = {};
    const lines = String(data.get('variables')).split('\n').filter((line) => line.trim());
    for (const line of lines) {
      const entry = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.+?)\s*$/);
      if (!entry || Object.hasOwn(variables, entry[1])) {
        setError('每行填写唯一的 NAME=value，例如 BASE_URL=https://docs.openkylin.top。');
        return;
      }
      variables[entry[1]] = entry[2];
    }
    onSaveEnvironment(editing, { ...environment, domainTemplate, variables });
    setEditing(null);
  };
  return (
    <div className="space-y-4 p-4">
      <div className="grid gap-3 lg:grid-cols-3">
        {Object.entries(environments).map(([id, item]) => (
          <section key={id} className="rounded-sm border border-[#E7E7E7] bg-[#FAFAFA] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{item.name}</h3>
              <button type="button" disabled={!canEdit} onClick={() => { setError(''); setEditing(id); }}
                className="text-xs font-medium text-[#0052D9] hover:underline disabled:text-[#8A94A6]">编辑环境</button>
            </div>
            <dl className="mt-3 space-y-1 text-xs">
              <dt className="text-[#5E6D82]">域名模板</dt><dd className="break-all font-mono">{item.domainTemplate}</dd>
              <dt className="pt-1 text-[#5E6D82]">环境变量</dt>
              {Object.entries(item.variables).map(([key, value]) => <dd key={key} className="break-all font-mono">{key}={value}</dd>)}
              {Object.keys(item.variables).length === 0 && <dd className="text-[#5E6D82]">尚未配置</dd>}
            </dl>
          </section>
        ))}
      </div>
      <form className="space-y-3 rounded-sm border border-[#E7E7E7] p-4" onSubmit={(event) => {
        event.preventDefault();
        if (!canEdit) return;
        const values = new FormData(event.currentTarget);
        onSaveDefaults(Object.fromEntries(defaultFields.map(({ key }) => [key, Number(values.get(key))])) as Defaults);
      }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h3 className="text-sm font-semibold">全局默认执行配置</h3><p className="mt-1 text-xs text-[#5E6D82]">新建旅程、手动任务和缺省参数的试运行使用此配置。</p></div>
          <button type="submit" disabled={!canEdit} className={primaryButton}>保存配置</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {defaultFields.map(({ key, label, min, max, ...settings }) => (
            <label key={key} className="text-xs text-[#4E5969]">{label}<input name={key} type="number" required min={min} max={max}
              step={'step' in settings ? settings.step : 1} defaultValue={defaults[key]} disabled={!canEdit} className={fieldClass} /></label>
          ))}
        </div>
      </form>
      {editing && environment && (
        <PreviewDialog title={'编辑环境 · ' + environment.name} onClose={() => setEditing(null)}>
          <form onSubmit={changeEnvironment} className="space-y-4 p-4 text-sm">
            <label className="block">域名模板<input name="domain" required defaultValue={environment.domainTemplate} className={fieldClass} /></label>
            <label className="block">环境变量（每行 NAME=value）
              <textarea name="variables" rows={5} spellCheck={false} className={fieldClass + ' font-mono'}
                defaultValue={Object.entries(environment.variables).map(([key, value]) => key + '=' + value).join('\n')} />
            </label>
            <p className="text-xs text-[#5E6D82]">凭证使用引用名，例如 SESSION_REF=preview-session，仅填写演示数据。</p>
            {error && <p role="alert" className="text-xs text-[#B42335]">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className={secondaryButton} onClick={() => setEditing(null)}>取消</button>
              <button type="submit" className={primaryButton}>保存环境</button>
            </div>
          </form>
        </PreviewDialog>
      )}
    </div>
  );
}

export function MembersPanel({ members, roles, currentId, canManage, onEdit, onAdd, onSwitch }: {
  members: PreviewMember[]; roles: Role[]; currentId: string; canManage: boolean;
  onEdit: (id: string, patch: PreviewMemberPatch) => Promise<void>; onAdd: (name: string, role: string) => void; onSwitch?: (id: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');

  return <section className="border-t border-[#E7E7E7] p-4">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 className="text-sm font-semibold">成员与角色分配</h3>
        {onSwitch && <p className="mt-1 text-xs text-[#5E6D82]">切换演示成员可验证各角色的页面操作权限。</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {onSwitch && <label className="flex items-center gap-2 text-xs">演示成员
          <select value={currentId} onChange={(event) => onSwitch(event.target.value)} className="rounded-sm border border-[#DCDCDC] p-2">
            {members.filter((member) => member.enabled !== false).map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
          </select>
        </label>}
        <button type="button" disabled={!canManage} className={primaryButton} onClick={() => { setError(''); setAdding(true); }}>
          <Plus className="size-3.5" />新增成员
        </button>
      </div>
    </div>
    <MemberTable canManage={canManage} members={members.map((member) => ({
      id: member.id, nickname: member.name, username: member.username ?? '',
      passwordState: member.username ? 'set' : 'none', locked: member.protected, enabled: member.enabled !== false,
      roleIds: [member.role], currentLabel: member.id === currentId ? '当前演示' : undefined,
    }))} roles={roles.map(({ role }) => ({ id: role, name: role }))}
      save={async (member, { nickname, roleIds, ...changes }) => {
        if (nickname && members.some(({ id, name }) => id !== member.id && name === nickname)) throw new Error('该昵称已被使用。');
        await onEdit(member.id, { ...changes, ...(nickname && { name: nickname }), ...(roleIds && { role: roleIds[0] }) });
      }} />
    {adding && canManage && <PreviewDialog title="新增成员" onClose={() => setAdding(false)}>
      <form className="space-y-3 p-4 text-sm" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const name = String(form.get('name') ?? '').trim();
        if (!name || members.some((member) => member.name === name)) {
          setError('请填写未使用的用户昵称。');
          return;
        }
        onAdd(name, String(form.get('role')));
        setAdding(false);
      }}>
        <label className="block">用户昵称<input name="name" required maxLength={40} className={fieldClass} /></label>
        <label className="block">角色<select name="role" className={fieldClass} defaultValue={roles.at(-1)?.role}>
          {roles.map(({ role }) => <option key={role}>{role}</option>)}
        </select></label>
        {error && <p role="alert" className="text-xs text-[#B42335]">{error}</p>}
        <div className="flex justify-end"><button type="submit" className={primaryButton}>保存成员</button></div>
      </form>
    </PreviewDialog>}
  </section>;
}

export const DEFAULT_GATE_RULES = { enabled: true, maxWarnings: 0, maxDuration: 30 };

function reviewGate(run: GateRun) {
  const rules = run.gateRules ?? DEFAULT_GATE_RULES;
  if (!rules.enabled) return { label: '未启用', denied: false, checks: [] as GateCheck[] };
  if (run.status === 'running') return { label: '待评审', denied: false, checks: [] as GateCheck[] };
  if (run.status === 'cancelled') return { label: '已取消', denied: false, checks: [] as GateCheck[] };
  const checks = [
    { label: '执行状态与失败节点', observed: (run.status === 'timed_out' ? '任务超时，' : '') + run.failedSteps + ' 个失败节点', expected: '运行完成且无失败节点', passed: run.failedSteps === 0 && !['failed', 'timed_out'].includes(run.status) },
    { label: '告警数', observed: String(run.warningSteps), expected: '≤ ' + rules.maxWarnings, passed: run.warningSteps <= rules.maxWarnings },
    { label: '总耗时', observed: run.duration, expected: '≤ ' + rules.maxDuration + 's', passed: parseFloat(run.duration) <= rules.maxDuration }
  ];
  const denied = checks.some((check) => !check.passed);
  return { label: denied ? '门禁阻断' : '门禁通过', denied, checks };
}

export function GateWorkspace({ rules, runs, canEdit, onSave, onInspect }: {
  rules: GateRules; runs: GateRun[]; canEdit: boolean; onSave: (value: GateRules) => void; onInspect: (id: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const reviews = runs.filter((run) => run.triggerType === 'ci');
  const active = reviews.find((run) => run.id === selected);
  const result = active && reviewGate(active);
  return (
    <div className="space-y-4 p-4">
      <form className="space-y-3 rounded-sm border border-[#E7E7E7] p-4" onSubmit={(event) => {
        event.preventDefault();
        if (!canEdit) return;
        const config = new FormData(event.currentTarget);
        onSave({ enabled: config.has('enabled'), maxWarnings: Number(config.get('warnings')), maxDuration: Number(config.get('duration')) });
      }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h2 className="text-sm font-semibold">门禁规则配置</h2><p className="mt-1 text-xs text-[#5E6D82]">规则应用于后续模拟 CI 运行，历史评审保留原有规则。</p></div>
          <button type="submit" disabled={!canEdit} className={primaryButton}>保存门禁规则</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex items-center gap-2 text-sm"><input name="enabled" type="checkbox" defaultChecked={rules.enabled} disabled={!canEdit} />启用门禁</label>
          <label className="text-xs">最大允许告警数<input name="warnings" type="number" min={0} max={1000} required defaultValue={rules.maxWarnings} disabled={!canEdit} className={fieldClass} /></label>
          <label className="text-xs">最大运行耗时（秒）<input name="duration" type="number" min={1} max={3600} required defaultValue={rules.maxDuration} disabled={!canEdit} className={fieldClass} /></label>
        </div>
      </form>
      <section className="overflow-hidden rounded-sm border border-[#E7E7E7]">
        <h2 className="border-b border-[#E7E7E7] bg-[#F7F8FA] px-4 py-3 text-sm font-semibold">门禁评审记录</h2>
        <ul className="divide-y divide-[#E7E7E7] text-sm">
          {reviews.map((run) => {
            const result = reviewGate(run);
            return (
              <li key={run.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1"><div>{run.journeyName}</div><div className="mt-1 break-all font-mono text-xs text-[#5E6D82]">{run.id} · {run.triggerLabel}</div></div>
                <span className={result.denied ? 'text-[#B42335]' : 'text-[#4E5969]'}>{result.label}</span>
                <button type="button" onClick={() => setSelected(run.id)} className={secondaryButton}>查看评审详情</button>
              </li>
            );
          })}
        </ul>
      </section>
      {active && result && (
        <PreviewDialog title="门禁评审详情" wide onClose={() => setSelected(null)}>
          <div className="space-y-3 p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-medium">{active.journeyName}</p><p className="mt-1 break-all font-mono text-xs text-[#5E6D82]">{active.id} · {active.triggerLabel}</p></div>
              <span className={result.denied ? 'text-[#B42335]' : 'text-[#4E5969]'}>{result.label}</span>
            </div>
            {result.checks.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[22rem] text-left text-xs">
                  <thead className="bg-[#F3F4F7]"><tr>{['检查项', '判定条件', '当前结果', '结论'].map((label) => <th key={label} className="p-2">{label}</th>)}</tr></thead>
                  <tbody className="divide-y divide-[#E7E7E7]">
                    {result.checks.map((check) => (
                      <tr key={check.label}><td className="p-2">{check.label}</td><td className="p-2">{check.expected}</td><td className="p-2">{check.observed}</td>
                        <td className={'p-2 ' + (check.passed ? 'text-[#00845B]' : 'text-[#B42335]')}>{check.passed ? '通过' : '未通过'}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex justify-end"><button type="button" disabled={active.status === 'running'} className={primaryButton} onClick={() => onInspect(active.id)}><ExternalLink className="size-3.5" />查看运行证据</button></div>
          </div>
        </PreviewDialog>
      )}
    </div>
  );
}
