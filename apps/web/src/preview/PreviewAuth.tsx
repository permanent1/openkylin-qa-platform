import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck, UserRound } from 'lucide-react';
import OpenKylinPreview from './OpenKylinPreview.jsx';
import { appBase } from '../catalog/client';
import type { PreviewMember, PreviewMemberPatch } from './PreviewAdministration';

type Account = {
  id: string;
  username: string;
  displayName: string;
  enabled: boolean;
  salt: string;
  verifier: string;
  role: string;
};

type Session = {
  username: string | null;
  accounts: Account[];
};

const sessionKey = 'openkylin.preview.session.v1';
const emptySession: Session = { username: null, accounts: [] };
const validPreviewUsername = /^[a-z0-9_-]{3,32}$/;
const usernameHelp = '用户名须为 3–32 位字母、数字、下划线或连字符。';
const admin = {
  id: 'demo-admin',
  username: 'admin',
  password: '123456',
};

function readSession(): Session {
  try {
    const saved = window.sessionStorage.getItem(sessionKey);
    const parsed = saved ? JSON.parse(saved) as Session : null;
    if (!Array.isArray(parsed?.accounts)) return emptySession;
    return { ...parsed, accounts: parsed.accounts.map((account) => ({
      ...account, id: account.id ?? 'preview-account:' + account.username,
      displayName: account.displayName ?? account.username, enabled: account.enabled ?? true,
    })) };
  } catch {
    return emptySession;
  }
}

async function deriveVerifier(password: string, salt: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const result = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: encoder.encode(salt), iterations: 600_000, hash: 'SHA-256' },
    key,
    256,
  );
  return Array.from(new Uint8Array(result), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function accountMember(account: Account): PreviewMember {
  return { id: account.id, name: account.displayName, username: account.username, role: account.role, enabled: account.enabled };
}

export default function PreviewAuth() {
  const [session, setSession] = useState(readSession);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const registeredAccount = session.accounts.find((account) => account.enabled && account.username === session.username);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(sessionKey, JSON.stringify(session));
    } catch {
      // The current view still works when browser storage is unavailable.
    }
  }, [session]);

  if (session.username === admin.username || registeredAccount) {
    return (
      <OpenKylinPreview
        initialMemberId={registeredAccount?.id ?? admin.id}
        signedInUsername={registeredAccount?.username ?? admin.username}
        registeredMembers={session.accounts.map(accountMember)}
        canSwitchMembers={session.username === admin.username}
        onEditAccount={async (memberId: string, patch: PreviewMemberPatch) => {
          const account = session.accounts.find((item) => item.id === memberId);
          if (!account) return;
          const username = patch.username ?? account.username;
          if (!validPreviewUsername.test(username)) throw new Error(usernameHelp);
          if (username === admin.username || session.accounts.some((item) => item.id !== memberId && item.username === username)) {
            throw new Error('该用户名已被使用。');
          }
          const salt = patch.password ? crypto.randomUUID() : account.salt;
          const verifier = patch.password ? await deriveVerifier(patch.password, salt) : account.verifier;
          const endSession = patch.enabled === false || username !== account.username || Boolean(patch.password);
          setSession((current) => ({
            ...current,
            username: endSession && current.username === account.username ? null : current.username,
            accounts: current.accounts.map((item) => item.id === memberId ? {
              ...item, username, salt, verifier,
              displayName: patch.name ?? item.displayName, role: patch.role ?? item.role, enabled: patch.enabled ?? item.enabled,
            } : item),
          }));
        }}
        onSignOut={() => {
          setNewUsername('');
          setRegistrationOpen(false);
          setSession((current) => ({ ...current, username: null }));
        }}
      />
    );
  }

  async function signIn(username: string, password: string) {
    if (username === admin.username && password === admin.password) {
      setSession((current) => ({ ...current, username }));
      return;
    }

    const account = session.accounts.find((item) => item.enabled && item.username === username);
    if (account && await deriveVerifier(password, account.salt) === account.verifier) {
      setSession((current) => ({ ...current, username }));
      return;
    }
    return '用户名或密码错误，或账号已停用。';
  }

  async function register(username: string, password: string) {
    if (!validPreviewUsername.test(username)) return usernameHelp;
    if (password.length < 6) return '密码至少需要 6 个字符。';
    if (username === admin.username || session.accounts.some((account) => account.username === username)) {
      return '该用户名已被使用。';
    }

    const salt = crypto.randomUUID();
    const verifier = await deriveVerifier(password, salt);
    setSession((current) => ({
      ...current,
      accounts: [...current.accounts, { id: crypto.randomUUID(), username, displayName: username, enabled: true, salt, verifier, role: '只读访客' }],
    }));
    setNewUsername(username);
    setRegistrationOpen(false);
  }

  return (
    <AuthScreen
      key={registrationOpen ? 'register' : 'login'}
      registrationOpen={registrationOpen}
      newUsername={newUsername}
      onChangeMode={() => {
        setNewUsername('');
        setRegistrationOpen(!registrationOpen);
      }}
      onSubmit={registrationOpen ? register : signIn}
    />
  );
}

