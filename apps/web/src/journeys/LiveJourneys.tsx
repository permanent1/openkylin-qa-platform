import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { dslVersion } from '@openkylin/contracts';
import type { DslValidation, Environment, ExecutionDefaults, Journey, JourneyCreateInput, JourneyDraft, JourneyListEntry,
  JourneyVersion, Me, Site } from '@openkylin/contracts';
import { PageHeader } from '../preview/OpenKylinPreview.jsx';
import { ApiFailure, errorMessage, getAll, getResource, writeResource } from '../catalog/client';
import { primary, textAction } from '../catalog/Editors';
import { PreviewDialog } from '../preview/PreviewAdministration';
import { inspectionDanger } from './InspectionUI';
import { compareJourneyRoles, filterJourneys, JourneyCatalog, panel } from './JourneyCatalog';
import type { PersonaFilter } from './JourneyCatalog';
import { useJourneyPagination } from './JourneyPagination';
import JourneyCreationPage from './JourneyCreationPage';
import JourneyDetails, { readJourneySources } from './JourneyDetails';
import { liveJourneySource, readJourneyForm } from './creationSource';
import { controlledJourney } from './sample';

type EditTarget = { journey: JourneyListEntry; versionId?: string; environmentId?: string };
type Selection = { id: string; preferDraft?: boolean; versionId?: string; environmentId?: string; notice?: string };

