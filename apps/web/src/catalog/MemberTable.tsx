import { useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronDown } from 'lucide-react';

type MemberRow = {
  id: string; nickname: string; username: string; passwordState: 'set' | 'unset' | 'managed' | 'none';
  enabled: boolean; roleIds: string[]; revision?: number; currentLabel?: string; locked?: boolean; activationLocked?: boolean;
};
type RoleOption = { id: string; name: string; managesMembers?: boolean };
type MemberValues = Pick<MemberRow, 'nickname' | 'username' | 'roleIds'> & { password: string };

const inputClass = 'h-8 w-full rounded-sm border border-[#DCDCDC] bg-white px-2 text-xs outline-none focus-visible:border-[#0052D9] disabled:cursor-not-allowed disabled:border-[#E7E7E7] disabled:bg-[#F5F6F8] disabled:text-[#6B778A]';
const buttonClass = 'inline-flex h-8 items-center justify-center rounded-sm border px-2.5 text-xs font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50';
const outline = buttonClass + ' border-[#DCDCDC] bg-white text-[#384559] hover:bg-[#F7F8FA]';
const blue = buttonClass + ' border-[#0052D9] bg-[#0052D9] text-white hover:bg-[#266FE8]';
const cell = 'px-3 py-2.5';
const fields = ['用户昵称', '用户名', '密码', '启用状态', '启用 / 停用', '角色', '操作'];
const passwords = { set: '••••••••', unset: '未设置', managed: '由身份提供方管理', none: '—' };

