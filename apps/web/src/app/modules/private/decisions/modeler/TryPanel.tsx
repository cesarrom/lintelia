import { useId } from 'react';
import { AlertTriangle, CheckCircle2, ListPlus, Trash2, XCircle } from 'lucide-react';
import type { DecisionModel, DecisionTest, DecisionTrace, TestResult } from '@repo/dmn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { inputAllowed, newId, update } from '../model';
import { show } from '../types';

export type Tried = { results: Record<string, unknown> | null; trace: DecisionTrace[]; warnings: string[]; error: { code: string; message: string } | null };

const asText = (value: unknown) => (value === null || value === undefined ? '' : typeof value === 'string' ? value : Array.isArray(value) && value.every((v) => typeof v === 'string') ? value.join(', ') : JSON.stringify(value));

/** One field per input of the model, of its type. */
function InputField({ model, input, value, onChange }: { model: DecisionModel; input: DecisionModel['inputs'][number]; value: unknown; onChange: (value: unknown) => void }) {
  const id = useId();
  const values = inputAllowed(model, input);
  const className = 'h-8 text-[13px]';
  const kind = input.type === 'integer' ? 'number' : input.type;
  return (
    <div className="grid grid-cols-[9.5rem_1fr] items-center gap-2">
      <Label htmlFor={id} className="truncate text-xs" title={input.name}>{input.name}{!input.optional && <span className="text-muted-foreground"> *</span>}</Label>
      {values || kind === 'boolean' ? (
        <select id={id} data-testid="try-input" data-input={input.name} value={kind === 'boolean' ? (value === undefined || value === null ? '' : String(value)) : asText(value)} className="h-8 w-full rounded-md border border-input bg-background px-2 text-[13px]"
          onChange={(e) => onChange(e.target.value === '' ? null : kind === 'boolean' ? e.target.value === 'true' : e.target.value)}>
          <option value="">—</option>{(values ?? ['true', 'false']).map((v) => <option key={v} value={v}>{v}</option>)}
        </select>
      ) : kind === 'number' ? (
        <Input id={id} data-testid="try-input" data-input={input.name} type="number" step="any" className={className} value={asText(value)} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))} />
      ) : kind === 'date' ? (
        <Input id={id} data-testid="try-input" data-input={input.name} type="date" className={className} value={asText(value)} onChange={(e) => onChange(e.target.value || null)} />
      ) : (
        <Input id={id} data-testid="try-input" data-input={input.name} className={className} value={asText(value)} placeholder={kind === 'list<string>' ? 'a, b' : kind.includes('duration') ? 'P1Y6M or PT4H' : kind === 'string' ? '' : 'JSON'}
          onChange={(e) => {
            const t = e.target.value;
            if (t === '') return onChange(kind === 'list<string>' ? [] : null);
            if (kind === 'list<string>') return onChange(t.split(',').map((s) => s.trim()).filter(Boolean));
            if (kind === 'string' || kind.includes('duration') || kind.includes('time')) return onChange(t);
            try { onChange(JSON.parse(t)); } catch { onChange(t); }
          }} />
      )}
    </div>
  );
}

/** Try values: results and the rules that apply, as you type; keep them as examples that publishing runs. */
export function TryPanel({ model, values, onValues, tried, tests, onChange, onSelectDecision, readOnly }: {
  model: DecisionModel; values: Record<string, unknown>; onValues: (values: Record<string, unknown>) => void; tried: Tried | null; tests: TestResult[]; onChange: (model: DecisionModel) => void; onSelectDecision: (id: string) => void; readOnly: boolean;
}) {
  const saveExample = () => {
    if (!tried) return;
    const name = `Example ${model.tests.length + 1}`;
    const expected: DecisionTest['expected'] = tried.error ? { [model.decisions.at(-1)!.name]: { error: tried.error.code } } : tried.results ?? {};
    onChange(update(model, (m) => { m.tests.push({ id: newId('t'), name, inputs: structuredClone(values), expected }); }));
  };
  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        {model.inputs.map((i) => <InputField key={i.id} model={model} input={i} value={values[i.name]} onChange={(v) => onValues({ ...values, [i.name]: v })} />)}
      </div>
      <section className="rounded-xl border bg-muted/20 p-3" data-testid="try-results">
        {!tried ? <p className="text-xs text-muted-foreground">Fix the errors to try values.</p> : tried.error ? (
          <p className="flex items-start gap-2 text-xs text-destructive"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{tried.error.message}</p>
        ) : (
          <ol className="space-y-2">
            {tried.trace.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => onSelectDecision(t.id)} className="flex w-full items-baseline justify-between gap-3 rounded px-1 text-left text-xs hover:bg-foreground/5">
                  <span className={cn('shrink-0', t.decision in (tried.results ?? {}) ? 'font-semibold' : 'text-muted-foreground')}>{t.decision}</span>
                  <span className="min-w-0 break-words text-right font-mono text-[11.5px]" data-testid="try-result" data-decision={t.decision}>{show(t.result)}</span>
                </button>
                {t.tables.map((x, i) => (
                  <p key={i} className="pl-1 text-[10.5px] text-muted-foreground">{x.matched.length ? `rule${x.matched.length === 1 ? '' : 's'} ${x.matched.map((m) => m.rule).join(', ')}` : x.defaulted ? 'default' : 'no rule'}{x.matched[0]?.annotation ? ` · ${x.matched.map((m) => m.annotation).filter(Boolean).join(' · ')}` : ''}</p>
                ))}
              </li>
            ))}
            {tried.warnings.map((w) => <li key={w} className="text-[11px] text-warning">{w}</li>)}
          </ol>
        )}
        {!readOnly && tried && <Button size="sm" variant="outline" className="mt-3 h-7 text-xs" onClick={saveExample} data-testid="save-example"><ListPlus className="mr-1.5 h-3.5 w-3.5" />Keep as an example</Button>}
      </section>
      <section>
        <h4 className="mb-1.5 text-[13px] font-semibold">Examples <span className="font-normal text-muted-foreground">· run at every publish</span></h4>
        {model.tests.length === 0 && <p className="text-xs text-muted-foreground">None yet. Examples stop a version that answers differently from being published.</p>}
        <ul className="space-y-1">
          {model.tests.map((t, i) => {
            const r = tests.find((x) => x.id === t.id);
            return (
              <li key={t.id} className="group flex items-center gap-1.5 rounded-md px-1 hover:bg-muted/40" data-testid="example" data-passed={r?.passed}>
                {!r ? <span className="h-3.5 w-3.5" /> : r.passed ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" /> : <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />}
                <input value={t.name} readOnly={readOnly} aria-label="Example name" className="h-7 min-w-0 flex-1 bg-transparent text-xs outline-none focus:underline" title={r && !r.passed ? r.error?.message ?? r.differences.map((d) => `${d.decision}: expected ${show(d.expected)}, got ${show(d.actual)}`).join('\n') : undefined}
                  onChange={(e) => onChange(update(model, (m) => { m.tests[i].name = e.target.value; }))} />
                <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[11px] opacity-60 group-hover:opacity-100" onClick={() => onValues(structuredClone(t.inputs))}>Load</Button>
                {!readOnly && <Button size="icon" variant="ghost" className="h-6 w-6 opacity-40 group-hover:opacity-100" aria-label={`Delete ${t.name}`} onClick={() => onChange(update(model, (m) => { m.tests.splice(i, 1); }))}><Trash2 className="h-3 w-3" /></Button>}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
