import { Trash2, X } from 'lucide-react';
import { DECISION_USES, type DecisionModel, type DecisionUse, type Problem } from '@repo/dmn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { connect, disconnect, removeElement, rename, update } from '../model';
import type { Selection } from '../types';

type SetModel = (change: (m: DecisionModel) => void, key?: string) => void;

export const USE_LABEL: Record<DecisionUse, string> = { credit: 'Credit (ECOA, FCRA)', deposits: 'Deposit accounts', disputes: 'Payment disputes (Regulations E and Z)', financial_crime: 'Financial crime (BSA, OFAC)', servicing: 'Servicing and collections', internal: 'Internal only, no consumer' };

const Field = ({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) => (
  <div className="space-y-1"><Label className="text-xs text-muted-foreground">{label}</Label>{children}{hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}</div>
);

/** Properties of what is selected in the diagram. */
export function Properties({ model, selection, types, problems, onChange, onSelect, readOnly }: {
  model: DecisionModel; selection: Selection; types: string[]; problems: Problem[]; onChange: (model: DecisionModel, key?: string) => void; onSelect: (s: Selection) => void; readOnly: boolean;
}) {
  const { id } = selection;
  const input = model.inputs.find((e) => e.id === id);
  const decision = model.decisions.find((e) => e.id === id);
  const knowledge = model.knowledge.find((e) => e.id === id);
  const source = model.sources.find((e) => e.id === id);
  const note = model.annotations?.find((e) => e.id === id);
  const legal = problems.filter((p) => p.element === id && ['prohibited_basis', 'permitted_use', 'proxy', 'identifier'].includes(p.code));
  const element = input ?? decision ?? knowledge ?? source;
  const set: SetModel = (change, key) => onChange(update(model, change), key);
  const typeSelect = (value: string | undefined, change: (v: string | undefined) => void) => (
    <select aria-label="Type" disabled={readOnly} value={value ?? ''} onChange={(e) => change(e.target.value || undefined)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]">
      <option value="">any</option>{types.map((t) => <option key={t} value={t}>{t}</option>)}
    </select>
  );

  if (note) {
    return (
      <div className="space-y-4" data-testid="properties">
        <Field label="Text annotation"><Textarea rows={4} aria-label="Text" readOnly={readOnly} value={note.text} onChange={(e) => set((m) => { m.annotations!.find((a) => a.id === id)!.text = e.target.value; }, `note:${id}`)} /></Field>
        {!readOnly && <Button size="sm" variant="outline" className="text-destructive" onClick={() => { onChange(removeElement(model, id)); onSelect({ kind: 'model', id: '' }); }}><Trash2 className="mr-1.5 h-3.5 w-3.5" />Remove</Button>}
      </div>
    );
  }
  if (!element) return <ModelProperties model={model} set={set} readOnly={readOnly} />;
  const kind = selection.kind;
  const requires = decision ? [...decision.requires.inputs, ...decision.requires.decisions, ...decision.requires.knowledge, ...decision.requires.sources] : knowledge?.requires ?? [];
  const all = [...model.inputs.map((e) => ({ ...e, kind: 'input' })), ...model.decisions.map((e) => ({ ...e, kind: 'decision' })), ...model.knowledge.map((e) => ({ ...e, kind: 'function' })), ...model.sources.map((e) => ({ ...e, kind: 'source' }))];
  const candidates = all.filter((e) => e.id !== id && !requires.includes(e.id) && connect(model, e.id, id));
  return (
    <div className="space-y-4" data-testid="properties">
      <Field label={{ input: 'Input data', decision: 'Decision', knowledge: 'Business knowledge model', source: 'Knowledge source', note: '', model: '' }[kind]}>
        <Input key={id} defaultValue={element.name} readOnly={readOnly} aria-label="Element name" onBlur={(e) => { if (e.target.value.trim() && e.target.value !== element.name) onChange(rename(model, id, e.target.value.trim())); }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      </Field>
      {input && (
        <>
          <Field label="Type">{typeSelect(input.type, (v) => set((m) => { m.inputs.find((e) => e.id === id)!.type = v ?? 'Any'; }))}</Field>
          <Field label="Allowed values" hint={'"low", "high" or [0..120]: refused otherwise, and the domain of the gap analysis'}><Textarea rows={2} className="font-mono text-xs" readOnly={readOnly} value={input.allowedValues ?? ''} onChange={(e) => set((m) => { m.inputs.find((x) => x.id === id)!.allowedValues = e.target.value || undefined; })} /></Field>
          <div className="flex items-center gap-2"><Switch id="optional" disabled={readOnly} checked={!!input.optional} onCheckedChange={(v) => set((m) => { m.inputs.find((x) => x.id === id)!.optional = v || undefined; })} /><Label htmlFor="optional" className="text-[13px]">May be absent</Label></div>
          <Field label="Classification" hint="Nonpublic personal information (GLBA) never appears in the audit trail">
            <select aria-label="Classification" disabled={readOnly} value={input.classification ?? 'npi'} onChange={(e) => set((m) => { m.inputs.find((x) => x.id === id)!.classification = e.target.value as 'npi'; })} className="h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]"><option value="npi">Nonpublic personal information</option><option value="internal">Internal</option><option value="public">Public</option></select>
          </Field>
          {(input.justification !== undefined || legal.length > 0) && (
            <Field label="Permitted use" hint="Why the law allows deciding on it. The approver reads it.">
              <Textarea rows={3} aria-label="Permitted use" data-testid="justification" readOnly={readOnly} value={input.justification ?? ''} onChange={(e) => set((m) => { m.inputs.find((x) => x.id === id)!.justification = e.target.value || undefined; }, `why:${id}`)} />
              {legal.map((p) => <p key={p.message} className={p.severity === 'error' ? 'mt-1 text-[11.5px] text-destructive' : 'mt-1 text-[11.5px] text-warning'}>{p.message}</p>)}
            </Field>
          )}
        </>
      )}
      {decision && (
        <>
          <Field label="Question"><Input value={decision.question ?? ''} readOnly={readOnly} placeholder="What does it answer?" onChange={(e) => set((m) => { m.decisions.find((x) => x.id === id)!.question = e.target.value || undefined; })} /></Field>
          <Field label="Type of the result">{typeSelect(decision.type, (v) => set((m) => { m.decisions.find((x) => x.id === id)!.type = v; }))}</Field>
        </>
      )}
      {knowledge && (
        <Field label="Parameters">
          <div className="space-y-1.5">
            {knowledge.parameters.map((p, i) => (
              <div key={i} className="grid grid-cols-[1fr_7rem_auto] gap-1.5">
                <Input value={p.name} readOnly={readOnly} className="h-8 text-[13px]" onChange={(e) => set((m) => { m.knowledge.find((x) => x.id === id)!.parameters[i].name = e.target.value; })} />
                <select aria-label="Parameter type" disabled={readOnly} value={p.type ?? ''} className="h-8 rounded-md border border-input bg-background px-1.5 text-xs" onChange={(e) => set((m) => { m.knowledge.find((x) => x.id === id)!.parameters[i].type = e.target.value || undefined; })}><option value="">any</option>{types.map((t) => <option key={t}>{t}</option>)}</select>
                <Button size="icon" variant="ghost" className="h-8 w-8" disabled={readOnly} aria-label="Remove parameter" onClick={() => set((m) => { m.knowledge.find((x) => x.id === id)!.parameters.splice(i, 1); })}><X className="h-3.5 w-3.5" /></Button>
              </div>
            ))}
            {!readOnly && <Button size="sm" variant="outline" onClick={() => set((m) => { m.knowledge.find((x) => x.id === id)!.parameters.push({ name: `value ${knowledge.parameters.length + 1}`, type: 'number' }); })}>Add parameter</Button>}
          </div>
        </Field>
      )}
      {source && <Field label="Address"><Input value={source.url ?? ''} readOnly={readOnly} placeholder="https://…" onChange={(e) => set((m) => { m.sources.find((x) => x.id === id)!.url = e.target.value || undefined; })} /></Field>}
      <Field label="Description"><Textarea rows={3} readOnly={readOnly} value={element.description ?? ''} onChange={(e) => set((m) => { [...m.inputs, ...m.decisions, ...m.knowledge, ...m.sources].find((x) => x.id === id)!.description = e.target.value || undefined; })} /></Field>
      {(decision || knowledge) && (
        <Field label="Requires">
          <div className="flex flex-wrap gap-1.5">
            {requires.map((r) => { const e = all.find((x) => x.id === r); return e && (
              <span key={r} className="inline-flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 pl-2 pr-1 text-xs">
                <button className="hover:text-primary" onClick={() => onSelect({ kind: (e.kind === 'function' ? 'knowledge' : e.kind) as Selection['kind'], id: r })}>{e.name}</button>
                {!readOnly && <button aria-label={`Stop requiring ${e.name}`} className="rounded p-0.5 text-muted-foreground hover:bg-foreground/10" onClick={() => onChange(disconnect(model, r, id))}><X className="h-3 w-3" /></button>}
              </span>
            ); })}
          </div>
          {!readOnly && candidates.length > 0 && (
            <select aria-label="Add a requirement" data-testid="add-requirement" value="" className="mt-1.5 h-8 w-full rounded-md border border-input bg-background px-2 text-[13px] text-muted-foreground" onChange={(e) => { const next = connect(model, e.target.value, id); if (next) onChange(next); }}>
              <option value="">Add a requirement…</option>{candidates.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.kind})</option>)}
            </select>
          )}
        </Field>
      )}
      {!readOnly && !(decision && model.decisions.length === 1) && (
        <Button variant="ghost" size="sm" className="text-destructive" onClick={() => { onChange(removeElement(model, id)); onSelect({ kind: 'model', id: '' }); }}><Trash2 className="mr-1.5 h-3.5 w-3.5" />Delete {element.name}</Button>
      )}
    </div>
  );
}

