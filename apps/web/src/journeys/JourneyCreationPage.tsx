import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import { journeyPersonas } from '@openkylin/contracts';
import type { DslDiagnostic, DslSource, DslValidation } from '@openkylin/contracts';
import { PageHeader } from '../preview/OpenKylinPreview.jsx';
import { ApiFailure, errorMessage } from '../catalog/client';
import { field, primary, secondary } from '../catalog/Editors';
import { parseHttpUrl } from '../preview/preview-dsl';
import { createStep } from './creationSource';
import type { JourneyForm, StepAction, StepDraft } from './creationSource';

const panel = 'min-w-0 rounded-[4px] border border-[#E7E7E7] bg-white';
const label = 'block min-w-0 text-sm font-medium text-[#4E5969]';
const codeField = field + ' font-mono';
const actions: { label: string; options: [StepAction, string][] }[] = [
  { label: '页面导航', options: [['goto', '打开网页'], ['clickNavigation', '点击链接并导航']] },
  { label: '内容断言', options: [['assertVisible', '断言可见元素'], ['assertText', '断言元素文本'], ['assertTitle', '断言网页标题'], ['assertUrl', '断言页面路径']] },
];
const nextStepNumber = (steps: StepDraft[]) => Math.max(1, ...steps.map(({ id }) => Number(/^step-(\d+)$/.exec(id)?.[1]) || 0)) + 1;
type EnvironmentOption = { id: string; name: string; urls: string[] };
type EditOptions = {
  initialForm: JourneyForm | null; initialSource: DslSource; environmentId?: string;
  versionLabel?: string; versionTag?: string;
  readForm: (source: string, environmentId: string) => JourneyForm | null;
  validate?: (source: DslSource, environmentId: string) => Promise<DslValidation>;
  publish?: (source: DslSource, environmentId: string, version: string) => Promise<void>;
};
type Props = {
  initialSlug: string; initialRole: string; initialUrl?: string; environments?: EnvironmentOption[];
  loading?: boolean; loadError?: string; onCancel: () => void;
  editing?: EditOptions;
  renderDsl: (form: JourneyForm, environmentId: string, format: DslSource['format']) => { source: string; problem?: string };
  save: (form: JourneyForm, source: string, environmentId: string, format: DslSource['format']) => void | Promise<void>;
};

