import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import type { DecisionModel, Logic, Problem, TableAnalysis } from '@repo/dmn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { emptyTable, enumValues, inputAllowed, newId } from '../model';
import type { ColumnInfo } from './cells';
import { DecisionTableView } from './DecisionTable';
import { ExpressionEditor } from './Expression';

export const LOGIC_KINDS: Array<{ kind: Logic['kind']; label: string; hint: string }> = [
  { kind: 'table', label: 'Decision table', hint: 'conditions and results, rule by rule' },
  { kind: 'literal', label: 'Expression', hint: 'one FEEL expression' },
  { kind: 'context', label: 'Context', hint: 'named steps, then a result' },
  { kind: 'invocation', label: 'Function call', hint: 'a knowledge model with its arguments' },
  { kind: 'list', label: 'List', hint: 'several expressions' },
  { kind: 'relation', label: 'Relation', hint: 'rows of values' },
];
export const blankLogic = (kind: Logic['kind'], names: string[]): Logic => {
  switch (kind) {
    case 'table': return emptyTable(names[0] ?? '');
    case 'context': return { kind, entries: [{ id: newId('e'), name: 'step', logic: { kind: 'literal', text: '' } }], result: { kind: 'literal', text: '' } };
    case 'invocation': return { kind, function: '', bindings: [] };
    case 'list': return { kind, items: [{ kind: 'literal', text: '' }] };
    case 'relation': return { kind, columns: [{ name: 'name' }], rows: [['']] };
    default: return { kind: 'literal', text: '' };
  }
};

/** What a column that tests an expression holds: the input or decision it names says. */
export function columnInfo(model: DecisionModel, expression: string, own?: string, allowed?: string): ColumnInfo {
  const name = expression.trim();
  const input = model.inputs.find((i) => i.name === name);
  const decision = model.decisions.find((d) => d.name === name);
  const output = decision?.logic.kind === 'table' && decision.logic.outputs.length === 1 ? decision.logic.outputs[0] : undefined;
  const custom = model.types.find((t) => t.name === (own ?? input?.type));
  const type = own ?? (custom?.type || input?.type) ?? decision?.type ?? output?.type ?? 'Any';
  return { type: custom?.type ?? type, values: enumValues(allowed) ?? (input ? inputAllowed(model, input) : null) ?? enumValues(output?.allowedValues) ?? enumValues(custom?.allowedValues), optional: !!input?.optional };
}

export interface LogicContext {
  model: DecisionModel;
  names: string[];
  types: string[];
  problems: Problem[];
  /** Analyses of the element's tables, by label. */
  analyses: TableAnalysis[];
  /** Rules that apply to what is being tried, by table label. */
  matched: Map<string, Set<number>>;
  /** Label of the table as the engine names it. */
  label: string;
  traceLabel: string;
  readOnly: boolean;
}

/** The logic of a decision or a knowledge model: a table, an expression, or boxes of them. */
export function LogicEditor({ logic, onChange, ctx, nested = false }: { logic: Logic; onChange: (logic: Logic, key?: string) => void; ctx: LogicContext; nested?: boolean }) {
  return (
    <div className="space-y-3">
      {!ctx.readOnly && (
        <div className="relative inline-flex items-center">
          <select aria-label="Kind of logic" value={logic.kind} onChange={(e) => onChange(blankLogic(e.target.value as Logic['kind'], ctx.names))}
            className={cn('h-8 appearance-none rounded-md border border-input bg-background pl-2.5 pr-7 text-[13px]', nested && 'h-7 text-xs')}>
            {LOGIC_KINDS.map((k) => <option key={k.kind} value={k.kind} title={k.hint}>{k.label}</option>)}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-muted-foreground" />
        </div>
      )}
      <Body logic={logic} onChange={onChange} ctx={ctx} />
    </div>
  );
}