/** The model as a whole: what it is for, and what the law asks of it then. */
function ModelProperties({ model, set, readOnly }: { model: DecisionModel; set: SetModel; readOnly: boolean }) {
  const { conduct } = model;
  const select = 'h-9 w-full rounded-md border border-input bg-background px-2 text-[13px]';
  const setAdverse = (change: Partial<NonNullable<NonNullable<typeof conduct>['adverse']>>) => set((m) => {
    const next = { decision: '', values: [] as string[], reasons: '', ...m.conduct?.adverse, ...change };
    m.conduct = { use: m.conduct?.use ?? 'credit', ...(next.decision ? { adverse: next } : {}) };
  }, 'adverse');
  return (
    <div className="space-y-4" data-testid="properties">
      <Field label="Name"><Input value={model.name} readOnly={readOnly} aria-label="Model name" onChange={(e) => set((m) => { m.name = e.target.value; }, 'name')} /></Field>
      <Field label="Description"><Textarea rows={3} aria-label="Model description" value={model.description ?? ''} readOnly={readOnly} onChange={(e) => set((m) => { m.description = e.target.value || undefined; }, 'description')} /></Field>
      <Field label="Used for" hint="Decides which laws publishing checks it against (United States, Florida)">
        <select aria-label="Used for" data-testid="model-use" disabled={readOnly} value={conduct?.use ?? ''} className={select} onChange={(e) => set((m) => { m.conduct = e.target.value ? { ...m.conduct, use: e.target.value as DecisionUse } : undefined; })}>
          <option value="">— choose —</option>{DECISION_USES.map((u) => <option key={u} value={u}>{USE_LABEL[u]}</option>)}
        </select>
      </Field>
      {conduct?.use === 'credit' && (
        <fieldset className="space-y-3 rounded-lg border p-3">
          <legend className="px-1 text-xs font-semibold">Adverse action</legend>
          <p className="text-[11.5px] leading-4 text-muted-foreground">An applicant who is declined is told the principal reasons (12 CFR 1002.9). A result without reasons is not a decision.</p>
          <Field label="Decision">
            <select aria-label="Adverse action decision" disabled={readOnly} value={conduct.adverse?.decision ?? ''} className={select} onChange={(e) => setAdverse({ decision: e.target.value })}><option value="">—</option>{model.decisions.map((d) => <option key={d.id}>{d.name}</option>)}{conduct.adverse?.decision && !model.decisions.some((d) => d.name === conduct.adverse!.decision) && <option>{conduct.adverse.decision}</option>}</select>
          </Field>
          <Field label="Results that are adverse"><Input aria-label="Adverse results" readOnly={readOnly} placeholder="decline" defaultValue={conduct.adverse?.values.join(', ') ?? ''} key={conduct.adverse?.decision} onBlur={(e) => setAdverse({ values: e.target.value.split(',').map((v) => v.trim()).filter(Boolean) })} /></Field>
          <Field label="Principal reasons come from">
            <select aria-label="Principal reasons" disabled={readOnly} value={conduct.adverse?.reasons ?? ''} className={select} onChange={(e) => setAdverse({ reasons: e.target.value })}><option value="">—</option>{model.decisions.map((d) => <option key={d.id}>{d.name}</option>)}</select>
          </Field>
        </fieldset>
      )}
      <Field label="Types" hint="Named types: structures and lists of values"><TypesList model={model} set={set} readOnly={readOnly} /></Field>
    </div>
  );
}

function TypesList({ model, set, readOnly }: { model: DecisionModel; set: SetModel; readOnly: boolean }) {
  return (
    <div className="space-y-1.5">
      {model.types.map((t, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
          <Input value={t.name} readOnly={readOnly} aria-label="Type name" className="h-8 text-[13px]" onChange={(e) => set((m) => { m.types[i].name = e.target.value; }, `type:${i}`)} />
          <Input value={t.components ? `{ ${t.components.map((c) => c.name).join(', ')} }` : t.allowedValues ?? t.type ?? ''} readOnly={readOnly || !!t.components} aria-label="Values" placeholder={'"a", "b"'} className="h-8 font-mono text-xs" onChange={(e) => set((m) => { m.types[i].allowedValues = e.target.value || undefined; }, `values:${i}`)} />
          {!readOnly && <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Remove ${t.name}`} onClick={() => set((m) => { m.types.splice(i, 1); })}><X className="h-3.5 w-3.5" /></Button>}
        </div>
      ))}
      {!readOnly && <Button size="sm" variant="outline" onClick={() => set((m) => { m.types.push({ name: `tType${m.types.length + 1}`, type: 'string' }); })}>Add type</Button>}
    </div>
  );
}
