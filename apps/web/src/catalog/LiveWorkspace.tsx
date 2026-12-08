import { useCallback, useEffect, useRef, useState } from 'react';
import type { Me } from '@openkylin/contracts';
import { AuthScreen } from '../preview/PreviewAuth';
import OpenKylinPreview from '../preview/OpenKylinPreview.jsx';
import { ApiFailure, appBase, errorMessage, getResource, signIn, signOut } from './client';
import LiveAssets from './LiveAssets';
import LiveJourneys from '../journeys/LiveJourneys';
import LiveRuns from '../journeys/LiveRuns';
import LiveEvidence from '../evidence/LiveEvidence';
import LiveDashboard from '../quality/LiveDashboard';
import ActiveEnvironments from './ActiveEnvironments';
import type { TaskView } from '../journeys/taskNavigation';

export default function LiveWorkspace() {
  const [identity, setIdentity] = useState<Me | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [page, setPage] = useState<'dashboard' | 'assets' | 'journeys' | 'tasks' | 'evidence'>('dashboard');
  const [search, setSearch] = useState('');
  const [evidenceRun, setEvidenceRun] = useState<string | null>(null);
  const [taskRun, setTaskRun] = useState<string | null>(null);
  const [taskView, setTaskView] = useState<TaskView>();
  const refreshSequence = useRef(0);

  const refreshIdentity = useCallback(async (signal?: AbortSignal) => {
    const sequence = ++refreshSequence.current;
    try {
      const result = await getResource<Me>('/me', signal);
      if (!signal?.aborted && sequence === refreshSequence.current) {
        setError('');
        setIdentity(result);
      }
    } catch (error) {
      if (signal?.aborted || sequence !== refreshSequence.current) return;
      if (error instanceof ApiFailure && error.status === 401) {
        setIdentity(null);
        setError('');
      } else {
        setError(errorMessage(error));
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refreshIdentity(controller.signal);
    const refreshOnFocus = () => { void refreshIdentity(controller.signal); };
    window.addEventListener('focus', refreshOnFocus);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refreshOnFocus);
    };
  }, [refreshIdentity]);

  if (identity === undefined) return (
    <main className="grid min-h-dvh place-items-center bg-[#F3F4F7] p-6">
      <div className="rounded-sm border border-[#E7E7E7] bg-white p-5 text-sm">
        {error ? <p role="alert">{error}</p> : <p role="status">正在连接本地服务</p>}
        {error && <button className="mt-4 text-[#0052D9]" onClick={() => void refreshIdentity()}>重试</button>}
        <a href={appBase + '?mode=presentation'} className="ml-4 text-[#0052D9]">打开前端演示</a>
      </div>
    </main>
  );

  if (!identity) return <AuthScreen live registrationOpen={false} newUsername="" onSubmit={async (username, password) => {
    try {
      await signIn(username, password);
      const result = await getResource<Me>('/me');
      refreshSequence.current++;
      setIdentity(result);
      setError('');
    } catch (error) {
      return errorMessage(error);
    }
  }} />;

  const openEvidence = (id: string) => { setEvidenceRun(id); setPage('evidence'); };
  const openTask = (id: string) => { setTaskView(undefined); setTaskRun(id); setPage('tasks'); };

  return <OpenKylinPreview
    initialMemberId={identity.id}
    signedInUsername={identity.subject}
    onSignOut={async () => {
      try {
        await signOut(identity.csrfToken);
        refreshSequence.current++;
        setIdentity(null);
        setError('');
      } catch (error) {
        if (error instanceof ApiFailure && error.status === 401) {
          refreshSequence.current++;
          setIdentity(null);
        } else setError(errorMessage(error));
      }
    }}
    live={{
      environmentIndicator: <ActiveEnvironments identity={identity} />,
      member: {
        name: identity.displayName,
        role: identity.permissions.includes('rbac:write') ? '管理员'
          : identity.permissions.some((permission) => permission.endsWith(':write') || permission === 'run:trigger') ? '成员' : '只读访客',
      },
        page, onNavigate: (target: typeof page) => { if (target === 'tasks') setTaskView(undefined); setPage(target); },
        ...(identity.permissions.includes('run:read') ? { onSearch: (value: string) => { setSearch(value); setPage('dashboard'); } } : {}),
        pages: {
          dashboard: <LiveDashboard identity={identity} query={search}
            onRun={identity.permissions.includes('evidence:read') ? openEvidence : openTask}
            onTasks={(view?: TaskView) => { setTaskView(view); setTaskRun(null); setPage('tasks'); }} onJourneys={() => setPage('journeys')} onCreated={openTask} />,
          assets: <LiveAssets identity={identity} authError={error} refreshIdentity={refreshIdentity} />,
          journeys: <LiveJourneys identity={identity} onRun={openTask} onEvidence={openEvidence} />,
          tasks: <LiveRuns identity={identity} selectedRun={taskRun} selectRun={setTaskRun} onEvidence={openEvidence} view={taskView} clearView={() => setTaskView(undefined)} />,
          evidence: <LiveEvidence identity={identity} selectedRun={evidenceRun} selectRun={setEvidenceRun} />,
        },
    }}
  />;
}
