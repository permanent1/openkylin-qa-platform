import { useCallback, useEffect, useState } from 'react';
import { permissions as catalogPermissions } from '@openkylin/contracts';
import type { Environment, ExecutionDefaults, Me, Member, MemberPatch, Permission, Role, Site } from '@openkylin/contracts';
import { Edit3, Globe, ListChecks, Plus, RefreshCw, ShieldCheck, Sliders } from 'lucide-react';
import { PageHeader } from '../preview/OpenKylinPreview.jsx';
import { ApiFailure, errorMessage, getAll, getResource, saveResource } from './client';
import { DefaultsEditor, EnvironmentEditor, kinds, NewMemberEditor, permissionLabels, primary, secondary, SiteEditor, textAction } from './Editors';
import { MemberTable } from './MemberTable';
import LiveContributions from '../contributions/LiveContributions';
import { InspectionSwitch } from '../journeys/InspectionUI';
import EnvironmentCard from './EnvironmentCard';
import AuditLog from './AuditLog';

type CatalogRows = { sites: Site; environments: Environment; members: Member; roles: Role };
type Snapshot = { [Key in keyof CatalogRows]: CatalogRows[Key][] } & { defaults: ExecutionDefaults | null };
type EditorTarget =
  | { type: 'site'; value?: Site }
  | { type: 'environment'; value?: Environment }
  | { type: 'member' };

const tableHead = 'bg-[#FAFAFA] border-b border-[#E7E7E7] text-[11px] font-medium text-[#5E6D82]';
const tableCell = 'px-3 py-3';
const panel = '-mt-4 overflow-hidden rounded-b-[4px] border border-t-0 border-[#E7E7E7] bg-white';
const mainRolePermissions: Permission[] = [
  'site:write', 'journey:write', 'journey:publish', 'run:trigger', 'baseline:write', 'gate:write', 'token:manage', 'rbac:write',
];
const additionalRolePermissions = catalogPermissions.filter((permission) => !mainRolePermissions.includes(permission));
const roleOrder = new Map(['administrator', 'qa', 'sig', 'viewer'].map((slug, index) => [slug, index]));