export function MemberTable<T extends MemberRow>({ members, roles, canManage, multipleRoles = false, save }: {
  members: T[]; roles: RoleOption[]; canManage: boolean; multipleRoles?: boolean;
  save: (member: T, changes: Partial<MemberValues> & { enabled?: boolean }) => Promise<{ revision: number } | void>;
}) {
  const [editing, setEditing] = useState<{ member: T; values: MemberValues } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [switchError, setSwitchError] = useState<{ id: string; message: string }>();

  function start(member: T) {
    setError('');
    setSwitchError(undefined);
    setEditing({ member, values: {
      nickname: member.nickname, username: member.username, password: '', roleIds: member.roleIds,
    } });
  }

  function update(values: Partial<MemberValues>) {
    setEditing((current) => current && { ...current, values: { ...current.values, ...values } });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || busy || !canManage) return;
    const { member, values } = editing;
    const nickname = values.nickname.trim();
    if (!nickname || !values.roleIds.length) {
      setError(!nickname ? '请填写用户昵称。' : '请至少选择一个角色。');
      return;
    }
    const username = values.username.trim().toLowerCase();
    const changes: Partial<MemberValues> = {};
    if (nickname !== member.nickname) changes.nickname = nickname;
    if ((member.passwordState === 'set' || member.passwordState === 'unset') && username !== member.username) changes.username = username;
    if (values.password) changes.password = values.password;
    if (values.roleIds.length !== member.roleIds.length || values.roleIds.some((id) => !member.roleIds.includes(id))) changes.roleIds = values.roleIds;
    setError('');
    setBusy(true);
    try {
      if (Object.keys(changes).length) await save(member, changes);
      setEditing(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : '无法保存用户信息。');
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(member: T) {
    if (busy || !canManage || member.locked || member.activationLocked) return;
    setSwitchError(undefined);
    setBusy(true);
    try {
      const saved = await save(member, { enabled: !member.enabled });
      if (saved) setEditing((current) => current?.member.id === member.id && current.member.revision === member.revision
        ? { ...current, member: { ...current.member, revision: saved.revision } } : current);
    } catch (error) {
      setSwitchError({ id: member.id, message: error instanceof Error ? error.message : '无法更新启用状态。' });
    } finally {
      setBusy(false);
    }
  }

  return <div className="overflow-x-auto rounded-sm border border-[#E7E7E7]">
    <table aria-label="成员与角色分配" className="w-full min-w-[880px] table-fixed border-collapse text-left text-xs">
      <colgroup><col className="w-[17%]" /><col className="w-[16%]" /><col className="w-[16%]" /><col className="w-[9%]" />
        <col className="w-[10%]" /><col className="w-[16%]" /><col className="w-[16%]" /></colgroup>
      <thead className="border-b border-[#E7E7E7] bg-[#F8F8F8] text-[#5E6D82]">
        <tr>{fields.map((label, index) => <th scope="col" className={cell + (index >= 3 && index <= 4 ? ' text-center' : index === 6 ? ' text-right' : '')}
          key={label}>{label}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-[#E7E7E7]">
        {members.map((member) => {
          const active = canManage && editing?.member.id === member.id ? editing : null;
          const values = active?.values ?? member;
          const editable = Boolean(active) && !busy;
          const canEditLogin = member.passwordState === 'set' || member.passwordState === 'unset';
          const form = 'edit-member-' + member.id;
          const roleNames = roles.filter(({ id }) => values.roleIds.includes(id)).map(({ name }) => name).join('、');
          const adminRoles = roles.filter(({ id, managesMembers }) => managesMembers && values.roleIds.includes(id));
          const rowError = switchError?.id === member.id ? switchError.message : active ? error : '';
          return <EditableMemberRow key={member.id} error={rowError} active={Boolean(active)}>
            <td className={cell}><input className={inputClass} aria-label="用户昵称" autoComplete="off" form={form}
              value={values.nickname} onChange={(event) => update({ nickname: event.target.value })} maxLength={100} required disabled={!editable} />
              {member.currentLabel && <span className="mt-1 block text-[11px] text-[#0052D9]">{member.currentLabel}</span>}
            </td>
            <td className={cell}><input className={inputClass + ' font-mono'} aria-label="用户名" autoComplete="off" form={form}
              value={values.username} placeholder="—" onChange={(event) => update({ username: event.target.value })} maxLength={128}
              pattern={'[A-Za-z0-9][A-Za-z0-9_.@\\-]*'} title="以字母或数字开头，可包含点、下划线、@ 和连字符"
              required disabled={!editable || !canEditLogin} /></td>
            <td className={cell}><input className={inputClass} aria-label="密码" autoComplete="new-password" form={form} type="password"
              value={active?.values.password ?? ''} onChange={(event) => update({ password: event.target.value })}
              placeholder={active && canEditLogin ? member.passwordState === 'set' ? '留空保留原密码' : '输入新密码' : passwords[member.passwordState]}
              minLength={6} maxLength={128} pattern={'.*\\S.*'} disabled={!editable || !canEditLogin} /></td>
            <td className={cell + ' text-center'}>
              <span className={'inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm px-2 py-0.5 ' +
                (member.enabled ? 'bg-[#E3F9E9] text-[#007A53]' : 'bg-[#F3F4F7] text-[#5E6D82]')}>
                <span aria-hidden="true" className={'size-1.5 rounded-full ' + (member.enabled ? 'bg-[#00A870]' : 'bg-[#8A94A6]')} />
                {member.enabled ? '已启用' : '已停用'}
              </span>
            </td>
            <td className={cell + ' text-center'}>
              <button type="button" role="switch" aria-label={'启用 ' + member.nickname} aria-checked={member.enabled}
                title={member.activationLocked ? '至少保留一个可登录的管理员' : undefined}
                className={'relative inline-flex h-5 w-9 items-center rounded-full p-0.5 focus-visible:outline-offset-2 disabled:cursor-not-allowed ' +
                  (member.enabled ? 'bg-[#0052D9] disabled:bg-[#AAB2BF]' : 'bg-[#9AA5B8] disabled:bg-[#D4D8E0]')}
                disabled={!canManage || busy || member.locked || member.activationLocked} onClick={() => void toggleEnabled(member)}>
                <span aria-hidden="true" className={'size-4 rounded-full bg-white transition-transform ' + (member.enabled ? 'translate-x-4' : '')} />
              </button>
            </td>
            <td className={cell}>
              {multipleRoles ? active && !busy ? <details className="group">
                <summary aria-label="角色" title={roleNames} className={inputClass + ' flex cursor-pointer list-none items-center justify-between gap-1 [&::-webkit-details-marker]:hidden'}>
                  <span className="truncate">{roleNames || '请选择角色'}</span><ChevronDown aria-hidden="true" className="size-3 shrink-0 group-open:rotate-180" />
                </summary>
                <fieldset className="mt-1 grid gap-1 rounded-sm border border-[#E7E7E7] bg-white px-2 py-1.5">
                  <legend className="sr-only">分配角色</legend>
                  {roles.map((role) => {
                    const checked = values.roleIds.includes(role.id);
                    const locked = member.activationLocked && checked && adminRoles.length === 1 && adminRoles[0].id === role.id;
                    return <label key={role.id} className="flex items-start gap-1.5 has-disabled:text-[#8A94A6]">
                      <input type="checkbox" className="mt-0.5 accent-[#0052D9]" checked={checked} disabled={locked}
                        onChange={() => update({ roleIds: checked ? values.roleIds.filter((id) => id !== role.id) : [...values.roleIds, role.id] })} />
                      {role.name}
                    </label>;
                  })}
                </fieldset>
              </details> : <button type="button" disabled aria-label="角色" title={roleNames}
                className={inputClass + ' flex items-center justify-between gap-1 text-left'}>
                <span className="truncate">{roleNames || '—'}</span><ChevronDown aria-hidden="true" className="size-3 shrink-0" />
              </button> : <select aria-label="角色" className={inputClass} value={values.roleIds[0] ?? ''} disabled={!editable}
                onChange={(event) => update({ roleIds: [event.target.value] })}>
                {roles.map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}
              </select>}
            </td>
            <td className={cell + ' text-right'}>
              {active ? <form id={form} className="flex flex-wrap justify-end gap-1.5" onSubmit={submit}>
                <button className={outline} type="button" disabled={busy} onClick={() => { setEditing(null); setError(''); }}>取消</button>
                <button className={blue} type="submit" disabled={busy}>{busy ? '保存中…' : '确认修改'}</button>
              </form> : <button type="button" className={outline} disabled={!canManage || busy || Boolean(editing) || member.locked}
                aria-label={'编辑用户 ' + member.nickname} onClick={() => start(member)}>编辑用户</button>}
            </td>
          </EditableMemberRow>;
        })}
        {!members.length && <tr><td colSpan={fields.length} className="p-4 text-center text-[#5E6D82]">暂无成员</td></tr>}
      </tbody>
    </table>
  </div>;
}

function EditableMemberRow({ active, error, children }: { active: boolean; error: string; children: React.ReactNode }) {
  return <>
    <tr className={active ? 'bg-[#F2F6FF] align-top' : 'bg-white'}>{children}</tr>
    {error && <tr className="bg-[#F2F6FF]"><td colSpan={fields.length} className="px-3 pb-3 text-[#B42335]" role="alert">{error}</td></tr>}
  </>;
}