export default function JourneyCreationPage({ initialSlug, initialRole, initialUrl = '', environments, loading, loadError,
  onCancel, renderDsl, save, editing }: Props) {
  const [name, setName] = useState(editing?.initialForm?.name ?? '');
  const [slug, setSlug] = useState(initialSlug);
  const [persona, setPersona] = useState(initialRole);
  const [chosenEnvironment, setEnvironment] = useState(editing?.environmentId ?? '');
  const [enteredStart, setStart] = useState<string>();
  const [steps, setSteps] = useState(editing?.initialForm?.steps ?? [createStep(1, 'goto', '打开起始站点')]);
  const [original, setOriginal] = useState(editing?.initialForm?.original);
  const [sourceSnapshot, setSourceSnapshot] = useState(editing?.initialSource.source);
  const [raw, setRaw] = useState(() => editing && !editing.initialForm ? editing.initialSource.source : undefined);
  const [format, setFormat] = useState<DslSource['format']>(editing?.initialSource.format ?? 'yaml');
  const [version, setVersion] = useState(editing?.versionTag ?? '1.0.0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [diagnostics, setDiagnostics] = useState<DslDiagnostic[]>([]);
  const nextId = useRef(nextStepNumber(steps));
  const formRef = useRef<HTMLFormElement>(null);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const urlsId = useId();
  const environment = environments?.find(({ id }) => id === chosenEnvironment) ?? environments?.[0];
  const urls = environment?.urls ?? [];
  const environmentId = environment?.id ?? '';
  const startUrl = editing ? steps[0].url : enteredStart ?? (initialUrl || urls[0] || '');
  const form = { name: name.trim(), slug: slug.trim(), persona, original,
    steps: [{ ...steps[0], url: startUrl }, ...steps.slice(1)] };
  const generated = renderDsl(form, environmentId, format);
  const source = raw ?? sourceSnapshot ?? generated.source;
  const title = editing ? '编辑 DSL' : '新建用户旅程';
  const unavailable = busy || loading || Boolean(loadError) || Boolean(environments && !environmentId);

  useEffect(() => { formRef.current?.closest('main')?.scrollTo({ top: 0 }); }, []);

  function updateStep(id: string, changes: Partial<StepDraft>) {
    setSourceSnapshot(undefined);
    setSteps((current) => current.map((step) => step.id === id ? { ...step, ...changes } : step));
  }

  function clearFeedback() { setError(''); setDiagnostics([]); setStatus(''); }

  function showForm() {
    const next = editing?.readForm(source, environmentId);
    if (!next) { setError('当前源码暂无法转换为步骤表单，请检查 DSL 或继续使用源码编辑。'); return; }
    clearFeedback();
    setOriginal(next.original);
    setSteps(next.steps);
    setSourceSnapshot(source);
    nextId.current = Math.max(nextId.current, nextStepNumber(next.steps));
    setRaw(undefined);
  }

  function focusLine(line: number) {
    if (raw === undefined) setRaw(source);
    requestAnimationFrame(() => {
      const input = sourceRef.current;
      if (!input) return;
      const lines = input.value.split('\n');
      const offset = lines.slice(0, line - 1).reduce((total, text) => total + text.length + 1, 0);
      input.focus({ preventScroll: true });
      input.setSelectionRange(offset, offset + (lines[line - 1]?.length ?? 0));
      input.scrollTop = Math.max(0, (line - 1) * 24 - input.clientHeight / 3);
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (unavailable) return;
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') ?? 'save';
    clearFeedback();
    const invalidStep = form.steps.findIndex((step) => !step.name.trim() ||
      (['goto', 'clickNavigation'].includes(step.action) && !parseHttpUrl(step.url)));
    if (raw === undefined && sourceSnapshot === undefined && (!form.name || invalidStep >= 0 || generated.problem)) {
      setError(!form.name ? '请输入旅程名称。' : invalidStep >= 0 ? `请检查步骤 ${invalidStep + 1} 的名称和 URL。` : generated.problem!);
      return;
    }
    setBusy(true);
    setError('');
    try {
      if (action === 'validate' && editing?.validate) {
        const result = await editing.validate({ source, format }, environmentId);
        if (result.valid) setStatus(`校验通过 · ${result.compiledSummary.stepCount} 个节点`);
        else { setError('旅程校验失败'); setDiagnostics(result.diagnostics); }
      } else if (action === 'publish' && editing?.publish) {
        if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) { setError('请输入有效的发布版本号，例如 1.0.0。'); return; }
        await editing.publish({ source, format }, environmentId, version);
      } else await save(form, source, environmentId, format);
    }
    catch (error) {
      setError(errorMessage(error));
      if (error instanceof ApiFailure && Array.isArray(error.details)) setDiagnostics(error.details as DslDiagnostic[]);
    } finally { setBusy(false); }
  }

  return <form ref={formRef} onSubmit={(event) => void submit(event)} onChange={clearFeedback}
    className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
    <PageHeader>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-xs text-[#5E6D82]">用户旅程与 DSL / {title}</p>
          <h1 className="mt-1 text-[18px] font-semibold">{title}</h1></div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondary} onClick={onCancel} disabled={busy}>取消</button>
          {editing?.validate && <button type="submit" value="validate" className={secondary} disabled={unavailable}>校验 DSL</button>}
          {editing?.publish && <button type="submit" value="publish" className={secondary} disabled={unavailable}>发布新版本</button>}
          <button type="submit" value="save" className={primary} disabled={unavailable || (!editing && Boolean(environments && !urls.length))}>
            <Save className="size-3.5" aria-hidden="true" />{busy ? '处理中…' : editing && environments ? '保存编辑草稿' : '保存旅程'}
          </button>
        </div>
      </div>
    </PageHeader>
    {(error || loadError) && <div role="alert" className="rounded-sm border border-[#F6C5CA] bg-[#FFF0ED] p-3 text-sm text-[#B42335]">
      <p>{error || loadError}</p>
      {diagnostics.length > 0 && <section aria-label="DSL 校验诊断" className="mt-1 space-y-1 text-xs">{diagnostics.map((issue, index) =>
        <button key={index} type="button" className="block text-left hover:underline" onClick={() => focusLine(issue.line)}>第 {issue.line} 行 · {issue.message}</button>)}</section>}
    </div>}
    {status && <p role="status" className="rounded-sm border border-[#D7F1E3] bg-[#EFFAF5] p-3 text-sm text-[#007A53]">{status}</p>}
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <section className={panel + ' space-y-4 p-4'}>
          <h2 className="text-sm font-semibold">旅程信息</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={label}>旅程名称<input required maxLength={100} readOnly={Boolean(editing)} className={field} value={name}
              placeholder="例如：社区首页到文档中心" onChange={(event) => setName(event.target.value)} /></label>
            <label className={label}>用户角色<select disabled={Boolean(editing)} className={field} value={persona} onChange={(event) => setPersona(event.target.value)}>
              {!journeyPersonas.some((role) => role === persona) && <option>{persona}</option>}
              {journeyPersonas.map((role) => <option key={role}>{role}</option>)}
            </select></label>
            {environments && <>
              <label className={label}>旅程标识<input required maxLength={64} readOnly={Boolean(editing)} pattern="[a-z0-9]+(-[a-z0-9]+)*" className={codeField}
                value={slug} onChange={(event) => setSlug(event.target.value)} /></label>
              <label className={label}>校验环境<select required className={field} value={environmentId} onChange={(event) => {
                setEnvironment(event.target.value);
                if (!editing) setStart(undefined);
              }}>
                {!environments.length && <option value="">{loading ? '正在读取环境' : '暂无可用环境'}</option>}
                {environments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select></label>
            </>}
            {editing?.publish && <label className={label}>发布版本号<input value={version} className={codeField} maxLength={40}
              onChange={(event) => setVersion(event.target.value)} /></label>}
          </div>
          {raw === undefined && steps[0].action === 'goto' && <label className={label}>起始站点 URL<input type="url" required maxLength={500} list={environments ? urlsId : undefined}
            value={startUrl} className={codeField} placeholder="https://openkylin.top/" onChange={(event) => {
              if (editing) updateStep(steps[0].id, { url: event.target.value });
              else setStart(event.target.value);
            }} /></label>}
          {environments && <datalist id={urlsId}>{urls.map((url) => <option key={url} value={url} />)}</datalist>}
          {environments && !loading && !loadError && !urls.length && <p className="text-xs text-[#B42335]">当前环境暂无已启用的站点，请在资产管理中配置。</p>}
        </section>
        {raw === undefined && <section className={panel + ' space-y-3 p-4'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">只读步骤（{steps.length}）</h2>
            <button type="button" className={secondary + ' text-[#0052D9]'} disabled={steps.length >= 40} onClick={() => {
              const step = createStep(nextId.current++, 'assertVisible');
              setSourceSnapshot(undefined);
              setSteps((current) => [...current, step]);
              clearFeedback();
            }}><Plus className="size-3.5" aria-hidden="true" />添加步骤</button>
          </div>
          {steps.map((step, index) => <fieldset key={step.id} className="min-w-0 space-y-3 rounded-sm border border-[#E7E7E7] bg-[#FAFAFA] p-3">
            <legend className="px-1 text-xs font-semibold text-[#4E5969]">步骤 {index + 1}</legend>
            {index === 0 && step.action === 'goto' ? <p className="text-xs text-[#5E6D82]">打开上方配置的起始站点</p> :
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs font-medium text-[#4E5969]">步骤类型
                  <select className={field + ' !mt-0 !w-auto !py-1.5'} value={step.action}
                    onChange={(event) => updateStep(step.id, { action: event.target.value as StepAction })}>
                    {actions.map(({ label, options }) => <optgroup label={label} key={label}>
                      {options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                    </optgroup>)}
                    {!environments && <optgroup label="检测规则"><option value="verifyLinks">检查链接</option></optgroup>}
                    {step.customFields !== undefined && <option value="custom">{String(step.original?.action ?? '原有动作')}</option>}
                  </select>
                </label>
                {index > 0 && <button type="button" aria-label={`移除步骤 ${index + 1}`} className="inline-flex items-center gap-1 rounded-sm px-2 py-1 text-xs text-[#B42335] hover:bg-[#FFF0ED]"
                  onClick={() => { setSourceSnapshot(undefined); setSteps((current) => current.filter(({ id }) => id !== step.id)); clearFeedback(); }}>
                  <Trash2 className="size-3.5" aria-hidden="true" />移除</button>}
              </div>}
            <label className={label}>步骤名称<input required maxLength={100} className={field} value={step.name}
              onChange={(event) => updateStep(step.id, { name: event.target.value })} /></label>
            {(index > 0 || step.action !== 'goto') && <>
              {(step.action === 'goto' || step.action === 'clickNavigation') && <label className={label}>目标 URL
                <input type="url" required maxLength={500} list={environments ? urlsId : undefined} className={codeField} value={step.url}
                  placeholder="https://docs.openkylin.top/" onChange={(event) => updateStep(step.id, { url: event.target.value })} />
              </label>}
              {step.action === 'custom' && <label className={label}>步骤参数（YAML）<textarea rows={5} className={codeField}
                value={step.customFields} onChange={(event) => updateStep(step.id, { customFields: event.target.value })} /></label>}
              {step.action !== 'goto' && step.action !== 'assertUrl' && step.action !== 'assertTitle' && step.action !== 'custom' && (step.locatorJson !== undefined ?
                <label className={label}>定位器（JSON）<input required className={codeField} value={step.locatorJson}
                  onChange={(event) => updateStep(step.id, { locatorJson: event.target.value })} /></label> : <label className={label}>CSS 选择器
                <input required maxLength={500} className={codeField} value={step.css} placeholder="例如：main"
                  onChange={(event) => updateStep(step.id, { css: event.target.value })} />
              </label>)}
              {(step.action === 'assertText' || step.action === 'assertTitle') && <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
                <label className={label}>{step.action === 'assertTitle' ? '预期标题' : '预期文本'}<input required maxLength={500} className={field} value={step.expectedText}
                  onChange={(event) => updateStep(step.id, { expectedText: event.target.value })} /></label>
                <label className={label}>匹配方式<select className={field} value={step.match}
                  onChange={(event) => updateStep(step.id, { match: event.target.value === 'equals' ? 'equals' : 'contains' })}>
                  <option value="contains">包含文本</option><option value="equals">完全匹配</option>
                </select></label>
              </div>}
              {step.action === 'assertUrl' && <label className={label}>预期路径前缀<input required maxLength={240} className={codeField}
                value={step.expectedPath} onChange={(event) => updateStep(step.id, { expectedPath: event.target.value })} /></label>}
            </>}
          </fieldset>)}
        </section>}
      </fieldset>
      <section className={panel + ' overflow-hidden xl:sticky xl:top-21'}>
        <div className="flex flex-wrap items-center justify-between gap-2 p-4">
          <h2 className="text-sm font-semibold">{raw === undefined ? `${format.toUpperCase()} DSL 预览` : 'DSL 源码编辑'}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <span className="max-w-full break-all font-mono text-xs text-[#5E6D82]">{slug} · {editing?.versionLabel ?? (environments ? '草稿' : 'v1.0.0')}</span>
            {editing && <button type="button" className={secondary} disabled={busy} onClick={() => {
              if (raw === undefined) setRaw(source);
              else showForm();
            }}>{raw === undefined ? '编辑源码' : '返回步骤表单'}</button>}
            {editing && raw !== undefined && <label className={secondary}>导入 DSL<input type="file" className="sr-only" accept=".yaml,.yml,.json"
              disabled={busy} onChange={async (event) => {
                const input = event.currentTarget;
                const file = input.files?.[0];
                input.value = '';
                if (!file) return;
                if (file.size > 65536) { setError('请选择不超过 64 KiB 的 DSL 文件。'); return; }
                const content = await file.text();
                clearFeedback();
                setFormat(environments && file.name.toLowerCase().endsWith('.json') ? 'json' : 'yaml');
                setRaw(content);
              }} /></label>}
          </div>
        </div>
        <textarea ref={sourceRef} aria-label={raw === undefined ? '实时生成的 YAML DSL' : 'DSL 源码'} readOnly={raw === undefined || busy} spellCheck={false} wrap="off" value={source}
          onChange={(event) => setRaw(event.target.value)}
          className="block h-[min(36rem,65vh)] min-h-64 w-full resize-y bg-[#1B1F2A] p-4 font-mono text-xs leading-6 text-[#DCE4F0]" />
      </section>
    </div>
  </form>;
}
