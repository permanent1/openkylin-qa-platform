import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { DefaultsInput, Environment, EnvironmentInput, MemberInput, Permission, Role, Site, SiteInput } from '@openkylin/contracts';
import { PreviewDialog } from '../preview/PreviewAdministration';
import { ApiFailure, errorMessage } from './client';

export const field = 'mt-1 block w-full rounded-sm border border-[#DCDCDC] bg-white px-3 py-2 text-sm outline-none focus:border-[#0052D9] disabled:bg-[#F3F4F7]';
export const primary = 'inline-flex items-center gap-1.5 rounded-sm bg-[#0052D9] px-3 py-2 text-xs font-medium text-white hover:bg-[#266FE8] disabled:cursor-not-allowed disabled:opacity-50';
export const secondary = 'inline-flex items-center gap-1.5 rounded-sm border border-[#DCDCDC] bg-white px-3 py-2 text-xs font-medium hover:bg-[#F7F8FA] disabled:cursor-not-allowed disabled:opacity-50';
export const textAction = 'text-xs font-medium text-[#0052D9] hover:underline disabled:cursor-not-allowed disabled:text-[#8A94A6]';

export const permissionLabels: Record<Permission, string> = {
  'catalog:read': '资产读取', 'run:read': '执行读取', 'site:write': '资产管理', 'environment:write': '环境配置',
  'journey:write': 'DSL 编辑', 'journey:publish': 'DSL 发布', 'run:trigger': '任务触发', 'run:cancel': '任务取消',
  'schedule:write': '定时调度', 'evidence:read': '证据读取', 'baseline:write': '视觉基线审批',
  'gate:write': 'CI 门禁管理', 'token:manage': '服务令牌管理', 'rbac:write': '系统权限配置',
};
export const kinds = { PRODUCTION: '生产', STAGING: '预发', CI_PREVIEW: 'CI 预览', TEST: '测试' } as const;

const defaultFields = [
  { key: 'maxRetries', label: '默认重试次数', min: 0, max: 5, scale: 1, step: 1 },
  { key: 'stepTimeoutMs', label: '默认单步超时（秒）', min: 1, max: 120, scale: 1000, step: 0.001 },
  { key: 'runTimeoutMs', label: '整次运行超时（秒）', min: 1, max: 3600, scale: 1000, step: 0.001 },
  { key: 'maxConcurrent', label: '并发上限', min: 1, max: 16, scale: 1, step: 1 },
  { key: 'rateLimitPerSec', label: '限流（req/s）', min: 1, max: 60, scale: 1, step: 1 },
  { key: 'visualThresholdBps', label: '视觉告警阈值（%）', min: 0, max: 100, scale: 100, step: 0.01 },
] as const;

const stringValue = (form: FormData, name: string) => String(form.get(name) ?? '').trim();
const printMap = (value: Record<string, string>) => Object.entries(value).map(([key, item]) => key + '=' + item).join('\n');

function parseMap(form: FormData, name: string) {
  const result: Record<string, string> = {};
  for (const line of stringValue(form, name).split(/\r?\n/).filter((entry) => entry.trim())) {
    const match = /^\s*([A-Z][A-Z0-9_]{0,63})\s*=\s*(.+?)\s*$/.exec(line);
    if (!match || Object.hasOwn(result, match[1])) throw new Error('每行填写一个唯一的 NAME=value。');
    result[match[1]] = match[2];
  }
  return result;
}

function readDefaults(form: FormData) {
  const result: Partial<DefaultsInput> = {};
  for (const { key, scale } of defaultFields) {
    const value = stringValue(form, key);
    if (value !== '') result[key] = Math.round(Number(value) * scale);
  }
  return result;
}

export function DefaultFields({ values, required = false, disabled = false }: {
  values: Partial<DefaultsInput>; required?: boolean; disabled?: boolean;
}) {
  return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
    {defaultFields.map(({ key, label, scale, min, max, step }) => <label key={key} className="text-xs text-[#4E5969]">
      {label}<input name={key} type="number" min={min} max={max} step={step} required={required} disabled={disabled}
        defaultValue={values[key] === undefined ? '' : values[key] / scale} placeholder={required ? undefined : '沿用全局'}
        className={field} />
    </label>)}
  </div>;
}