export function AuthScreen({ registrationOpen, newUsername, onChangeMode, onSubmit, live = false }: {
  registrationOpen: boolean;
  newUsername: string;
  onChangeMode?: () => void;
  onSubmit: (username: string, password: string) => Promise<string | undefined>;
  live?: boolean;
}) {
  const title = registrationOpen ? '注册演示账号' : '登录控制台';
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError('');
    const fields = new FormData(event.currentTarget);
    const username = String(fields.get('username')).trim().toLowerCase();
    const password = String(fields.get('password'));
    if (!username) {
      setError('请输入用户名。');
      return;
    }
    if (registrationOpen && password !== fields.get('confirmation')) {
      setError('两次输入的密码不一致。');
      return;
    }

    setSubmitting(true);
    try {
      setError((await onSubmit(username, password)) ?? '');
    } catch {
      setError('暂时无法完成操作，请在本地预览地址重试。');
    } finally {
      setSubmitting(false);
    }
  }

  const inputStyle = 'h-11 w-full rounded-[4px] border border-[#D9DFE9] bg-white pl-10 text-sm text-[#1D2129] outline-none placeholder:text-[#64748B] focus:border-[#0052D9] focus:ring-2 focus:ring-[#D4E3FC]';

  return (
    <div className="flex min-h-dvh flex-col bg-[#F3F4F7] font-sans text-[#1D2129] antialiased">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-[#2C3242] bg-[#1E222D] px-4 text-white sm:px-6">
        <span className="grid size-6 place-items-center rounded-[3px] bg-[#0052D9]">
          <ShieldCheck aria-hidden="true" className="size-4" />
        </span>
        <span className="text-sm font-semibold">openKylin 质量观测台</span>
        <span className="ml-auto rounded-[3px] border border-[#3B4254] bg-[#2C3242] px-2 py-0.5 text-[11px] text-[#DCE2EC]">{live ? '正式版' : '演示版'}</span>
      </header>

      <main className="grid flex-1 place-items-center px-4 py-7 sm:px-6 sm:py-12">
        <div className="grid w-full max-w-[920px] overflow-hidden rounded-lg border border-[#E0E4EB] bg-white shadow-[0_16px_48px_rgba(32,52,82,0.08)] md:min-h-[550px] md:grid-cols-[1fr_1.08fr]">
          <aside aria-label="平台简介" className="relative hidden overflow-hidden bg-[#063C96] bg-[linear-gradient(155deg,#0D52BD_0%,#0B3986_65%,#142453_100%)] p-10 text-white md:flex md:flex-col md:justify-center lg:p-12">
            <div aria-hidden="true" className="pointer-events-none absolute -bottom-38 -right-36 size-[410px] rounded-full border border-white/20 shadow-[0_0_0_42px_rgba(255,255,255,0.06),0_0_0_85px_rgba(255,255,255,0.04)]" />
            <div className="relative">
              <div className="mb-7 grid size-12 place-items-center rounded-lg border border-white/30 bg-white/10">
                <ShieldCheck aria-hidden="true" className="size-6" />
              </div>
              <p className="text-[30px] leading-[1.35] font-semibold tracking-tight lg:text-[34px]">社区基础设施<br />质量观测台</p>
              <p className="mt-4 text-sm leading-6 text-[#DBEAFE]">管理跨站巡检、CI 质量门禁与执行证据。</p>
            </div>
          </aside>

          <section aria-labelledby="preview-auth-title" className="mx-auto flex w-full max-w-[458px] flex-col justify-center px-5 py-7 sm:px-10 sm:py-10">
            <h1 id="preview-auth-title" className="text-2xl font-semibold tracking-tight">{title}</h1>
            <p className="mt-2 text-sm leading-6 text-[#5E6D82]">
              {live ? '使用已初始化的本地账号管理测试资产与环境。'
                : registrationOpen ? '新账号默认拥有只读权限，可查看看板与执行证据。' : '使用演示账号访问质量巡检与执行证据。'}
            </p>

            {!registrationOpen && !live && (
              <p role="status" className="mt-5 rounded-[4px] border border-[#DCE7FA] bg-[#F2F6FF] px-3 py-2.5 text-xs leading-5 text-[#23467E]">
                {newUsername ? '演示账号已创建，请使用新密码登录。' : (
                  <>管理员演示账号 <code>admin</code><span className="mx-2" aria-hidden="true">·</span>密码 <code>123456</code></>
                )}
              </p>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="preview-auth-username" className="mb-1.5 block text-sm font-medium">用户名</label>
                <div className="relative">
                  <UserRound aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-[#5E6D82]" />
                  <input id="preview-auth-username" name="username" required maxLength={32} autoComplete="username" autoCapitalize="none" spellCheck={false}
                    defaultValue={registrationOpen ? '' : newUsername || admin.username} placeholder="请输入用户名" className={`${inputStyle} pr-3`} />
                </div>
              </div>
              <div>
                <label htmlFor="preview-auth-password" className="mb-1.5 block text-sm font-medium">密码</label>
                <div className="relative">
                  <LockKeyhole aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-[#5E6D82]" />
                  <input id="preview-auth-password" name="password" required maxLength={128}
                    autoComplete={registrationOpen ? 'new-password' : 'current-password'} type={passwordVisible ? 'text' : 'password'}
                    defaultValue={registrationOpen || newUsername || live ? '' : admin.password}
                    placeholder={registrationOpen ? '至少 6 个字符' : '请输入密码'} className={`${inputStyle} pr-11`} />
                  <button type="button" onClick={() => setPasswordVisible(!passwordVisible)} aria-label={passwordVisible ? '隐藏密码' : '显示密码'}
                    className="absolute inset-y-1 right-1 grid w-9 place-items-center rounded-[3px] text-[#5E6D82] hover:bg-[#F2F6FF] hover:text-[#0052D9]">
                    {passwordVisible ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
                  </button>
                </div>
              </div>
              {registrationOpen && (
                <div>
                  <label htmlFor="preview-auth-confirmation" className="mb-1.5 block text-sm font-medium">确认密码</label>
                  <div className="relative">
                    <LockKeyhole aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-[#5E6D82]" />
                    <input id="preview-auth-confirmation" name="confirmation" required maxLength={128} autoComplete="new-password"
                      type={passwordVisible ? 'text' : 'password'} placeholder="请再次输入密码" className={`${inputStyle} pr-3`} />
                  </div>
                </div>
              )}
              {error && <p role="alert" className="rounded-[4px] border border-[#F6CDD1] bg-[#FFF2F2] px-3 py-2 text-sm text-[#B42335]">{error}</p>}
              <button type="submit" disabled={submitting} className="flex h-11 w-full items-center justify-center gap-2 rounded-[4px] bg-[#0052D9] px-4 text-sm font-semibold text-white hover:bg-[#0044B8] disabled:opacity-60">
                {submitting ? '处理中…' : registrationOpen ? '创建演示账号' : '登录'}
                <ArrowRight aria-hidden="true" className="size-4" />
              </button>
            </form>

            <div className="mt-6 flex flex-wrap justify-center gap-x-2 gap-y-1 border-t border-[#E7EBF1] pt-4 text-sm text-[#5E6D82]">
              {live ? <a href={appBase + '?mode=presentation'} className="font-medium text-[#0052D9] hover:underline">打开前端演示</a> : (
                <>
                  <span>{registrationOpen ? '已有账号？' : '还没有账号？'}</span>
                  <button type="button" onClick={onChangeMode} disabled={submitting} className="font-medium text-[#0052D9] hover:underline disabled:opacity-60">
                    {registrationOpen ? '返回登录' : '注册演示账号'}
                  </button>
                </>
              )}
            </div>
            {!live && !registrationOpen && <a href={appBase} className="mt-3 self-center text-xs text-[#0052D9] hover:underline">进入正式版</a>}
          </section>
        </div>
      </main>
    </div>
  );
}
