import { useState } from 'react';
import { Plus, Table2, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { DECISION_USES } from '@repo/dmn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/lib/auth/AuthContext';
import { apiErrorMessage, useApiMutation, useApiQuery } from '@/lib/services/api';
import { USE_LABEL } from '../../../decisions/modeler/Properties';
import type { CatalogModel } from '../../../decisions/types';
import { feelType, matchInputs, outcomesOf, spaced } from './decision-step';

type Config = { model?: string; decisions?: string[]; inputs?: Record<string, unknown>; version?: string | number; branchOn?: string; outcomes?: Array<{ key: string; label?: string }> };

/** Configuration of a decision step: the model, its inputs mapped from the case, and what to branch on. */
export function DecisionStepForm({ config, onChange, inputs: workflowInputs, onOpen }: {
  config: Record<string, unknown>; onChange: (config: Record<string, unknown>) => void; inputs: Array<{ name: string; type?: string }>;
  /** Open the modeler on a model. */
  onOpen: (key: string) => void;
}) {
  const caseInputs = workflowInputs.map((i) => i.name);
  const { hasPermission } = useAuth();
  const [creating, setCreating] = useState(false);
  const { data: models = [], isLoading } = useApiQuery<CatalogModel[]>(['decisions', 'catalog', 'drafts'], '/decisions/catalog?drafts=1');
  const c = config as Config;
  const model = models.find((m) => m.key === c.model);
  const set = (change: Partial<Config>) => { const next = { ...c, ...change } as Record<string, unknown>; for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]; onChange(next); };
  const taken = new Set(model ? (c.decisions?.length ? c.decisions : model.decisions.filter((d) => d.top).map((d) => d.name)) : []);
  const needed = new Set(model?.decisions.filter((d) => taken.has(d.name)).flatMap((d) => d.inputs) ?? []);
  const options = model ? outcomesOf(model) : [];
  const chosen = options.find((o) => o.path === c.branchOn);
  const mapAll = () => model && set({ inputs: matchInputs(model, caseInputs, needed, c.inputs) });
  // The model was edited since: its answers are no longer those the step branches on.
  const stale = chosen?.values && JSON.stringify(chosen.values) !== JSON.stringify((c.outcomes ?? []).map((o) => o.key));

  return (
    <div className="space-y-4" data-testid="decision-step-form">
      <div className="space-y-1">
        <Label htmlFor="decision-model">Decision model *</Label>
        <select id="decision-model" value={c.model ?? ''} onChange={(e) => onChange({ ...(e.target.value ? { model: e.target.value } : {}), version: c.version ?? 'case', inputs: {} })} className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
          <option value="">—</option>{models.map((m) => <option key={m.key} value={m.key}>{m.name} ({m.version ? `v${m.version}` : 'draft, not published'})</option>)}{c.model && !model && !isLoading && <option value={c.model}>{c.model} (missing)</option>}
        </select>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {model && <Button type="button" size="sm" variant="outline" data-testid="open-modeler" onClick={() => onOpen(model.key)}><Table2 className="mr-1.5 h-3.5 w-3.5" />Open in the modeler</Button>}
          {hasPermission('decisions:manage') && <Button type="button" size="sm" variant="outline" data-testid="create-decision" onClick={() => setCreating(!creating)}><Plus className="mr-1.5 h-3.5 w-3.5" />New decision</Button>}
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">{model && !model.version ? 'Not published yet: the workflow can be published once somebody approved it.' : model?.description}</p>
        </div>
      </div>
      {creating && <CreateDecision inputs={workflowInputs} onCancel={() => setCreating(false)} onCreated={(key, next) => { setCreating(false); onChange({ ...next }); onOpen(key); }} />}
      {model && (
        <>
          <fieldset className="space-y-1.5 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">Decisions to take</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {model.decisions.map((d) => (
                <label key={d.name} className="flex items-center gap-1.5 text-[13px]" title={d.question ?? undefined}>
                  <input type="checkbox" checked={taken.has(d.name)} onChange={(e) => { const next = new Set(taken); if (e.target.checked) next.add(d.name); else next.delete(d.name); set({ decisions: model.decisions.map((x) => x.name).filter((n) => next.has(n)) }); }} />{d.name}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="space-y-2 rounded-md border p-3">
            <legend className="px-1 text-sm font-medium">Inputs</legend>
            <div className="flex items-center justify-between gap-3"><p className="text-xs text-muted-foreground">Where each value comes from: = JSONata, {'{{template}}'} or a value</p><Button type="button" size="sm" variant="outline" onClick={mapAll}><Wand2 className="mr-1.5 h-3 w-3" />Match by name</Button></div>
            {model.inputs.filter((i) => needed.has(i.name)).map((i) => (
              <div key={i.name} className="grid grid-cols-[11rem_1fr] items-center gap-2">
                <Label htmlFor={`in-${i.name}`} className="truncate text-[13px]" title={i.description ?? i.name}>{i.name}{!i.optional && ' *'} <span className="text-[11px] font-normal text-muted-foreground">{i.type}</span></Label>
                <Input id={`in-${i.name}`} aria-label={`Input ${i.name}`} className="font-mono text-xs" placeholder={i.allowedValues ?? '= input.…'} value={String(c.inputs?.[i.name] ?? '')}
                  onChange={(e) => { const next = { ...c.inputs }; if (e.target.value === '') delete next[i.name]; else next[i.name] = e.target.value; set({ inputs: next }); }} />
              </div>
            ))}
          </fieldset>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="branch-on">Branch on</Label>
              <select id="branch-on" value={c.branchOn ?? ''} className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                onChange={(e) => { const o = options.find((x) => x.path === e.target.value); // The step takes what it branches on.
                  const decisions = o && !taken.has(o.decision) ? model.decisions.map((x) => x.name).filter((n) => taken.has(n) || n === o.decision) : c.decisions;
                  set({ decisions, branchOn: e.target.value || undefined, outcomes: o?.values ? o.values.map((key) => ({ key })) : e.target.value ? c.outcomes : undefined }); }}>
                <option value="">One way out (done)</option>{options.map((o) => <option key={o.path} value={o.path}>{o.path}{o.values ? ` (${o.values.join(', ')})` : ''}</option>)}
              </select>
              <p className="text-xs text-muted-foreground">{c.branchOn ? 'One branch per value' : 'Later steps read the results'}</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="decision-version">Version</Label>
              <select id="decision-version" value={String(c.version ?? 'case')} className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" onChange={(e) => set({ version: /^\d+$/.test(e.target.value) ? Number(e.target.value) : e.target.value })}>
                <option value="case">The one published when the case starts</option>
                <option value="publish">The one published when this workflow is</option>
                {Array.from({ length: model.version ?? 0 }, (_, i) => model.version! - i).map((v) => <option key={v} value={v}>Version {v}, always</option>)}
              </select>
              <p className="text-xs text-muted-foreground">The case keeps it to the end</p>
            </div>
          </div>
          {stale && <p className="flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs">{c.branchOn} answers {chosen!.values!.join(', ')} now.<Button type="button" size="sm" variant="outline" className="h-6 text-xs" data-testid="update-branches" onClick={() => set({ outcomes: chosen!.values!.map((key) => ({ key })) })}>Update the branches</Button></p>}
          {c.branchOn && !chosen?.values && (
            <div className="space-y-1">
              <Label htmlFor="decision-outcomes">Outcomes</Label>
              <Input id="decision-outcomes" value={(c.outcomes ?? []).map((o) => o.key).join(', ')} placeholder="comma separated values" onChange={(e) => set({ outcomes: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).map((key) => ({ key })) })} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** A decision made from the step: its inputs are those of the workflow that matter, its answers the branches. */
function CreateDecision({ inputs, onCreated, onCancel }: { inputs: Array<{ name: string; type?: string }>; onCreated: (key: string, config: Record<string, unknown>) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [use, setUse] = useState<string>('');
  const [answers, setAnswers] = useState('approve, refer, decline');
  // What identifies somebody decides nothing.
  const [picked, setPicked] = useState<Set<string>>(() => new Set(inputs.filter((i) => !/name|e-?mail|phone|address|ssn|id$/i.test(i.name)).map((i) => i.name)));
  const create = useApiMutation<unknown, { key: string }>(({ axios, url }, model) => axios.post(url('/decisions'), { model, ...(use ? { use } : {}) }), [['decisions']]);
  const submit = async () => {
    const chosen = inputs.filter((i) => picked.has(i.name));
    const values = answers.split(',').map((a) => a.trim()).filter(Boolean);
    const columns = chosen.length ? chosen : [{ name: 'amount', type: 'number' }];
    const model = {
      name: name.trim(), inputs: columns.map((i) => ({ id: `in_${i.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, name: spaced(i.name), type: feelType(i.type), classification: 'npi' })),
      decisions: [{
        id: 'de_outcome', name: 'Outcome', type: 'string', requires: { inputs: columns.map((i) => `in_${i.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`) },
        logic: {
          kind: 'table', hitPolicy: 'F', inputs: columns.map((i, n) => ({ id: `i${n + 1}`, expression: spaced(i.name) })), outputs: [{ id: 'o1', name: 'Outcome', type: 'string', allowedValues: values.map((v) => JSON.stringify(v)).join(', ') }],
          rules: [{ id: 'r1', when: columns.map(() => '-'), then: [JSON.stringify(values[0] ?? 'yes')] }],
        },
      }],
    };
    try {
      const { key } = await create.mutateAsync(model);
      onCreated(key, { model: key, version: 'case', inputs: Object.fromEntries(chosen.map((i) => [spaced(i.name), `= input.${i.name}`])), ...(values.length ? { branchOn: 'Outcome', outcomes: values.map((v) => ({ key: v })) } : {}) });
    } catch (e) { toast.error(apiErrorMessage(e)); }
  };
  return (
    <fieldset className="space-y-3 rounded-md border border-orange-500/40 bg-orange-500/5 p-3" data-testid="new-decision-form">
      <legend className="px-1 text-sm font-medium">New decision</legend>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="nd-name">Name</Label><Input id="nd-name" autoFocus value={name} placeholder="e.g. Overdraft limit" onChange={(e) => setName(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="nd-use">Used for</Label><select id="nd-use" value={use} className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" onChange={(e) => setUse(e.target.value)}><option value="">—</option>{DECISION_USES.map((u) => <option key={u} value={u}>{USE_LABEL[u]}</option>)}</select></div>
      </div>
      <div className="space-y-1"><Label htmlFor="nd-answers">Answers</Label><Input id="nd-answers" value={answers} onChange={(e) => setAnswers(e.target.value)} /><p className="text-xs text-muted-foreground">One branch of the workflow each</p></div>
      <div className="space-y-1">
        <p className="text-sm font-medium">Decides on</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1.5">{inputs.map((i) => <label key={i.name} className="flex items-center gap-1.5 text-[13px]"><input type="checkbox" checked={picked.has(i.name)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(i.name); else n.delete(i.name); return n; })} />{spaced(i.name)}</label>)}{!inputs.length && <p className="text-xs text-muted-foreground">The workflow has no inputs yet: add them to the model.</p>}</div>
      </div>
      <div className="flex gap-2"><Button type="button" size="sm" disabled={!name.trim() || create.isPending} data-testid="create-and-open" onClick={() => void submit()}>Create and open</Button><Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button></div>
    </fieldset>
  );
}
