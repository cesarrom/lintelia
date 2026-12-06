import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useBlocker } from 'react-router';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, CheckCircle2, Clock, Code2, Download, FileUp, Info, Loader2, Network, PanelRightClose, PanelRightOpen, Redo2, Save, Send, Undo2, Workflow, X } from 'lucide-react';
import { checkModel, conductProblems, DecisionError, evaluateModel, importDmn, topDecisions, type DecisionModel, type Problem } from '@repo/dmn';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { formatRelative } from '@/components/app/page';
import { useAuth } from '@/lib/auth/AuthContext';
import { apiErrorDetails, apiErrorMessage, useApiMutation } from '@/lib/services/api';
import { useAxios } from '@/lib/services/axios';
import { cn } from '@/lib/utils';
import { rename, scopeOf, update } from '../model';
import type { DecisionDetail, Selection } from '../types';
import { Diagram, type DiagramProps } from './Diagram';
import { typeOptions } from './DecisionTable';
import { LogicEditor } from './Logic';
import { Properties } from './Properties';
import { ReviewPanel } from './ReviewPanel';
import { ShapeIcon } from './shapes';
import { TryPanel, type Tried } from './TryPanel';
import { useModel } from './useModel';
import { useDmnDownload, VersionsPanel } from './VersionsPanel';
import { XmlView } from './XmlView';

const API_BASE_URL = import.meta.env.VITE_FILES_API_BASE_URL as string;
const DRD = 'drd';
const XML = 'xml';

/**
 * The decision modeler: the requirements diagram, the tables and expressions of its decisions, the DMN file, with the
 * properties, tests, checks, versions and approval of the model beside them. Checked as it is edited, by the engine that
 * will run it. Used as a page, and over the workflow editor (`onClose`).
 */