export default function LiveJourneys({ identity, onRun, onEvidence }: { identity: Me; onRun: (id: string) => void; onEvidence?: (id: string) => void }) {
  const [journeys, setJourneys] = useState<JourneyListEntry[] | null>(null);
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [selected, setSelected] = useState<Selection>();
  const [persona, setPersona] = useState<PersonaFilter>('全部');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [formPage, setFormPage] = useState<EditTarget | 'create' | null>(null);
  const [reload, setReload] = useState(0);
  const [removing, setRemoving] = useState<JourneyListEntry>();
  const [deleting, setDeleting] = useState(false);
  const mayRead = identity.permissions.includes('catalog:read');
  const mayWrite = mayRead && identity.permissions.includes('journey:write');
  const mayReadRuns = identity.permissions.includes('run:read');
  const details = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!mayRead) return;
    const controller = new AbortController();
    Promise.all([getAll<JourneyListEntry>('/journeys', controller.signal), getAll<Environment>('/environments', controller.signal)])
      .then(([entries, envs]) => {
        if (controller.signal.aborted) return;
        setJourneys(entries.sort(compareJourneyRoles));
        setEnvironments(envs.filter((entry) => entry.enabled && entry.kind !== 'PRODUCTION'));
        setError('');
      }).catch((error) => { if (!controller.signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, [mayRead, mayReadRuns, reload]);

  const visible = journeys ? filterJourneys(journeys, persona, query) : [];
  const pagination = useJourneyPagination(visible.length);
  const current = visible.find((item) => item.id === selected?.id) ?? visible[0];
  const selection = current?.id === selected?.id ? selected : undefined;
  const scrollToDetails = () => requestAnimationFrame(() => details.current?.scrollIntoView({ block: 'start', behavior: 'instant' }));

  function open(id: string, edit: boolean) {
    const journey = visible.find((item) => item.id === id);
    if (!journey) return;
    setSelected((previous) => previous?.id === id ? previous : { id });
    if (edit && mayWrite) setFormPage({ journey, environmentId: selection?.id === id ? selection.environmentId : undefined });
    else scrollToDetails();
  }

  if (formPage && mayWrite) return <LiveJourneyForm initialRole={persona} environments={environments} identity={identity}
    target={formPage === 'create' ? undefined : formPage}
    onClose={() => { setFormPage(null); if (formPage !== 'create') scrollToDetails(); }}
    onSaved={(created, environmentId) => {
      const entries = [...(journeys ?? []), {
        ...created, currentVersion: null, stepCount: null, validationEnvironmentId: null, siteChain: [], latestRun: null,
      }].sort(compareJourneyRoles);
      const role = persona === created.persona ? persona : '全部';
      setJourneys(entries);
      setPersona(role);
      setQuery('');
      pagination.showItem(filterJourneys(entries, role, '').findIndex(({ id }) => id === created.id));
      setSelected({ id: created.id, preferDraft: true, environmentId, notice: '旅程草稿已保存' });
      setFormPage(null);
      scrollToDetails();
    }} onEdited={(journey, environmentId, version) => {
      if (version) {
        setJourneys((previous) => previous?.map((item) => item.id === journey.id ? {
          ...item, currentVersion: version.version, currentVersionId: version.id, revision: item.revision + 1,
          stepCount: version.steps.length, validationEnvironmentId: environmentId,
        } : item) ?? null);
        setReload((value) => value + 1);
      }
      setSelected({ id: journey.id, environmentId, preferDraft: !version, versionId: version?.id,
        notice: version ? '已发布版本 ' + version.version : '编辑草稿已保存' });
      setFormPage(null);
      scrollToDetails();
    }} />;

  return <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
    <PageHeader><div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-[18px] font-semibold">用户旅程与 DSL 工作台</h1><p className="mt-0.5 text-xs text-[#5E6D82]">按社区角色编排跨站只读旅程，校验、发布和试运行版本化 DSL</p></div>
      <button type="button" className={primary} disabled={!mayWrite || !journeys} onClick={() => setFormPage('create')}><Plus className="size-3.5" />新建用户旅程</button>
    </div></PageHeader>
    {!mayRead && <p className={panel + ' p-4 text-sm'}>当前账号无权读取旅程配置。</p>}
    {error && <p role="alert" className={panel + ' p-4 text-sm text-[#B42335]'}>{error} <button className={textAction} onClick={() => setReload((value) => value + 1)}>重试</button></p>}
    {mayRead && !journeys && !error && <p role="status" className={panel + ' p-4 text-sm'}>正在读取旅程</p>}
    {mayRead && journeys && !error && <>
      <JourneyCatalog entries={journeys} visible={visible} persona={persona} setPersona={(role) => {
        setPersona(role); pagination.showItem(0);
      }} query={query} setQuery={(value) => {
        setQuery(value); pagination.showItem(0);
      }} active={current?.id} mayWrite={mayWrite} mayReadRuns={mayReadRuns} open={open} pagination={pagination}
        onDelete={mayWrite && identity.permissions.includes('rbac:write') ? item => { setError(''); setRemoving(item); } : undefined}
        onEvidence={identity.permissions.includes('evidence:read') ? onEvidence : undefined} />
      {current && <div ref={details} className="scroll-mt-24 space-y-2">
        {selection?.notice && <p role="status" className={panel + ' px-4 py-2 text-xs text-[#007A53]'}>{selection.notice}</p>}
        <JourneyDetails key={current.id} journey={current} identity={identity} environments={environments}
          preferDraft={selection?.preferDraft} initialVersionId={selection?.versionId} initialEnvironmentId={selection?.environmentId}
          onEdit={(versionId, environmentId) => {
            setSelected({ id: current.id, versionId, environmentId, preferDraft: !versionId });
            setFormPage({ journey: current, versionId, environmentId });
          }} onRun={onRun} />
      </div>}
    </>}
    {removing && <PreviewDialog title="删除用户旅程" onClose={() => { if (!deleting) setRemoving(undefined); }}>
      <div className="space-y-4 p-4 text-sm"><p>确认删除“{removing.name}”？</p><p className="text-xs text-[#5E6D82]">旅程将移出列表并停止使用，已发布版本及历史证据保留。请先暂停引用它的定时或巡检策略。</p>
        {error && <p role="alert" className="text-[#B42335]">{error}</p>}
        <div className="flex justify-end gap-2"><button disabled={deleting} className={textAction} onClick={() => setRemoving(undefined)}>取消</button>
          <button className={inspectionDanger} disabled={deleting} onClick={async () => { setDeleting(true); setError(''); try {
            await writeResource('/journeys/' + removing.id, { method: 'DELETE', csrf: identity.csrfToken, revision: removing.revision });
            setJourneys(items => items?.filter(item => item.id !== removing.id) ?? null); setRemoving(undefined); setSelected(undefined);
          } catch (e) { setError(errorMessage(e)); } finally { setDeleting(false); } }}>确认删除旅程</button></div>
      </div>
    </PreviewDialog>}
  </div>;
}

function LiveJourneyForm({ initialRole, environments, identity, target, onClose, onSaved, onEdited }: {
  initialRole: PersonaFilter; environments: Environment[]; identity: Me; target?: EditTarget;
  onClose: () => void; onSaved: (journey: Journey, environmentId: string) => void;
  onEdited: (journey: Journey, environmentId: string, version?: JourneyVersion) => void;
}) {
  const [slug] = useState(() => 'journey-' + crypto.randomUUID().slice(0, 8));
  const [catalog, setCatalog] = useState<{ sites: Site[]; defaults: ExecutionDefaults;
    documents: Awaited<ReturnType<typeof readJourneySources>> | null; currentJourney: Journey | null }>();
  const [error, setError] = useState('');
  const journey = target?.journey;
  const csrf = identity.csrfToken;

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    Promise.all([getAll<Site>('/sites', signal), getResource<ExecutionDefaults>('/settings/execution-defaults', signal),
      journey ? readJourneySources(journey.id, true, signal) : null,
      journey ? getResource<Journey>('/journeys/' + journey.id, signal) : null,
    ]).then(([sites, defaults, documents, currentJourney]) => {
      if (!signal.aborted) setCatalog({ sites, defaults, documents, currentJourney });
    }).catch((error) => { if (!signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, [journey]);

  if (journey && !catalog) return <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
    <PageHeader><div className="flex items-center justify-between gap-2"><h1 className="text-[18px] font-semibold">编辑 DSL</h1>
      <button type="button" className={textAction} onClick={onClose}>取消</button></div></PageHeader>
    <p role={error ? 'alert' : 'status'} className={panel + ' p-4 text-sm'}>{error || '正在读取旅程 DSL'}</p>
  </div>;

  const sites = catalog?.sites ?? [];
  const options = [...environments].sort((a, b) => Number(b.slug === 'staging') - Number(a.slug === 'staging')).map((environment) => ({
    id: environment.id, name: environment.name,
    urls: [...new Set(sites.filter((site) => site.enabled && environment.siteOrigins[site.id])
      .sort((a, b) => Number(b.slug === 'fixture-home') - Number(a.slug === 'fixture-home'))
      .flatMap((site) => site.allowedReadPaths.map((path) => new URL(path, environment.siteOrigins[site.id]).href)))],
  }));
  const path = '/journeys/' + journey?.id;
  const versions = catalog?.documents?.versions ?? [];
  const draft = catalog?.documents?.draft;
  const current = versions.find(({ id }) => id === catalog?.currentJourney?.currentVersionId) ?? versions[0];
  const picked = versions.find(({ id }) => id === target?.versionId);
  const savedDraft = draft && (!current || draft.updatedAt > current.publishedAt) ? draft : null;
  const preferredSource = picked ?? (target?.versionId === '' ? draft : savedDraft) ?? current;
  const baseVersionId = preferredSource && 'baseVersionId' in preferredSource ? preferredSource.baseVersionId : (picked ?? current)?.id ?? null;
  const initialEnvironmentId = [target?.environmentId, journey?.validationEnvironmentId, options[0]?.id]
    .find((value) => options.some(({ id }) => id === value)) ?? '';
  const readForm = (source: string, environmentId: string) => journey ? readJourneyForm(source, journey, (reference) => {
    const site = sites.find((site) => site.id === reference || site.slug === reference);
    return site && environments.find(({ id }) => id === environmentId)?.siteOrigins[site.id];
  }) : null;
  const initialSource = journey ? preferredSource ?? { source: controlledJourney(journey), format: 'yaml' as const } : null;
  const currentVersion = current?.version.match(/^(\d+)\.(\d+)\.(\d+)/);
  const nextVersion = currentVersion ? `${currentVersion[1]}.${currentVersion[2]}.${Number(currentVersion[3]) + 1}` : '1.0.0';

  return <JourneyCreationPage initialSlug={journey?.slug ?? slug} initialRole={journey?.persona ?? (initialRole === '全部' ? '开发者' : initialRole)}
    environments={options} loading={!catalog && !error} loadError={error} onCancel={onClose}
    editing={journey && initialSource ? {
      initialForm: readForm(initialSource.source, initialEnvironmentId), initialSource, environmentId: initialEnvironmentId,
      versionLabel: 'version' in initialSource ? 'v' + initialSource.version : '草稿', versionTag: nextVersion, readForm,
      validate: (source, environmentId) => writeResource<DslValidation>(path + '/validate', { method: 'POST', csrf, body: { ...source, environmentId } }),
      publish: identity.permissions.includes('journey:publish') ? async (source, environmentId, version) => {
        const result = await writeResource<JourneyVersion>(path + '/versions', { method: 'POST', csrf, revision: catalog?.currentJourney?.revision ?? journey.revision,
          body: { ...source, version, schemaVersion: dslVersion, validationEnvironmentId: environmentId } });
        onEdited(journey, environmentId, result);
      } : undefined,
    } : undefined}
    renderDsl={(form, environmentId, format) => liveJourneySource(form, environments.find(({ id }) => id === environmentId), sites, catalog?.defaults, format)}
    save={async ({ slug, name, persona }, source, environmentId, format) => {
      if (journey) {
        const body = { source, format, environmentId };
        const validation = await writeResource<DslValidation>(path + '/validate', { method: 'POST', csrf, body });
        if (!validation.valid) throw new ApiFailure(422, '旅程校验失败', validation.diagnostics);
        await writeResource<JourneyDraft>(path + '/draft', { method: 'PUT', csrf, revision: draft?.revision, firstWrite: !draft,
          body: { ...body, baseVersionId } });
        onEdited(journey, environmentId);
      } else {
        const body: JourneyCreateInput = { slug, name, persona, draft: { source, format, environmentId } };
        const created = await writeResource<Journey>('/journeys', { method: 'POST', csrf, body });
        onSaved(created, environmentId);
      }
    }} />;
}