function Body({ logic, onChange, ctx }: { logic: Logic; onChange: (logic: Logic, key?: string) => void; ctx: LogicContext }) {
  switch (logic.kind) {
    case 'table':
      return <DecisionTableView table={logic} onChange={onChange} names={ctx.names} types={ctx.types} typeOf={(expression, own, allowed) => columnInfo(ctx.model, expression, own, allowed)} problems={ctx.problems} analysis={ctx.analyses.find((a) => a.label === ctx.label) ?? null}
        matched={ctx.matched.get(ctx.traceLabel) ?? new Set()} readOnly={ctx.readOnly} />;
    case 'literal':
      return <ExpressionEditor value={logic.text} names={ctx.names} readOnly={ctx.readOnly} placeholder="if Income > 0 then Debt / Income else null" onChange={(text) => onChange({ ...logic, text }, `literal:${ctx.label}`)} />;
    case 'context':
      return (
        <div className="space-y-3 rounded-xl border bg-muted/20 p-3">
          {logic.entries.map((entry, i) => (
            <div key={entry.id ?? i} className="rounded-lg border bg-card p-3">
              <div className="mb-2 flex items-center gap-2">
                <Input value={entry.name} aria-label="Entry name" readOnly={ctx.readOnly} className="h-8 max-w-xs text-[13px] font-semibold" onChange={(e) => onChange({ ...logic, entries: logic.entries.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                {!ctx.readOnly && <Button size="icon" variant="ghost" className="ml-auto h-7 w-7" aria-label={`Remove ${entry.name}`} onClick={() => onChange({ ...logic, entries: logic.entries.filter((_, j) => j !== i) })}><Trash2 className="h-3.5 w-3.5" /></Button>}
              </div>
              <LogicEditor nested logic={entry.logic} ctx={{ ...ctx, names: [...ctx.names, ...logic.entries.slice(0, i).map((x) => x.name)], label: `${ctx.label} → ${entry.name}`, traceLabel: `${ctx.traceLabel} → ${entry.name}` }} onChange={(l) => onChange({ ...logic, entries: logic.entries.map((x, j) => (j === i ? { ...x, logic: l } : x)) })} />
            </div>
          ))}
          {!ctx.readOnly && <Button size="sm" variant="outline" onClick={() => onChange({ ...logic, entries: [...logic.entries, { id: newId('e'), name: `step ${logic.entries.length + 1}`, logic: { kind: 'literal', text: '' } }] })}><Plus className="mr-1.5 h-3.5 w-3.5" />Step</Button>}
          <div className="rounded-lg border border-primary/25 bg-card p-3">
            <p className="mb-2 text-xs font-semibold text-muted-foreground">Result</p>
            {logic.result
              ? <LogicEditor nested logic={logic.result} ctx={{ ...ctx, names: [...ctx.names, ...logic.entries.map((x) => x.name)] }} onChange={(l) => onChange({ ...logic, result: l })} />
              : <p className="text-xs text-muted-foreground">All the steps, as a structure. {!ctx.readOnly && <button className="text-primary underline" onClick={() => onChange({ ...logic, result: { kind: 'literal', text: logic.entries.at(-1)?.name ?? '' } })}>Give one value instead</button>}</p>}
          </div>
        </div>
      );
    case 'invocation': {
      const fn = ctx.model.knowledge.find((k) => k.name === logic.function);
      return (
        <div className="space-y-2 rounded-xl border bg-muted/20 p-3">
          <Input list="functions" value={logic.function} aria-label="Function" readOnly={ctx.readOnly} placeholder="a knowledge model" className="font-mono text-[13px]"
            onChange={(e) => { const k = ctx.model.knowledge.find((x) => x.name === e.target.value); onChange({ ...logic, function: e.target.value, bindings: k ? k.parameters.map((p) => logic.bindings.find((b) => b.name === p.name) ?? { name: p.name, logic: { kind: 'literal', text: '' } }) : logic.bindings }); }} />
          <datalist id="functions">{ctx.model.knowledge.map((k) => <option key={k.id} value={k.name} />)}</datalist>
          {(fn?.parameters.map((p) => logic.bindings.find((b) => b.name === p.name) ?? { name: p.name, logic: { kind: 'literal' as const, text: '' } }) ?? logic.bindings).map((b) => (
            <div key={b.name} className="grid grid-cols-[10rem_1fr] items-center gap-2">
              <span className="truncate text-[13px] font-medium">{b.name}</span>
              <Input value={b.logic.kind === 'literal' ? b.logic.text : '(boxed expression)'} readOnly={ctx.readOnly || b.logic.kind !== 'literal'} className="font-mono text-xs"
                onChange={(e) => onChange({ ...logic, bindings: [...logic.bindings.filter((x) => x.name !== b.name), { name: b.name, logic: { kind: 'literal', text: e.target.value } }] })} />
            </div>
          ))}
        </div>
      );
    }
    case 'list':
      return (
        <div className="space-y-2 rounded-xl border bg-muted/20 p-3">
          {logic.items.map((item, i) => (
            <div key={i} className="flex items-start gap-2">
              <span className="pt-2 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
              <div className="min-w-0 flex-1"><LogicEditor nested logic={item} ctx={ctx} onChange={(l) => onChange({ ...logic, items: logic.items.map((x, j) => (j === i ? l : x)) })} /></div>
              {!ctx.readOnly && <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Remove item ${i + 1}`} onClick={() => onChange({ ...logic, items: logic.items.filter((_, j) => j !== i) })}><Trash2 className="h-3.5 w-3.5" /></Button>}
            </div>
          ))}
          {!ctx.readOnly && <Button size="sm" variant="outline" onClick={() => onChange({ ...logic, items: [...logic.items, { kind: 'literal', text: '' }] })}><Plus className="mr-1.5 h-3.5 w-3.5" />Item</Button>}
        </div>
      );
    default:
      return (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-left">
            <thead><tr className="border-b bg-muted/50">{logic.columns.map((c, i) => <th key={i} className="border-r p-0"><input value={c.name} readOnly={ctx.readOnly} aria-label={`Column ${i + 1}`} className="h-9 w-full bg-transparent px-2.5 text-[12.5px] font-semibold outline-none" onChange={(e) => onChange({ ...logic, columns: logic.columns.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} /></th>)}</tr></thead>
            <tbody>{logic.rows.map((row, r) => <tr key={r} className="border-b last:border-0">{logic.columns.map((_, i) => <td key={i} className="border-r p-0"><input value={row[i] ?? ''} readOnly={ctx.readOnly} aria-label={`Row ${r + 1}, column ${i + 1}`} className="h-9 w-full bg-transparent px-2.5 font-mono text-xs outline-none" onChange={(e) => onChange({ ...logic, rows: logic.rows.map((x, j) => (j === r ? logic.columns.map((__, k) => (k === i ? e.target.value : x[k] ?? '')) : x)) })} /></td>)}</tr>)}</tbody>
          </table>
          {!ctx.readOnly && <div className="flex gap-2 p-2"><Button size="sm" variant="ghost" onClick={() => onChange({ ...logic, rows: [...logic.rows, logic.columns.map(() => '')] })}><Plus className="mr-1 h-3.5 w-3.5" />Row</Button><Button size="sm" variant="ghost" onClick={() => onChange({ ...logic, columns: [...logic.columns, { name: `column ${logic.columns.length + 1}` }], rows: logic.rows.map((x) => [...x, '']) })}><Plus className="mr-1 h-3.5 w-3.5" />Column</Button></div>}
        </div>
      );
  }
}