export function Modeler({ detail, onClose, onSaved }: { detail: DecisionDetail; onClose?: () => void; onSaved?: (model: DecisionModel) => void }) {
  const { key } = detail;
  const { hasPermission } = useAuth();
  const { axios } = useAxios();
  const queryClient = useQueryClient();
  const download = useDmnDownload();
  const canManage = hasPermission('decisions:manage');
  const canSubmit = hasPermission('decisions:publish');

  const edit = useModel(detail.model);
  const draft = edit.model;
  const [saved, setSaved] = useState<DecisionModel>(detail.model);
  const dirty = draft !== saved;
  const [version, setVersion] = useState<{ number: number; model: DecisionModel } | null>(null);
  const model = version?.model ?? draft;
  const readOnly = !canManage || !!version;
  const [selection, setSelection] = useState<Selection>({ kind: 'model', id: '' });
  const [open, setOpen] = useState<string[]>([]);
  const [view, setView] = useState<string>(DRD);
  const [panel, setPanel] = useState(true);
  const [tab, setTab] = useState(detail.review?.canApprove ? 'review' : 'properties');
  const [values, setValues] = useState<Record<string, unknown>>(() => structuredClone(detail.model.tests[0]?.inputs ?? {}));
  const [submitting, setSubmitting] = useState(false);
  const [note, setNote] = useState('');
  const [refused, setRefused] = useState<string[]>([]);

  const onChange = useCallback((next: DecisionModel, mergeKey?: string) => { if (!readOnly) edit.change(next, mergeKey); }, [readOnly, edit]);

  // The same engine as the server's, in the page: checked and tried at every change.
  // Large models take a moment to check: then only when the typing pauses.
  const [checked, setChecked] = useState(model);
  const took = useRef(0);
  useEffect(() => {
    const timer = setTimeout(() => setChecked(model), took.current < 25 ? 0 : Math.min(600, 150 + took.current));
    return () => clearTimeout(timer);
  }, [model]);
  const check = useMemo(() => {
    const started = performance.now();
    const c = checkModel(checked);
    const problems = [...c.problems, ...conductProblems(c.compiled)];
    took.current = performance.now() - started;
    return { ...c, problems, publishable: !problems.some((p) => p.severity === 'error') };
  }, [checked]);
  const deferredValues = useDeferredValue(values);
  const tried = useMemo<Tried | null>(() => {
    try {
      const all = check.compiled.model.decisions.map((d) => d.name);
      const e = evaluateModel(check.compiled, deferredValues, { decisions: all });
      const tops = new Set(topDecisions(check.compiled).map((id) => check.compiled.decisions.get(id)!.name));
      return { results: Object.fromEntries(Object.entries(e.results).filter(([n]) => tops.has(n))), trace: e.trace, warnings: e.warnings, error: null };
    } catch (e) {
      if (!(e instanceof DecisionError) || e.code === 'invalid_model') return null;
      return { results: null, trace: [], warnings: [], error: { code: e.code, message: e.message } };
    }
  }, [check.compiled, deferredValues]);
  const resultsByDecision = useMemo(() => (tried?.results ? Object.fromEntries(tried.trace.map((t) => [t.decision, t.result])) : null), [tried]);
  const matched = useMemo(() => {
    const map = new Map<string, Set<number>>();
    for (const t of tried?.trace ?? []) for (const x of t.tables) map.set(x.table, new Set(x.matched.map((m) => m.rule)));
    return map;
  }, [tried]);
  const errors = check.problems.filter((p) => p.severity === 'error');
  const warnings = check.problems.filter((p) => p.severity === 'warning');
  const types = typeOptions(check.compiled.types.names);

  const openLogic = useCallback((id: string) => {
    const kind = model.decisions.some((d) => d.id === id) ? 'decision' : model.knowledge.some((k) => k.id === id) ? 'knowledge' : null;
    if (!kind) return;
    setOpen((o) => (o.includes(id) ? o : [...o, id]));
    setView(id);
    setSelection({ kind, id });
  }, [model]);
  const goTo = (id: string | undefined) => {
    if (!id || id === 'model') { setSelection({ kind: 'model', id: '' }); setTab('properties'); return; }
    if (model.decisions.some((d) => d.id === id) || model.knowledge.some((k) => k.id === id)) { openLogic(id); return; }
    setView(DRD);
    setSelection({ kind: model.inputs.some((d) => d.id === id) ? 'input' : 'source', id });
    setTab('properties');
  };
  const onDiagramSelect = useCallback((s: Selection) => { setSelection(s); if (s.id) setTab((t) => (t === 'try' ? t : 'properties')); }, []);
  // What was opened may have been deleted, or undone.
  const element = model.decisions.find((d) => d.id === view) ?? model.knowledge.find((k) => k.id === view);
  useEffect(() => { if (view !== DRD && view !== XML && !element) setView(DRD); }, [view, element]);

  const save = useApiMutation<DecisionModel, DecisionDetail>(({ axios: a, url }, m) => a.put(url(`/decisions/${key}`), { model: m }), [['decisions', 'list'], ['decisions', 'catalog']]);
  const onSave = useCallback(async (): Promise<boolean> => {
    if (!dirty) return true;
    try { await save.mutateAsync(draft); setSaved(draft); onSaved?.(draft); return true; } catch (e) { toast.error([apiErrorMessage(e), ...apiErrorDetails(e)].join(': ')); return false; }
  }, [dirty, draft, save, onSaved]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); void onSave().then((ok) => ok && toast.success('Draft saved')); }
      if (k === 'z' && !readOnly) { e.preventDefault(); if (e.shiftKey) edit.redo(); else edit.undo(); }
      if (k === 'y' && !readOnly) { e.preventDefault(); edit.redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSave, edit, readOnly]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Leaving the page with edits not saved: asked, not lost.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !readOnly && !onClose && currentLocation.pathname !== nextLocation.pathname);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['decisions'] });
  const submit = useApiMutation<string, { review: { id: string } }>(({ axios: a, url }, n) => a.post(url(`/decisions/${key}/publish`), { note: n }), [['decisions']]);
  const onSubmit = async () => {
    setRefused([]);
    if (!(await onSave())) return;
    try {
      await submit.mutateAsync(note);
      toast.success('Submitted for approval', { description: 'Whoever may approve it was told by e-mail.' });
      setSubmitting(false);
      setNote('');
      setTab('review');
      setPanel(true);
    } catch (e) {
      const details = apiErrorDetails(e);
      setRefused(details.length ? details : [apiErrorMessage(e)]);
    }
  };
  const onView = async (number: number | null) => {
    if (number === null) { setVersion(null); return; }
    try { const { data } = await axios.get(`${API_BASE_URL}/decisions/${key}/versions/${number}`); setVersion({ number, model: data.model }); setView(DRD); } catch (e) { toast.error(apiErrorMessage(e)); }
  };
  const onRestore = async (number: number) => {
    try { const { data } = await axios.post(`${API_BASE_URL}/decisions/${key}/versions/${number}/restore`); edit.change(data.model); setSaved(data.model); setVersion(null); toast.success(`The draft is version ${number} again`); void refresh(); } catch (e) { toast.error(apiErrorMessage(e)); }
  };
  const importFile = async (file: File) => {
    try { const { model: next, warnings: notes } = importDmn(await file.text()); onChange(next); setView(DRD); if (notes.length) toast.warning('Imported with warnings', { description: notes.join('\n') }); else toast.success('Imported: save to keep it'); } catch (e) { toast.error((e as Error).message); }
  };
  const review = detail.review;
  // Behind a table the diagram waits: it is drawn again when it is shown.
  const live: DiagramProps = { model, selection, problems: check.problems, results: resultsByDecision, onSelect: onDiagramSelect, onOpen: openLogic, onChange, readOnly, active: view === DRD };
  const shown = useRef(live);
  if (view === DRD || !shown.current) shown.current = live;
  const diagram = useMemo(() => (view === DRD ? live : { ...shown.current, active: false }), // eslint-disable-next-line react-hooks/exhaustive-deps
    view === DRD ? [live.model, selection, check.problems, resultsByDecision, onDiagramSelect, openLogic, onChange, readOnly, view] : [view]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-background" data-testid="decision-editor">
      <header className="flex flex-wrap items-center gap-2 border-b bg-card/60 px-3 py-2">
        {onClose ? <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Back to the workflow" onClick={() => void (dirty && !readOnly ? onSave().then((ok) => ok && onClose()) : onClose())}><ArrowLeft className="h-4 w-4" /></Button>
          : <Button asChild variant="ghost" size="icon" className="h-8 w-8"><Link to="/app/decisions" aria-label="Back to decisions"><ArrowLeft className="h-4 w-4" /></Link></Button>}
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-[15px] font-semibold leading-tight">
            <span className="truncate">{model.name}</span>
            {version ? <Badge variant="secondary">Version {version.number}, read only</Badge> : detail.activeVersion ? <Badge data-testid="active-version">v{detail.activeVersion}</Badge> : <Badge variant="secondary">Draft</Badge>}
            {review && !version && <button type="button" onClick={() => { setTab('review'); setPanel(true); }}><Badge variant="outline" className="border-warning/50 bg-warning/10" data-testid="review-badge"><Clock className="mr-1 h-3 w-3" />Waiting for approval</Badge></button>}
          </h1>
          <p className="truncate text-[11.5px] text-muted-foreground"><code>{key}</code> · {dirty ? 'not saved yet' : `saved ${formatRelative(detail.updatedAt)}`}{!version && detail.activeVersion && (detail.changed || dirty) ? ' · draft has changes' : ''}
            {detail.usage.length > 0 && !onClose && <> · used by {detail.usage.map((u, i) => <span key={u.id}>{i > 0 && ', '}<Link className="underline-offset-2 hover:underline" to={`/app/workflows/${u.id}`}>{u.name}</Link></span>)}</>}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          {!readOnly && <>
            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!edit.canUndo} onClick={edit.undo}><Undo2 className="h-4 w-4" /></Button>
            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!edit.canRedo} onClick={edit.redo}><Redo2 className="h-4 w-4" /></Button>
          </>}
          <button type="button" onClick={() => { setTab('problems'); setPanel(true); }} data-testid="check-status" data-publishable={check.publishable} className={cn('flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium', errors.length ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'border-success/40 bg-success/10 text-foreground')}>
            {errors.length ? <AlertTriangle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5 text-success" />}
            {errors.length ? `${errors.length} to fix` : 'Ready'}{warnings.length > 0 && <span className="font-normal text-muted-foreground">· {warnings.length} warning{warnings.length === 1 ? '' : 's'}</span>}
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline" size="sm">File</Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => void onSave().then((ok) => { if (ok) void download(key, version?.number); })}><Download className="mr-2 h-3.5 w-3.5" />Download DMN</DropdownMenuItem>
              {!readOnly && <DropdownMenuItem onSelect={() => document.getElementById('dmn-import')?.click()}><FileUp className="mr-2 h-3.5 w-3.5" />Replace by a DMN file</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
          <input id="dmn-import" type="file" accept=".dmn,.xml" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
          {version ? <Button size="sm" onClick={() => setVersion(null)}>Back to the draft</Button> : (
            <>
              {canManage && <Button variant="outline" size="sm" disabled={!dirty || save.isPending} onClick={() => void onSave()} data-testid="save-draft">{save.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}Save</Button>}
              {canSubmit && <Button size="sm" disabled={!check.publishable || checked !== model || !!review} title={review ? 'A submission is waiting for approval' : 'A second person approves it'} onClick={() => { setRefused([]); setSubmitting(true); }} data-testid="publish-decision"><Send className="mr-1.5 h-3.5 w-3.5" />Submit</Button>}
              {onClose && <Button size="sm" variant={canSubmit ? 'outline' : 'default'} data-testid="modeler-done" onClick={() => void onSave().then((ok) => ok && onClose())}><Workflow className="mr-1.5 h-3.5 w-3.5" />Back to the workflow</Button>}
            </>
          )}
          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={panel ? 'Hide the panel' : 'Show the panel'} onClick={() => setPanel(!panel)}>{panel ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}</Button>
        </div>
      </header>

      <div className={cn('grid min-h-0 flex-1', panel ? 'grid-cols-[minmax(0,1fr)_340px]' : 'grid-cols-[minmax(0,1fr)]')}>
        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="relative min-h-0 flex-1">
            <div className={cn('absolute inset-0', view !== DRD && 'invisible')}>
              <Diagram {...diagram} />
            </div>
            {element && (
              <div className="absolute inset-0 overflow-auto bg-background p-5" data-testid="logic-view">
                <LogicHead model={model} id={element.id} types={types} readOnly={readOnly} onChange={onChange} onBack={() => setView(DRD)} />
                <LogicEditor
                  key={element.id} logic={element.logic}
                  onChange={(logic, mergeKey) => onChange(update(model, (m) => { (m.decisions.find((d) => d.id === element.id) ?? m.knowledge.find((k) => k.id === element.id)!).logic = logic; }), mergeKey)}
                  ctx={{ model, names: scopeOf(model, element), types, problems: check.problems.filter((p) => p.element === element.id), analyses: check.tables.filter((t) => t.element === element.id), matched, label: `"${element.name}"`, traceLabel: element.name, readOnly }}
                />
                {check.problems.some((p) => p.element === element.id && p.severity === 'error' && !['gap', 'overlap'].includes(p.code)) && (
                  <ul className="mt-3 max-w-5xl space-y-1 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                    {check.problems.filter((p) => p.element === element.id && p.severity === 'error' && !['gap', 'overlap'].includes(p.code)).map((p, i) => <li key={i}>{p.message}</li>)}
                  </ul>
                )}
              </div>
            )}
            {view === XML && <div className="absolute inset-0 bg-background"><XmlView model={model} onChange={onChange} readOnly={readOnly} /></div>}
          </div>
          <nav className="flex shrink-0 items-stretch overflow-x-auto border-t bg-muted/40 text-[12.5px]" aria-label="Views" role="tablist">
            <ViewTab on={view === DRD} onClick={() => { setView(DRD); }} icon={<Network className="h-3.5 w-3.5" />} testId="view-drd">Diagram</ViewTab>
            {open.map((id) => {
              const e = model.decisions.find((d) => d.id === id) ?? model.knowledge.find((k) => k.id === id);
              return e && (
                <ViewTab key={id} on={view === id} onClick={() => openLogic(id)} icon={<ShapeIcon kind={'parameters' in e ? 'knowledge' : 'decision'} className="h-4 w-4" />} testId="view-logic" onClose={() => { setOpen((o) => o.filter((x) => x !== id)); if (view === id) setView(DRD); }}
                  mark={check.problems.some((p) => p.element === id && p.severity === 'error')}>{e.name}</ViewTab>
              );
            })}
            <ViewTab on={view === XML} onClick={() => setView(XML)} icon={<Code2 className="h-3.5 w-3.5" />} testId="view-xml">XML</ViewTab>
          </nav>
        </div>

        {panel && (
          <aside className="min-h-0 overflow-y-auto border-l bg-card/40 p-4">
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList className="mb-4 grid w-full grid-cols-5 text-xs">
                <TabsTrigger value="properties" className="px-1 text-xs">Properties</TabsTrigger>
                <TabsTrigger value="try" className="px-1 text-xs">Test</TabsTrigger>
                <TabsTrigger value="problems" className="px-1 text-xs">Checks{errors.length > 0 && <span className="ml-1 rounded-full bg-destructive px-1 text-[10px] text-destructive-foreground">{errors.length}</span>}</TabsTrigger>
                <TabsTrigger value="versions" className="px-1 text-xs">Versions</TabsTrigger>
                <TabsTrigger value="review" className="px-1 text-xs">Approval{review && <span className="ml-1 h-1.5 w-1.5 rounded-full bg-warning" />}</TabsTrigger>
              </TabsList>
              <TabsContent value="properties"><Properties model={model} selection={selection} types={types} problems={check.problems} onChange={onChange} onSelect={(s) => { setSelection(s); }} readOnly={readOnly} /></TabsContent>
              <TabsContent value="try"><TryPanel model={model} values={values} onValues={setValues} tried={tried} tests={check.tests} onChange={onChange} onSelectDecision={openLogic} readOnly={readOnly} /></TabsContent>
              <TabsContent value="problems"><Problems problems={check.problems} tables={check.tables.length} tests={check.tests} onGo={goTo} /></TabsContent>
              <TabsContent value="versions"><VersionsPanel modelKey={key} versions={detail.versions} viewing={version?.number ?? null} onView={(n) => void onView(n)} onRestore={(n) => void onRestore(n)} canManage={canManage} /></TabsContent>
              <TabsContent value="review"><ReviewPanel modelKey={key} onSelect={goTo} onDecided={() => void refresh()} /></TabsContent>
            </Tabs>
          </aside>
        )}
      </div>

      <Dialog open={blocker.state === 'blocked'} onOpenChange={(o) => { if (!o) blocker.reset?.(); }}>
        <DialogContent data-testid="unsaved">
          <DialogHeader><DialogTitle>Keep your changes?</DialogTitle><DialogDescription>The draft was edited since it was last saved.</DialogDescription></DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => blocker.proceed?.()}>Leave without saving</Button>
            <Button variant="outline" onClick={() => blocker.reset?.()}>Stay</Button>
            <Button onClick={() => void onSave().then((ok) => { if (ok) blocker.proceed?.(); else blocker.reset?.(); })}>Save and leave</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={submitting} onOpenChange={setSubmitting}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Submit version {(detail.versions[0]?.version ?? 0) + 1} for approval</DialogTitle>
            <DialogDescription>Somebody else, who did not edit it, reads what changed and approves exactly this. Then cases that start decide with it; cases already open keep the version they started with.</DialogDescription>
          </DialogHeader>
          <Textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed, and who asked for it (part of the record)" aria-label="Note" />
          {warnings.length > 0 && <p className="text-xs text-muted-foreground">{warnings.length} warning{warnings.length === 1 ? '' : 's'} the approver will read.</p>}
          {refused.length > 0 && <Alert variant="destructive" data-testid="publish-errors"><AlertTitle>It cannot be submitted</AlertTitle><AlertDescription><ul className="list-disc pl-4">{refused.map((r) => <li key={r}>{r}</li>)}</ul></AlertDescription></Alert>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSubmitting(false)}>Cancel</Button>
            <Button onClick={() => void onSubmit()} disabled={submit.isPending} data-testid="confirm-publish">{submit.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Submit for approval</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ViewTab({ on, onClick, icon, children, onClose, testId, mark }: { on: boolean; onClick: () => void; icon: ReactNode; children: ReactNode; onClose?: () => void; testId: string; mark?: boolean }) {
  return (
    <div className={cn('flex shrink-0 items-center border-r', on ? '-mt-px border-t-2 border-t-primary bg-background font-medium' : 'text-muted-foreground hover:bg-background/60')}>
      <button type="button" role="tab" aria-selected={on} data-testid={testId} onClick={onClick} className="flex h-8 items-center gap-1.5 px-3">{icon}{children}{mark && <span className="h-1.5 w-1.5 rounded-full bg-destructive" />}</button>
      {onClose && <button type="button" aria-label="Close" onClick={onClose} className="mr-1.5 rounded p-0.5 hover:bg-foreground/10"><X className="h-3 w-3" /></button>}
    </div>
  );
}

/** Above a table or an expression: back to the diagram, the decision's name, question and type. */
function LogicHead({ model, id, types, readOnly, onChange, onBack }: { model: DecisionModel; id: string; types: string[]; readOnly: boolean; onChange: (m: DecisionModel, key?: string) => void; onBack: () => void }) {
  const decision = model.decisions.find((d) => d.id === id);
  const knowledge = model.knowledge.find((k) => k.id === id);
  const element = (decision ?? knowledge)!;
  const [name, setName] = useState(element.name);
  useEffect(() => setName(element.name), [element.name]);
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-b pb-3">
      <Button variant="outline" size="sm" onClick={onBack} data-testid="view-drd-button"><Network className="mr-1.5 h-3.5 w-3.5" />View DRD</Button>
      <div className="min-w-0 flex-1">
        <input value={name} readOnly={readOnly} aria-label="Decision name" data-testid="element-title" onChange={(e) => setName(e.target.value)} onBlur={() => { if (name.trim() && name.trim() !== element.name) onChange(rename(model, id, name.trim())); else setName(element.name); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          className="w-full bg-transparent text-[17px] font-semibold outline-none focus:underline" />
        {decision && <input value={decision.question ?? ''} readOnly={readOnly} aria-label="Question" placeholder={readOnly ? '' : 'What question does it answer?'} onChange={(e) => onChange(update(model, (m) => { m.decisions.find((d) => d.id === id)!.question = e.target.value || undefined; }), `question:${id}`)} className="w-full bg-transparent text-xs text-muted-foreground outline-none" />}
        {knowledge && <p className="text-xs text-muted-foreground">function({knowledge.parameters.map((p) => `${p.name}${p.type ? `: ${p.type}` : ''}`).join(', ')})</p>}
      </div>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">Result type
        <select aria-label="Result type" disabled={readOnly} value={element.type ?? ''} onChange={(e) => onChange(update(model, (m) => { const x = m.decisions.find((d) => d.id === id) ?? m.knowledge.find((k) => k.id === id)!; x.type = e.target.value || undefined; }))} className="h-8 rounded-md border border-input bg-background px-2 text-[13px] text-foreground"><option value="">any</option>{types.map((t) => <option key={t}>{t}</option>)}</select>
      </label>
    </div>
  );
}

function Problems({ problems, tables, tests, onGo }: { problems: Problem[]; tables: number; tests: Array<{ passed: boolean }>; onGo: (id?: string) => void }) {
  const order = { error: 0, warning: 1, info: 2 };
  const list = [...problems].sort((a, b) => order[a.severity] - order[b.severity]);
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{tables} table{tables === 1 ? '' : 's'} analyzed for gaps and overlaps · {tests.filter((t) => t.passed).length} of {tests.length} examples pass · checked against the conduct rules of its use</p>
      {!list.length && <p className="flex items-center gap-2 text-[13px]"><CheckCircle2 className="h-4 w-4 text-success" />Nothing to fix</p>}
      <ul className="space-y-1.5">
        {list.map((p, i) => {
          const Icon = p.severity === 'info' ? Info : AlertTriangle;
          return <li key={i}><button type="button" data-testid="problem" data-severity={p.severity} data-code={p.code} onClick={() => onGo(p.element)} className="flex w-full items-start gap-2 rounded-md p-1.5 text-left text-xs leading-5 hover:bg-muted"><Icon className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', p.severity === 'error' ? 'text-destructive' : p.severity === 'warning' ? 'text-warning' : 'text-muted-foreground')} />{p.message}</button></li>;
        })}
      </ul>
    </div>
  );
}