function Enabled({ value }: { value: boolean }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-[3px] px-2 py-0.5 text-xs font-medium ${
    value ? 'bg-[#E3F9E9] text-[#007A53]' : 'bg-[#F3F4F7] text-[#5E6D82]'
  }`}>
    <span className={`size-1.5 rounded-full ${value ? 'bg-[#00A870]' : 'bg-[#8A94A6]'}`} />{value ? '已启用' : '已停用'}
  </span>;
}

function Table({ headings, children, minWidth = 'min-w-[760px]', centerColumns = false }: {
  headings: string[]; children: React.ReactNode; minWidth?: string; centerColumns?: boolean;
}) {
  return <div className="overflow-x-auto">
    <table className={`w-full border-collapse text-left ${minWidth}`}>
      <thead><tr className={tableHead}>{headings.map((heading, index) => <th key={heading} scope="col"
        className={tableCell + (centerColumns && index > 0 ? ' text-center' : '')}>{heading}</th>)}</tr></thead>
      <tbody className="divide-y divide-[#F0F0F0] text-xs">{children}</tbody>
    </table>
  </div>;
}

export default function LiveAssets({ identity, authError, refreshIdentity }: {
  identity: Me; authError: string; refreshIdentity: () => Promise<void>;
}) {
  const [tab, setTab] = useState('sites');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loadError, setLoadError] = useState('');
  const [actionMessage, setActionMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const [pending, setPending] = useState('');
  const [loadCount, setLoadCount] = useState(0);
  const has = (permission: Permission) => identity.permissions.includes(permission);
  const canRead = has('catalog:read');
  const canManage = has('rbac:write');
  const canEditSite = has('site:write') && canRead;
  const canEditEnvironment = has('environment:write') && canRead;

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const [sites, environments, defaults, roles, members] = await Promise.all([
        canRead ? getAll<Site>('/sites', signal) : [],
        canRead ? getAll<Environment>('/environments', signal) : [],
        canRead ? getResource<ExecutionDefaults>('/settings/execution-defaults', signal) : null,
        canManage ? getAll<Role>('/roles', signal) : [],
        canManage ? getAll<Member>('/members', signal) : [],
      ]);
      if (signal?.aborted) return;
      setSnapshot({ sites, environments, defaults, roles, members });
      setLoadCount((count) => count + 1);
      setLoadError('');
    } catch (error) {
      if (signal?.aborted) return;
      setLoadError(errorMessage(error));
      if (error instanceof ApiFailure && [401, 403].includes(error.status)) await refreshIdentity();
    }
  }, [canRead, canManage, refreshIdentity]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function editResource<Key extends keyof CatalogRows>(
    key: Key, input: object, current?: { id: string; revision: number },
  ) {
    try {
      const saved = await saveResource<CatalogRows[Key]>('/' + key + (current ? '/' + current.id : ''), identity.csrfToken, input, current?.revision);
      setSnapshot((previous) => {
        if (!previous) return previous;
        const rows = previous[key];
        return {
          ...previous,
          [key]: current ? rows.map((row) => row.id === saved.id ? saved : row) : [...rows, saved],
        };
      });
      setActionMessage({ error: false, text: '更改已保存。' });
      if (key === 'environments') window.dispatchEvent(new Event('catalog-environment-changed'));
      if (key === 'roles' || key === 'members') await refreshIdentity();
      return saved;
    } catch (error) {
      if (error instanceof ApiFailure && [401, 403].includes(error.status)) await refreshIdentity();
      throw error;
    }
  }
  async function inlineAction(id: string, action: () => Promise<unknown>) {
    if (pending) return;
    setPending(id);
    setActionMessage(null);
    try {
      await action();
    } catch (error) {
      setActionMessage({ error: true, text: errorMessage(error) });
    } finally {
      setPending('');
    }
  }
  const openEditor = (target: EditorTarget) => {
    setActionMessage(null);
    setEditor(target);
  };
  const closeEditor = () => setEditor(null);
  const roles = [...(snapshot?.roles ?? [])].sort((left, right) =>
    (roleOrder.get(left.slug) ?? roleOrder.size) - (roleOrder.get(right.slug) ?? roleOrder.size));
  const members = snapshot?.members ?? [];
  const managers = roles.filter((role) => role.permissions.includes('rbac:write'));
  const enabledAdmins = members.filter((member) => member.enabled && member.localLogin && member.canSignIn
    && managers.some((role) => member.roleIds.includes(role.id)));
  const lastAdmin = enabledAdmins.length === 1 ? enabledAdmins[0] : undefined;

  function permissionTable(columns: Permission[], showDescriptions: boolean) {
    return <Table headings={['角色名称与职责', ...columns.map((permission) => permissionLabels[permission])]} centerColumns>
      {roles.map((role) => <tr key={role.id} className="hover:bg-[#FAFAFA]">
        <td className={tableCell}>
          <strong>{role.name}</strong>
          {showDescriptions && <>
            <span className="ml-2 rounded-sm bg-[#F3F4F7] px-1.5 py-0.5 text-[11px] text-[#6B778A]">
              {members.filter((member) => member.roleIds.includes(role.id)).length} 人
            </span>
            <p className="mt-1 text-[#5E6D82]">{role.description}</p>
          </>}
        </td>
        {columns.map((permission) => {
          const checked = role.permissions.includes(permission);
          const locked = checked && permission === 'rbac:write' && !enabledAdmins.some((member) =>
            managers.some((managerRole) => managerRole.id !== role.id && member.roleIds.includes(managerRole.id)));
          return <td className={tableCell + ' text-center'} key={permission}>
            <input type="checkbox" aria-label={role.name + ' · ' + permissionLabels[permission]} checked={checked}
              title={locked ? '至少保留一个可登录的管理员' : undefined} disabled={locked || Boolean(pending)}
              className="size-4 cursor-pointer accent-[#0052D9] disabled:cursor-not-allowed disabled:opacity-60"
              onChange={(event) => {
                const permissions = event.currentTarget.checked ? [...role.permissions, permission] : role.permissions.filter((item) => item !== permission);
                void inlineAction(role.id, () => editResource('roles', { permissions }, role));
              }} />
          </td>;
        })}
      </tr>)}
    </Table>;
  }
  const tabs = [
    { key: 'sites', label: `社区站点资产 ${snapshot && canRead ? '(' + snapshot.sites.length + ')' : ''}`, icon: Globe },
    { key: 'envs', label: '环境与变量配置', icon: Sliders },
    { key: 'rbac', label: '角色与权限 (RBAC)', icon: ShieldCheck },
    ...(canManage ? [{ key: 'audit', label: '审计记录', icon: ListChecks }] : []),
    ...(canRead ? [{key:'contributions',label:'开源贡献与交付',icon:ListChecks}] : []),
  ];
  const activeTab = tab === 'audit' && !canManage ? 'rbac' : tab;
  const title = tab === 'sites' ? '新增站点资产' : '新增环境';
  const showCatalog = Boolean(snapshot && canRead);
  const refresh = async () => {
    await refreshIdentity();
    await load();
  };

  return <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
    <PageHeader>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-[18px] font-semibold text-[#1D2129]">测试资产、环境与权限管理</h1>
          <p className="mt-0.5 text-xs text-[#5E6D82]">管理社区站点、环境变量与角色权限</p></div>
        <div className="flex items-center gap-2">
          <button type="button" className={secondary} onClick={() => void refresh()} title="重新读取本地数据"><RefreshCw className="size-3.5" />刷新</button>
          {(activeTab === 'sites' || activeTab === 'envs') && <button type="button" className={primary}
            disabled={!showCatalog || Boolean(loadError || authError) || (activeTab === 'sites' ? !canEditSite : !canEditEnvironment)}
            onClick={() => openEditor({ type: activeTab === 'sites' ? 'site' : 'environment' })}><Plus className="size-3.5" />{title}</button>}
        </div>
      </div>
    </PageHeader>

    <div className="flex flex-wrap items-center gap-x-6 rounded-t-[4px] border border-[#E7E7E7] bg-white px-4">
      {tabs.map(({ key, label, icon: Icon }) => <button key={key} type="button" onClick={() => {
        setTab(key);
        setActionMessage(null);
        if (key === 'audit') void load();
      }} className={`flex items-center gap-1.5 border-b-2 py-3 text-xs font-medium ${
        activeTab === key ? 'border-[#0052D9] text-[#0052D9]' : 'border-transparent text-[#5E6D82] hover:text-[#1D2129]'
      }`}><Icon className="size-3.5" />{label}</button>)}
    </div>

    {(!snapshot || loadError || authError) && <div className={panel + ' p-4 text-sm text-[#5E6D82]'}>
      {loadError || authError ? <p role="alert" className="text-[#B42335]">{loadError || authError} <button type="button" className={textAction} onClick={() => void refresh()}>重试</button></p>
        : <p role="status">正在读取本地配置</p>}
    </div>}
    {snapshot && !loadError && !authError && <>
      {activeTab==='contributions'&&canRead&&<LiveContributions identity={identity}/>}
      {activeTab === 'sites' && <div className={panel}>
        {canRead ? <>
          <Table headings={['基础设施名称', '站点来源与健康探针', 'SLA 耗时阈值', '责任团队', '启用状态', '操作']}>
            {snapshot.sites.map((site) => <tr key={site.id} className="hover:bg-[#FAFAFA]">
              <td className={tableCell}><div className="font-medium">{site.name}</div><div className="font-mono text-[11px] text-[#5E6D82]">{site.slug} · {site.facilityKind}</div></td>
              <td className={tableCell + ' font-mono text-[11px]'}>{site.origin ?? '待配置'}<div className="mt-0.5 text-[#5E6D82]">GET {site.healthPath}</div></td>
              <td className={tableCell + ' font-mono'}>&lt; {site.slaMs}ms</td>
              <td className={tableCell}>{site.owner}</td>
              <td className={tableCell}><div className="flex items-center gap-2"><InspectionSwitch checked={site.enabled}
                label={(site.enabled ? '停用 ' : '启用 ') + site.name} disabled={!canEditSite || Boolean(pending)}
                onChange={() => void inlineAction(site.id, () => editResource('sites', { enabled: !site.enabled }, site))} />
                <Enabled value={site.enabled} /></div></td>
              <td className={tableCell}>
                <div className="flex gap-3 whitespace-nowrap">
                  <button type="button" aria-label={'编辑 ' + site.name} className={textAction + ' inline-flex items-center gap-1'}
                    disabled={!canEditSite || Boolean(pending)} onClick={() => openEditor({ type: 'site', value: site })}><Edit3 className="size-3" />编辑</button>
                </div>
              </td>
            </tr>)}
          </Table>
          {!snapshot.sites.length && <p className="p-4 text-sm text-[#5E6D82]">尚未配置站点。</p>}
        </> : <p className="p-4 text-sm text-[#5E6D82]">当前角色无权查看站点资产。</p>}
      </div>}

      {activeTab === 'envs' && <div className={panel + ' space-y-4 p-4'}>
        {canRead ? <>
          {!snapshot.environments.length && <p className="text-sm text-[#5E6D82]">尚未配置环境。</p>}
          <div className={'grid gap-4 ' + (snapshot.environments.length > 1 ? '2xl:grid-cols-2' : '')}>
            {snapshot.environments.map(item => <EnvironmentCard key={item.id} environment={item} sites={snapshot.sites}
              editable={canEditEnvironment} onEdit={() => openEditor({ type: 'environment', value: item })} />)}
          </div>
          {snapshot.defaults && <DefaultsEditor key={loadCount} defaults={snapshot.defaults} canEdit={canEditEnvironment} refresh={refresh}
            save={async (input) => {
              try {
                const saved = await saveResource<ExecutionDefaults>('/settings/execution-defaults', identity.csrfToken, input, snapshot.defaults?.revision);
                setSnapshot((previous) => previous && ({ ...previous, defaults: saved }));
              } catch (error) {
                if (error instanceof ApiFailure && [401, 403].includes(error.status)) await refreshIdentity();
                throw error;
              }
            }} />}
        </> : <p className="text-sm text-[#5E6D82]">当前角色无权查看环境配置。</p>}
      </div>}

      {activeTab === 'rbac' && <div className={panel}>
        {canManage ? <>
          {permissionTable(mainRolePermissions, true)}
          <details className="border-t border-[#E7E7E7]">
            <summary className="cursor-pointer px-4 py-2.5 text-xs font-medium text-[#0052D9]">更多权限</summary>
            {permissionTable(additionalRolePermissions, false)}
          </details>
          <section className="border-t border-[#E7E7E7] p-4">
            <div className="mb-3 flex items-center justify-between gap-3"><h3 className="text-sm font-semibold">成员与角色分配</h3>
              <button type="button" className={primary} onClick={() => openEditor({ type: 'member' })}><Plus className="size-3.5" />新增成员</button></div>
            <MemberTable canManage={canManage} multipleRoles
              members={members.map((member) => ({
                ...member, nickname: member.displayName, username: member.subject,
                passwordState: !member.localLogin ? 'managed' : member.canSignIn ? 'set' : 'unset',
                activationLocked: member.id === lastAdmin?.id,
              }))}
              roles={roles.map((role) => ({ id: role.id, name: role.name, managesMembers: role.permissions.includes('rbac:write') }))}
              save={(member, { nickname, username, ...changes }) => {
                const patch: MemberPatch = { ...changes };
                if (nickname !== undefined) patch.displayName = nickname;
                if (username !== undefined) patch.subject = username;
                return editResource('members', patch, member);
              }} />
          </section>
        </> : <section className="p-4 text-sm">
          <h3 className="font-semibold">当前账号权限</h3>
          <p className="mt-2 text-[#5E6D82]">{identity.permissions.map((permission) => permissionLabels[permission]).join('、') || '暂无权限'}</p>
          <button type="button" disabled className={primary + ' mt-4'}>新增成员</button>
        </section>}
      </div>}

      {activeTab === 'audit' && canManage && <AuditLog members={snapshot.members} />}
    </>}

    {actionMessage && <p role={actionMessage.error ? 'alert' : 'status'} className={`text-xs ${actionMessage.error ? 'text-[#B42335]' : 'text-[#008559]'}`}>{actionMessage.text}</p>}
    {editor?.type === 'site' && canEditSite && <SiteEditor site={editor.value} onClose={closeEditor}
      save={async (input) => { await editResource('sites', input, editor.value); }} />}
    {editor?.type === 'environment' && canEditEnvironment && snapshot && <EnvironmentEditor environment={editor.value} sites={snapshot.sites} onClose={closeEditor}
      save={async (input) => { await editResource('environments', input, editor.value); }} />}
    {editor?.type === 'member' && canManage && <NewMemberEditor roles={roles} onClose={closeEditor}
      save={async (input) => { await editResource('members', input); }} />}
  </div>;
}