function Editor({ title, submitText, children, onClose, save }: {
  title: string; submitText: string; children: ReactNode; onClose: () => void; save: (form: FormData) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await save(new FormData(event.currentTarget));
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return <PreviewDialog title={title} wide onClose={() => { if (!busy) onClose(); }}>
    <form className="space-y-4 p-4 text-sm" onSubmit={submit}>
      <fieldset disabled={busy} className="space-y-4">{children}</fieldset>
      {error && <p role="alert" className="text-[#B42335]">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={secondary} disabled={busy} onClick={onClose}>取消</button>
        <button type="submit" className={primary} disabled={busy}>{busy ? '正在保存…' : submitText}</button>
      </div>
    </form>
  </PreviewDialog>;
}

export function SiteEditor({ site, onClose, save }: { site?: Site; onClose: () => void; save: (input: SiteInput) => Promise<void> }) {
  return <Editor title={site ? '编辑站点资产 · ' + site.name : '新增站点资产'} submitText="保存站点" onClose={onClose} save={(form) => save({
    name: stringValue(form, 'name'), slug: stringValue(form, 'slug'), origin: stringValue(form, 'origin'), owner: stringValue(form, 'owner'),
    facilityKind: stringValue(form, 'facilityKind'), healthPath: stringValue(form, 'healthPath'), enabled: form.has('enabled'),
    slaMs: Number(form.get('slaMs')), rateLimitPerSec: Number(form.get('rateLimitPerSec')), maxConcurrent: Number(form.get('maxConcurrent')),
    allowedReadPaths: [...new Set(stringValue(form, 'allowedReadPaths').split(/\r?\n/).map((line) => line.trim()).filter(Boolean))],
  })}>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>站点名称<input name="name" required maxLength={100} defaultValue={site?.name} className={field} /></label>
      <label>资产标识<input name="slug" required maxLength={64} pattern="[a-z0-9]+(-[a-z0-9]+)*" defaultValue={site?.slug} className={field} /></label>
      <label>站点来源<input name="origin" type="url" required defaultValue={site?.origin ?? ''} placeholder="https://docs.openkylin.top" className={field} /></label>
      <label>责任团队<input name="owner" required maxLength={100} defaultValue={site?.owner} className={field} /></label>
      <label>设施分类<input name="facilityKind" required maxLength={100} defaultValue={site?.facilityKind} className={field} /></label>
      <label>健康检查路径<input name="healthPath" required defaultValue={site?.healthPath ?? '/'} className={field} /></label>
      <label>SLA 阈值（毫秒）<input name="slaMs" type="number" required min={1} max={600000} defaultValue={site?.slaMs ?? 1000} className={field} /></label>
      <label>站点并发上限<input name="maxConcurrent" type="number" required min={1} max={16} defaultValue={site?.maxConcurrent ?? 2} className={field} /></label>
      <label>站点限流（req/s）<input name="rateLimitPerSec" type="number" required min={1} max={60} defaultValue={site?.rateLimitPerSec ?? 5} className={field} /></label>
      <label className="flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={site?.enabled ?? true} className="accent-[#0052D9]" />启用站点</label>
    </div>
    <label className="block">允许的只读路径（每行一条）<textarea name="allowedReadPaths" rows={3} defaultValue={site?.allowedReadPaths.join('\n') ?? '/'} className={field} /></label>
  </Editor>;
}

export function EnvironmentEditor({ environment, sites, onClose, save }: {
  environment?: Environment; sites: Site[]; onClose: () => void; save: (input: EnvironmentInput) => Promise<void>;
}) {
  return <Editor title={environment ? '编辑环境 · ' + environment.name : '新增环境'} submitText="保存环境" onClose={onClose} save={async (form) => {
    await save({
      name: stringValue(form, 'name'), slug: stringValue(form, 'slug'), kind: stringValue(form, 'kind') as EnvironmentInput['kind'],
      timeZone: stringValue(form, 'timeZone'), enabled: form.has('enabled'), domainTemplate: stringValue(form, 'domainTemplate') || null,
      variables: parseMap(form, 'variables'), credentialRefs: parseMap(form, 'credentialRefs'),
      siteOrigins: Object.fromEntries(sites.flatMap(({ id }) => {
        const value = stringValue(form, 'origin-' + id);
        return value ? [[id, value]] : [];
      })),
      defaults: readDefaults(form),
    });
  }}>
    <div className="grid gap-3 sm:grid-cols-2">
      <label>环境名称<input name="name" required maxLength={100} defaultValue={environment?.name} className={field} /></label>
      <label>环境标识<input name="slug" required maxLength={64} pattern="[a-z0-9]+(-[a-z0-9]+)*" defaultValue={environment?.slug} className={field} /></label>
      <label>环境类型<select name="kind" defaultValue={environment?.kind ?? 'TEST'} className={field}>
        {Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>时区<input name="timeZone" required defaultValue={environment?.timeZone ?? 'Asia/Shanghai'} className={field} /></label>
      <label>域名模板<input name="domainTemplate" defaultValue={environment?.domainTemplate ?? ''} placeholder="https://pr-{id}.preview.example.test" className={field} /></label>
      <label className="flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={environment?.enabled ?? true} className="accent-[#0052D9]" />启用环境</label>
    </div>
    <label className="block">环境变量（每行 NAME=value）<textarea name="variables" rows={3} defaultValue={printMap(environment?.variables ?? {})} className={field} /></label>
    <label className="block">凭据引用（每行 NAME=引用）<textarea name="credentialRefs" rows={3} defaultValue={printMap(environment?.credentialRefs ?? {})}
      placeholder="SESSION_REF=env://QA_SESSION" className={field} /></label>
    <details className="rounded-sm border border-[#E7E7E7] p-3">
      <summary className="cursor-pointer text-xs font-medium">具体站点来源</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {sites.map((site) => <label key={site.id}>{site.name}<input type="url" name={'origin-' + site.id}
          defaultValue={environment?.siteOrigins[site.id] ?? ''} className={field} /></label>)}
      </div>
    </details>
    <details className="rounded-sm border border-[#E7E7E7] p-3">
      <summary className="mb-3 cursor-pointer text-xs font-medium">环境执行默认值</summary>
      <DefaultFields values={environment?.defaults ?? {}} />
    </details>
  </Editor>;
}

export function DefaultsEditor({ defaults, canEdit, save, refresh }: {
  defaults: DefaultsInput; canEdit: boolean; save: (input: Partial<DefaultsInput>) => Promise<void>; refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [conflict, setConflict] = useState(false);
  const [success, setSuccess] = useState(false);
  return <form className="space-y-3 rounded-sm border border-[#E7E7E7] p-4" onSubmit={async (event) => {
    event.preventDefault();
    if (!canEdit || busy) return;
    const input = readDefaults(new FormData(event.currentTarget));
    setBusy(true);
    setSuccess(false);
    setConflict(false);
    try {
      await save(input);
      setMessage('全局默认值已保存。');
      setSuccess(true);
    } catch (error) {
      setMessage(errorMessage(error));
      setConflict(error instanceof ApiFailure && error.status === 412);
    } finally {
      setBusy(false);
    }
  }}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="text-sm font-semibold">全局默认执行配置</h3><p className="mt-1 text-xs text-[#5E6D82]">用于后续旅程与执行配置。</p></div>
      <button type="submit" disabled={!canEdit || busy} className={primary}>保存配置</button>
    </div>
    <DefaultFields values={defaults} required disabled={!canEdit || busy} />
    {message && <p role={success ? 'status' : 'alert'} className={success ? 'text-xs text-[#008559]' : 'text-xs text-[#B42335]'}>{message}</p>}
    {conflict && <button type="button" className={secondary} onClick={() => void refresh()}>读取最新配置</button>}
  </form>;
}

export function NewMemberEditor({ roles, onClose, save }: {
  roles: Role[]; onClose: () => void; save: (input: MemberInput) => Promise<void>;
}) {
  return <Editor title="新增成员" submitText="保存成员" onClose={onClose} save={async (form) => {
    const roleIds = form.getAll('role').map(String);
    if (!roleIds.length) throw new Error('请至少选择一个角色。');
    await save({ subject: stringValue(form, 'subject').toLowerCase(), displayName: stringValue(form, 'displayName'), roleIds });
  }}>
    <label className="block">用户名<input name="subject" required maxLength={128}
        pattern={'[A-Za-z0-9][A-Za-z0-9_.@\\-]*'} title="以字母或数字开头，可包含点、下划线、@ 和连字符"
        autoComplete="off" className={field} /></label>
    <label className="block">用户昵称<input name="displayName" required maxLength={100} className={field} /></label>
    <fieldset className="grid gap-2 rounded-sm border border-[#E7E7E7] px-3 py-2 sm:grid-cols-2">
      <legend className="px-1">分配角色</legend>
      {roles.map((role) => <label key={role.id} className="flex items-center gap-2">
        <input type="checkbox" name="role" value={role.id} defaultChecked={role.slug === 'viewer'} className="accent-[#0052D9]" />
        {role.name}
      </label>)}
    </fieldset>
    <p className="text-xs text-[#5E6D82]">保存后，可在「编辑用户」中为本地账号设置密码。</p>
  </Editor>;
}
