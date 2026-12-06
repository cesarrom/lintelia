import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, GripVertical, Plus, SlidersHorizontal, Wand2, X } from 'lucide-react';
import { BASIC_TYPES, HIT_POLICIES, HIT_POLICY_INFO, type DecisionTable as Table, type HitPolicy, type Problem, type TableAnalysis } from '@repo/dmn';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { enumValues, tableOps } from '../model';
import { ConditionForm, hasSimpleForm, ResultForm, type ColumnInfo } from './cells';

type Part = 'when' | 'then' | 'annotation';
const cellKey = (row: number, part: Part, col: number) => `${row}:${part}:${col}`;
export const typeOptions = (custom: string[]) => [...BASIC_TYPES.filter((t) => t !== 'context'), 'list<string>', 'list<number>', ...custom];

interface MenuItem { label: string; run?: () => void; danger?: boolean; disabled?: boolean; hint?: string }
type Menu = { x: number; y: number; groups: Array<{ title: string; items: MenuItem[] }> };

/** A decision table as DMN modelers know it: the hit policy in the corner, when / and / then / and, one rule per row. */
export function DecisionTableView({ table, onChange, names, types, typeOf, problems, analysis, matched, readOnly = false }: {
  table: Table;
  onChange: (table: Table, key?: string) => void;
  /** Names its expressions may use. */
  names: string[];
  types: string[];
  /** Type and allowed values of what a column tests (its own, or that of the input it names). */
  typeOf: (expression: string, own?: string, allowed?: string) => ColumnInfo;
  problems: Problem[];
  analysis: TableAnalysis | null;
  /** Rules that apply to the values being tried (1-based). */
  matched: Set<number>;
  readOnly?: boolean;
}) {
  const grid = useRef<HTMLTableElement>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [hovered, setHovered] = useState<Set<number>>(new Set());
  const [copied, setCopied] = useState<Table['rules'][number] | null>(null);
  const [dragged, setDragged] = useState<{ kind: 'rule' | 'input' | 'output'; from: number; over: number } | null>(null);
  const [form, setForm] = useState<{ key: string; anchor: HTMLElement } | null>(null);
  const byCell = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const p of problems) if (p.rule) map.set(`${p.rule}:${p.column ?? ''}`, [...(map.get(`${p.rule}:${p.column ?? ''}`) ?? []), p.message.replace(/^.*?: /, '')]);
    return map;
  }, [problems]);
  const columnProblem = (id: string) => problems.filter((p) => p.column === id && !p.rule).map((p) => p.message);
  const inputInfo = table.inputs.map((c) => typeOf(c.expression, c.type, c.allowedValues));
  const outputInfo: ColumnInfo[] = table.outputs.map((o) => ({ type: o.type ?? 'Any', values: enumValues(o.allowedValues) }));
  const width = table.inputs.length + table.outputs.length + 1;

  const columnIndex = (part: Part, col: number) => (part === 'when' ? col : part === 'then' ? table.inputs.length + col : width - 1);
  const cellAt = (index: number): [Part, number] => (index < table.inputs.length ? ['when', index] : index < width - 1 ? ['then', index - table.inputs.length] : ['annotation', 0]);
  const focus = (row: number, part: Part, col: number) => grid.current?.querySelector<HTMLTextAreaElement>(`[data-cell="${cellKey(row, part, col)}"]`)?.focus();
  const addRule = (at: number) => { onChange(tableOps.addRule(table, at)); setTimeout(() => focus(at, 'when', 0), 40); };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>, row: number, part: Part, col: number) => {
    const el = e.currentTarget;
    const single = !el.value.includes('\n');
    if (e.key === 'F2' || (e.key === ' ' && e.ctrlKey)) { e.preventDefault(); if (part !== 'annotation' && !readOnly) setForm({ key: cellKey(row, part, col), anchor: el }); return; }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (row === table.rules.length - 1 && !readOnly && !e.ctrlKey && !e.metaKey) addRule(row + 1); else focus(row + 1, part, col);
    } else if (e.key === 'ArrowDown' && single) { e.preventDefault(); focus(row + 1, part, col); }
    else if (e.key === 'ArrowUp' && single) { e.preventDefault(); focus(row - 1, part, col); }
    else if (e.key === 'ArrowRight' && el.selectionStart === el.value.length && el.selectionEnd === el.value.length) { const next = columnIndex(part, col) + 1; if (next < width) { e.preventDefault(); focus(row, ...cellAt(next)); } }
    else if (e.key === 'ArrowLeft' && el.selectionStart === 0 && el.selectionEnd === 0) { const next = columnIndex(part, col) - 1; if (next >= 0) { e.preventDefault(); focus(row, ...cellAt(next)); } }
  };
  /** Cells of a spreadsheet. */
  const onPaste = (e: ClipboardEvent, row: number, part: Part, col: number) => {
    const text = e.clipboardData.getData('text/plain');
    if (readOnly || !/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    onChange(tableOps.paste(table, row, columnIndex(part, col), text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((line) => line.split('\t'))));
  };

  const ruleMenu = (i: number): Menu['groups'][number] => ({
    title: `Rule ${i + 1}`,
    items: [
      { label: 'Add above', run: () => addRule(i) }, { label: 'Add below', run: () => addRule(i + 1) },
      { label: 'Duplicate', run: () => onChange(tableOps.duplicateRule(table, i)) },
      { label: 'Copy', run: () => setCopied(table.rules[i]) }, { label: 'Cut', run: () => { setCopied(table.rules[i]); onChange(tableOps.removeRule(table, i)); } },
      { label: 'Paste below', disabled: !copied, run: () => copied && onChange(tableOps.addRule(table, i + 1, { when: [...copied.when], then: [...copied.then] })) },
      { label: 'Move up', disabled: i === 0, run: () => onChange(tableOps.moveRule(table, i, -1)) }, { label: 'Move down', disabled: i === table.rules.length - 1, run: () => onChange(tableOps.moveRule(table, i, 1)) },
      { label: 'Clear', run: () => onChange(tableOps.clearRule(table, i)) }, { label: 'Remove', danger: true, run: () => onChange(tableOps.removeRule(table, i)) },
    ],
  });
  const inputMenu = (i: number): Menu['groups'][number] => ({
    title: 'Input column',
    items: [
      { label: 'Add left', run: () => onChange(tableOps.addInput(table, '', i)) }, { label: 'Add right', run: () => onChange(tableOps.addInput(table, '', i + 1)) },
      { label: 'Move left', disabled: i === 0, run: () => onChange(tableOps.moveInputTo(table, i, i - 1)) }, { label: 'Move right', disabled: i === table.inputs.length - 1, run: () => onChange(tableOps.moveInputTo(table, i, i + 1)) },
      { label: 'Remove', danger: true, disabled: table.inputs.length < 2, run: () => onChange(tableOps.removeInput(table, i)) },
    ],
  });
  const outputMenu = (i: number): Menu['groups'][number] => ({
    title: 'Output column',
    items: [
      { label: 'Add', run: () => onChange(tableOps.addOutput(table)) },
      { label: 'Move left', disabled: i === 0, run: () => onChange(tableOps.moveOutput(table, i, i - 1)) }, { label: 'Move right', disabled: i === table.outputs.length - 1, run: () => onChange(tableOps.moveOutput(table, i, i + 1)) },
      { label: 'Remove', danger: true, disabled: table.outputs.length < 2, run: () => onChange(tableOps.removeOutput(table, i)) },
    ],
  });
  const openMenu = (e: ReactMouseEvent, groups: Menu['groups']) => { if (readOnly) return; e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, groups }); };

  const drag = (kind: 'rule' | 'input' | 'output', index: number) => (readOnly ? {} : {
    draggable: true,
    onDragStart: (e: DragEvent) => { e.dataTransfer.setData('text/plain', ''); e.dataTransfer.effectAllowed = 'move'; setDragged({ kind, from: index, over: index }); },
    onDragEnd: () => setDragged(null),
  });
  const over = (kind: 'rule' | 'input' | 'output', index: number) => ({
    onDragOver: (e: DragEvent) => { if (dragged?.kind === kind) { e.preventDefault(); if (dragged.over !== index) setDragged({ ...dragged, over: index }); } },
    onDrop: (e: DragEvent) => {
      if (dragged?.kind !== kind) return;
      e.preventDefault();
      if (dragged.from !== index) onChange(kind === 'rule' ? tableOps.moveRuleTo(table, dragged.from, index) : kind === 'input' ? tableOps.moveInputTo(table, dragged.from, index) : tableOps.moveOutput(table, dragged.from, index));
      setDragged(null);
    },
  });

  /** What rows need of the table, stable: a row is drawn again only when it changed. */
  const api = useRef<RowApi>(null as never);
  api.current = {
    set: (row, part, col, text) => onChange(tableOps.setCell(table, row, part, col, text), `cell:${table.rules[row].id}:${part}:${col}`),
    onKey, onPaste, choose: (key, anchor) => setForm({ key, anchor }),
    menu: (e, row, column) => openMenu(e, [ruleMenu(row), ...(column === undefined ? [] : column < table.inputs.length ? [inputMenu(column)] : [outputMenu(column - table.inputs.length)])]),
    dragStart: (e, row) => { e.dataTransfer.setData('text/plain', ''); e.dataTransfer.effectAllowed = 'move'; setDragged({ kind: 'rule', from: row, over: row }); }, dragEnd: () => setDragged(null),
    dragOver: (e, row) => over('rule', row).onDragOver(e), drop: (e, row) => over('rule', row).onDrop(e),
  };
  const columns = useMemo<RowColumn[]>(() => [
    ...table.inputs.map((c, i) => ({ id: c.id, part: 'when' as const, col: i, simple: !readOnly && (hasSimpleForm(inputInfo[i].type) || !!inputInfo[i].values) })),
    ...table.outputs.map((o, i) => ({ id: o.id, part: 'then' as const, col: i, simple: !readOnly && (hasSimpleForm(outputInfo[i].type) || !!outputInfo[i].values) })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [JSON.stringify([table.inputs, table.outputs, inputInfo, readOnly])]);
  const errorsOf = useMemo(() => {
    const map = new Map<string, Record<string, string[]>>();
    for (const [key, list] of byCell) { const at = key.indexOf(':'); const rule = key.slice(0, at); map.set(rule, { ...map.get(rule), [key.slice(at + 1)]: list }); }
    return map;
  }, [byCell]);
  const errorText = (id: string) => { const e = errorsOf.get(id); return e ? JSON.stringify(e) : ''; };
  const unreachable = useMemo(() => new Map((analysis?.unreachable ?? []).map((u) => [u.rule, u.reason])), [analysis]);

  const gaps = analysis?.gaps ?? [];
  const overlaps = (analysis?.overlaps ?? []).filter((o) => table.hitPolicy === 'U' || (table.hitPolicy === 'A' && o.conflicting !== false));
  const single = ['U', 'A', 'P', 'F'].includes(table.hitPolicy);
  const closed = !!table.acceptGaps || table.outputs.every((o) => o.default?.trim());
  const dropLine = (kind: 'rule' | 'input' | 'output', i: number) => dragged?.kind === kind && dragged.over === i && dragged.from !== i && (kind === 'rule' ? (dragged.from < i ? 'border-b-2 border-b-primary' : 'border-t-2 border-t-primary') : (dragged.from < i ? 'border-r-2 border-r-primary' : 'border-l-2 border-l-primary'));

  return (
    <div className="space-y-4">
      <div className="max-w-full overflow-x-auto">
        <table ref={grid} className="border-collapse border border-foreground/25 bg-card text-left text-[13px]" data-testid="decision-table">
          <thead>
            <tr>
              <th rowSpan={2} className="w-14 border border-foreground/25 bg-muted/60 p-0 text-center align-middle">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild disabled={readOnly}>
                    <button type="button" data-testid="hit-policy" data-policy={table.hitPolicy} title={`${HIT_POLICY_INFO[table.hitPolicy].name}: ${HIT_POLICY_INFO[table.hitPolicy].description}`} aria-label={`Hit policy: ${HIT_POLICY_INFO[table.hitPolicy].name}`}
                      className="flex h-full min-h-[64px] w-full items-center justify-center gap-0.5 font-mono text-base font-bold hover:bg-foreground/5 disabled:hover:bg-transparent">{table.hitPolicy}{!readOnly && <ChevronDown className="h-3 w-3 opacity-60" />}</button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-80">
                    {HIT_POLICIES.map((p) => <DropdownMenuItem key={p} data-testid={`policy-${p}`} onClick={() => onChange({ ...table, hitPolicy: p as HitPolicy })} className="items-start gap-3"><b className="w-7 shrink-0 font-mono">{p}</b><span><span className="block text-[13px] font-medium">{HIT_POLICY_INFO[p].name}</span><span className="block text-[11.5px] text-muted-foreground">{HIT_POLICY_INFO[p].description}</span></span></DropdownMenuItem>)}
                  </DropdownMenuContent>
                </DropdownMenu>
              </th>
              {table.inputs.map((c, i) => <th key={c.id} className={cn('border border-b-0 border-foreground/25 bg-muted/60 px-2.5 pt-1 text-[11px] font-medium text-muted-foreground')}>{i === 0 ? 'When' : 'And'}</th>)}
              {!readOnly && <th rowSpan={2} className="w-8 border border-foreground/25 bg-muted/60 p-0"><AddButton label="Add an input column" testId="add-input-column" onClick={() => onChange(tableOps.addInput(table, names.find((n) => !table.inputs.some((c) => c.expression === n)) ?? ''))} /></th>}
              {table.outputs.map((o, i) => <th key={o.id} className={cn('border border-b-0 border-foreground/25 bg-primary/10 px-2.5 pt-1 text-[11px] font-medium text-muted-foreground', i === 0 && 'border-l-[3px] border-l-double border-l-foreground/50')}>{i === 0 ? 'Then' : 'And'}</th>)}
              {!readOnly && <th rowSpan={2} className="w-8 border border-foreground/25 bg-primary/10 p-0"><AddButton label="Add an output column" testId="add-output-column" onClick={() => onChange(tableOps.addOutput(table))} /></th>}
              <th rowSpan={2} className="min-w-[12rem] border border-foreground/25 bg-muted/30 px-2.5 pb-1.5 align-bottom text-[12px] font-medium text-muted-foreground">Annotations</th>
            </tr>
            <tr>
              {table.inputs.map((c, i) => (
                <HeaderCell key={c.id} kind="input" errors={columnProblem(c.id)} readOnly={readOnly} title={c.label || c.expression || 'Click to choose'} subtitle={c.allowedValues || (c.label ? c.expression : '') || inputInfo[i].type} className={cn('bg-muted/60', dropLine('input', i))}
                  onContextMenu={(e) => openMenu(e, [inputMenu(i)])} drag={drag('input', i)} over={over('input', i)}>
                  <ColumnForm
                    fields={[
                      { key: 'expression', label: 'Expression', value: c.expression, hint: 'what the column tests: a name, or any FEEL', mono: true, suggestions: names },
                      { key: 'label', label: 'Label', value: c.label ?? '', hint: 'shown instead of the expression' },
                      { key: 'type', label: 'Type', value: c.type ?? '', options: types, hint: 'empty: that of what it tests' },
                      { key: 'allowedValues', label: 'Predefined values', value: c.allowedValues ?? '', hint: '"low", "high" or [0..100]: choices in the cells, and what the gap analysis covers', mono: true },
                    ]}
                    onChange={(key, value) => onChange(tableOps.setInput(table, i, { [key]: value }), `col:${c.id}:${key}`)}
                  />
                </HeaderCell>
              ))}
              {table.outputs.map((o, i) => (
                <HeaderCell key={o.id} kind="output" errors={columnProblem(o.id)} readOnly={readOnly} title={o.label || o.name || 'Result'} subtitle={o.allowedValues || o.type || 'any'} className={cn('bg-primary/10', i === 0 && 'border-l-[3px] border-l-double border-l-foreground/50', dropLine('output', i))}
                  onContextMenu={(e) => openMenu(e, [outputMenu(i)])} drag={drag('output', i)} over={over('output', i)}>
                  <ColumnForm
                    fields={[
                      { key: 'name', label: 'Name', value: o.name ?? '', hint: table.outputs.length > 1 ? 'member of the result' : undefined },
                      { key: 'label', label: 'Label', value: o.label ?? '' },
                      { key: 'type', label: 'Type', value: o.type ?? '', options: types },
                      { key: 'allowedValues', label: 'Predefined values', value: o.allowedValues ?? '', hint: 'in order of priority (P, O), e.g. "decline", "refer", "approve"', mono: true },
                      { key: 'default', label: 'When no rule applies', value: o.default ?? '', hint: 'default result', mono: true },
                    ]}
                    onChange={(key, value) => onChange(tableOps.setOutput(table, i, { [key]: value }), `col:${o.id}:${key}`)}
                  />
                </HeaderCell>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rules.map((rule, i) => (
              <Row key={rule.id} rule={rule} i={i} columns={columns} readOnly={readOnly} applies={matched.has(i + 1)} hovered={hovered.has(i + 1)} dragging={dragged?.kind === 'rule' && dragged.from === i} line={dropLine('rule', i) || ''}
                errors={errorText(rule.id)} never={unreachable.get(i + 1) ?? null} open={form && form.key.startsWith(`${i}:`) ? form.key : null} api={api} />
            ))}
            {!readOnly && (
              <tr><td className="border border-foreground/25 bg-muted/40 p-0"><AddButton label="Add a rule" testId="add-rule" onClick={() => addRule(table.rules.length)} /></td><td colSpan={width + 2} className="border border-foreground/20 bg-muted/10 px-2.5 text-[11.5px] text-muted-foreground/70">{table.rules.length === 0 ? 'No rules yet' : 'Enter adds a rule; cells of a spreadsheet can be pasted'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {analysis && (
        <div className="grid max-w-5xl gap-3 md:grid-cols-2" data-testid="table-analysis">
          <section className="rounded-lg border bg-card p-3.5">
            <h4 className="flex items-center gap-2 text-[13px] font-semibold">
              {gaps.length === 0 ? <CheckCircle2 className="h-4 w-4 text-success" /> : <AlertTriangle className={cn('h-4 w-4', single && !closed ? 'text-destructive' : 'text-muted-foreground')} />}
              {gaps.length === 0 ? 'Complete: every combination has a rule' : `${gaps.length}${analysis.moreGaps ? '+' : ''} combination${gaps.length === 1 ? '' : 's'} without a rule`}
            </h4>
            {gaps.length > 0 && (
              <>
                <ul className="mt-2 space-y-1.5">
                  {gaps.slice(0, 6).map((g, i) => (
                    <li key={i} className="flex items-start justify-between gap-2 text-xs" data-testid="gap">
                      <span className="min-w-0 leading-5">
                        {table.inputs.map((c, j) => (g.when[j] === '-' ? null : <span key={c.id} className="mr-1.5 inline-block rounded bg-muted px-1.5 font-mono text-[11px]">{c.label || c.expression} {g.when[j]}</span>))}
                        {g.when.every((w) => w === '-') && <span className="text-muted-foreground">everything</span>}
                        {g.possible && <span className="text-muted-foreground">possibly</span>}
                      </span>
                      {!readOnly && <Button size="sm" variant="ghost" className="h-6 shrink-0 px-1.5 text-[11px]" data-testid="add-rule-for-gap" onClick={() => onChange(tableOps.addRule(table, table.rules.length, { when: g.when }))}><Wand2 className="mr-1 h-3 w-3" />Add rule</Button>}
                    </li>
                  ))}
                  {gaps.length > 6 && <li className="text-xs text-muted-foreground">and {gaps.length - 6} more</li>}
                </ul>
                {single && !table.outputs.every((o) => o.default?.trim()) && (
                  <div className="mt-2.5 border-t pt-2.5">
                    <Label htmlFor="accept-gaps" className="text-[11.5px] text-muted-foreground">Intended? Say why: the approver reads it, and it is part of the published model</Label>
                    <Input id="accept-gaps" data-testid="accept-gaps" readOnly={readOnly} className="mt-1 h-8 text-xs" value={table.acceptGaps?.reason ?? ''} placeholder="e.g. Refused before this decision" onChange={(e) => onChange({ ...table, acceptGaps: e.target.value ? { reason: e.target.value } : undefined }, 'gaps')} />
                  </div>
                )}
              </>
            )}
          </section>
          <section className="rounded-lg border bg-card p-3.5">
            <h4 className="flex items-center gap-2 text-[13px] font-semibold">
              {overlaps.length === 0 ? <CheckCircle2 className="h-4 w-4 text-success" /> : <AlertTriangle className="h-4 w-4 text-destructive" />}
              {overlaps.length === 0 ? (single && (table.hitPolicy === 'U' || table.hitPolicy === 'A') ? 'No rules in conflict' : `${analysis.overlaps.length} pair${analysis.overlaps.length === 1 ? '' : 's'} of rules may apply together, as the hit policy allows`) : `${overlaps.length} pair${overlaps.length === 1 ? '' : 's'} of rules in conflict`}
            </h4>
            <ul className="mt-2 space-y-1.5">
              {overlaps.slice(0, 6).map((o, i) => (
                <li key={i} className="cursor-default text-xs leading-5" data-testid="overlap" onMouseEnter={() => setHovered(new Set(o.rules))} onMouseLeave={() => setHovered(new Set())}>
                  <b>Rules {o.rules[0]} and {o.rules[1]}</b> {o.possible && 'possibly '}when {table.inputs.map((c, j) => (o.when[j] === '-' ? null : <span key={c.id} className="mr-1.5 inline-block rounded bg-muted px-1.5 font-mono text-[11px]">{c.label || c.expression} {o.when[j]}</span>))}
                </li>
              ))}
              {analysis.unreachable.map((u) => <li key={`u${u.rule}`} className="text-xs text-muted-foreground"><b>Rule {u.rule}</b> never {u.reason.startsWith('"') ? 'applies' : 'decides'}: {u.reason}</li>)}
            </ul>
          </section>
        </div>
      )}
      {form && <CellForm key={form.key} formKey={form.key} anchor={form.anchor} table={table} inputInfo={inputInfo} outputInfo={outputInfo} onSet={(row, part, col, text) => api.current.set(row, part, col, text)} onClose={() => setForm(null)} />}
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

const AddButton = ({ label, testId, onClick }: { label: string; testId: string; onClick: () => void }) => (
  <button type="button" title={label} aria-label={label} data-testid={testId} onClick={onClick} className="flex h-full min-h-[32px] w-full items-center justify-center text-muted-foreground hover:bg-foreground/5 hover:text-foreground"><Plus className="h-4 w-4" /></button>
);

interface RowApi {
  set(row: number, part: Part, col: number, text: string): void;
  onKey(e: KeyboardEvent<HTMLTextAreaElement>, row: number, part: Part, col: number): void;
  onPaste(e: ClipboardEvent, row: number, part: Part, col: number): void;
  choose(key: string, anchor: HTMLElement): void;
  menu(e: ReactMouseEvent, row: number, column?: number): void;
  dragStart(e: DragEvent, row: number): void;
  dragEnd(): void;
  dragOver(e: DragEvent, row: number): void;
  drop(e: DragEvent, row: number): void;
}
interface RowColumn { id: string; part: 'when' | 'then'; col: number; simple: boolean }

const Row = memo(function Row({ rule, i, columns, readOnly, applies, hovered, dragging, line, errors, never, open, api }: {
  rule: Table['rules'][number]; i: number; columns: RowColumn[]; readOnly: boolean; applies: boolean; hovered: boolean; dragging: boolean; line: string; errors: string; never: string | null; open: string | null; api: RefObject<RowApi>;
}) {
  const problems = errors ? (JSON.parse(errors) as Record<string, string[]>) : {};
  const firstThen = columns.findIndex((c) => c.part === 'then');
  const text = (part: Part, col: number, value: string, id?: string, simple = false) => {
    const found = id ? problems[id] : undefined;
    const key = cellKey(i, part, col);
    return (
      <div className="group/cell relative flex min-h-[36px] items-stretch">
        <CellText dataCell={key} testId={`cell-${part}`} label={`Rule ${i + 1}, ${part === 'when' ? 'condition' : part === 'then' ? 'result' : 'annotation'} ${col + 1}`} value={value} readOnly={readOnly}
          title={found?.join('\n') ?? value} placeholder={part === 'when' ? '-' : ''} onChange={(t) => api.current.set(i, part, col, t)} onKeyDown={(e) => api.current.onKey(e, i, part, col)} onPaste={(e) => api.current.onPaste(e, i, part, col)}
          className={cn(part === 'annotation' ? 'font-sans italic text-muted-foreground' : 'font-mono', value === '-' && 'text-center text-muted-foreground/60', found && 'bg-destructive/10 text-destructive', simple && 'pr-7')} />
        {found && <AlertTriangle className={cn('pointer-events-none absolute top-2.5 h-3.5 w-3.5 text-destructive', simple ? 'right-7' : 'right-1.5')} />}
        {simple && (
          <button type="button" tabIndex={-1} aria-label={`Choose ${part === 'when' ? 'condition' : 'result'} ${col + 1} of rule ${i + 1}`} data-testid="simple-edit" onClick={(e) => api.current.choose(key, e.currentTarget)}
            className={cn('absolute right-1 top-1.5 flex h-6 w-6 items-center justify-center rounded bg-card/80 text-muted-foreground opacity-0 hover:bg-muted hover:text-foreground focus:opacity-100 group-focus-within/cell:opacity-100 group-hover/cell:opacity-100', open === key && 'opacity-100')}><SlidersHorizontal className="h-3.5 w-3.5" /></button>
        )}
      </div>
    );
  };
  return (
    <tr data-testid="rule" data-matched={applies || undefined} className={cn(applies && 'bg-success/10', hovered && 'bg-destructive/10', dragging && 'opacity-40', line)} onDragOver={(e) => api.current.dragOver(e, i)} onDrop={(e) => api.current.drop(e, i)}>
      <td className="border border-foreground/25 bg-muted/40 p-0 text-center text-xs tabular-nums text-muted-foreground" onContextMenu={(e) => api.current.menu(e, i)}>
        <div className={cn('group/row relative flex h-9 items-center justify-center', !readOnly && 'cursor-grab')} draggable={!readOnly} onDragStart={(e) => api.current.dragStart(e, i)} onDragEnd={() => api.current.dragEnd()} title={never ? `Never ${never.startsWith('"') ? 'applies' : 'decides'}: ${never}` : 'Drag to move, right-click for more'}>
          {!readOnly && <GripVertical className="pointer-events-none absolute left-0 h-3.5 w-3.5 opacity-0 group-hover/row:opacity-60" />}
          <button type="button" aria-label={`Rule ${i + 1}`} data-testid="rule-menu" className={cn('px-1', never && 'text-warning underline decoration-dotted')} onClick={(e) => api.current.menu(e, i)}>{i + 1}</button>
        </div>
      </td>
      {columns.map((c, n) => (
        <Fragment key={c.id}>
          {n === firstThen && !readOnly && <td className="border border-foreground/20 bg-muted/20" />}
          <td className={cn('border border-foreground/20 p-0 align-top', c.part === 'then' && 'bg-primary/[0.03]', n === firstThen && 'border-l-[3px] border-l-double border-l-foreground/50')} onContextMenu={(e) => api.current.menu(e, i, n)}>{text(c.part, c.col, rule[c.part][c.col] ?? '', c.id, c.simple)}</td>
        </Fragment>
      ))}
      {!readOnly && <td className="border border-foreground/20 bg-primary/[0.03]" />}
      <td className="border border-foreground/20 p-0 align-top" onContextMenu={(e) => api.current.menu(e, i)}>{text('annotation', 0, rule.annotation ?? '')}</td>
    </tr>
  );
});

/** Choosing the value of a cell, beside it. */
function CellForm({ formKey, anchor, table, inputInfo, outputInfo, onSet, onClose }: { formKey: string; anchor: HTMLElement; table: Table; inputInfo: ColumnInfo[]; outputInfo: ColumnInfo[]; onSet: (row: number, part: Part, col: number, text: string) => void; onClose: () => void }) {
  const [row, part, col] = [Number(formKey.split(':')[0]), formKey.split(':')[1] as Part, Number(formKey.split(':')[2])];
  const rule = table.rules[row];
  const info = part === 'when' ? inputInfo[col] : outputInfo[col];
  const ref = useRef({ getBoundingClientRect: () => anchor.getBoundingClientRect() });
  if (!rule || !info || part === 'annotation' || !(hasSimpleForm(info.type) || info.values)) return null;
  const value = rule[part][col] ?? '';
  const set = (t: string) => onSet(row, part, col, t);
  return (
    <Popover open onOpenChange={(o) => { if (!o) onClose(); }}>
      <PopoverAnchor virtualRef={ref as never} />
      <PopoverContent align="end" className="w-72 p-3">
        <p className="mb-2 truncate text-xs font-semibold">{part === 'when' ? table.inputs[col].label || table.inputs[col].expression : table.outputs[col].label || table.outputs[col].name || 'Result'} <span className="font-normal text-muted-foreground">{info.type}</span></p>
        {part === 'when' ? <ConditionForm value={value} column={info} onChange={set} /> : <ResultForm value={value} column={info} onChange={set} />}
      </PopoverContent>
    </Popover>
  );
}

const SIZES_ITSELF = typeof CSS !== 'undefined' && CSS.supports('field-sizing', 'content');
/** The text of a cell, as tall as it needs. */
function CellText({ dataCell, testId, label, value, readOnly, title, placeholder, onChange, onKeyDown, onPaste, className }: {
  dataCell: string; testId: string; label: string; value: string; readOnly: boolean; title: string; placeholder: string; onChange: (text: string) => void; onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void; onPaste: (e: ClipboardEvent) => void; className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // Only what may need several lines is measured, where the browser does not do it.
  useLayoutEffect(() => { const el = ref.current; if (el && !SIZES_ITSELF && (value.length > 28 || value.includes('\n'))) { el.style.height = 'auto'; el.style.height = `${Math.max(36, el.scrollHeight)}px`; } }, [value]);
  return (
    <textarea ref={ref} data-cell={dataCell} data-testid={testId} aria-label={label} rows={1} value={value} readOnly={readOnly} spellCheck={false} title={title} placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} onPaste={onPaste} style={{ width: `${Math.min(34, Math.max(13, value.length + 4))}ch`, minWidth: '100%', minHeight: 36, ...(SIZES_ITSELF ? ({ fieldSizing: 'content' } as object) : {}) }}
      className={cn('block resize-none overflow-hidden bg-transparent px-2.5 py-2 text-[12.5px] leading-5 outline-none placeholder:text-center placeholder:text-muted-foreground/40 focus:bg-background focus:ring-2 focus:ring-inset focus:ring-primary', className)} />
  );
}

function HeaderCell({ kind, title, subtitle, errors, readOnly, className, onContextMenu, drag, over, children }: {
  kind: 'input' | 'output'; title: string; subtitle?: string; errors: string[]; readOnly: boolean; className?: string; onContextMenu: (e: ReactMouseEvent) => void; drag: object; over: object; children: ReactNode;
}) {
  const inner = (
    <span className="block px-2.5 pb-1.5 pt-0.5 text-left">
      <span className={cn('block truncate text-[13px] font-semibold leading-tight', errors.length && 'text-destructive', title === 'Click to choose' && 'italic text-muted-foreground')}>{title}</span>
      <span className="mt-0.5 block truncate font-mono text-[10.5px] font-normal text-muted-foreground">{subtitle}</span>
    </span>
  );
  return (
    <th className={cn('min-w-[8rem] max-w-[17rem] border border-t-0 border-foreground/25 p-0 align-bottom', className)} title={errors.join('\n') || undefined} onContextMenu={onContextMenu} {...over}>
      {readOnly ? inner : <Popover><PopoverTrigger asChild><button type="button" className="w-full hover:bg-foreground/5" data-testid={`column-${kind}`} {...drag}>{inner}</button></PopoverTrigger><PopoverContent className="w-80" align="start">{children}</PopoverContent></Popover>}
    </th>
  );
}

function ContextMenu({ menu, onClose }: { menu: Menu; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ x: menu.x, y: menu.y });
  useLayoutEffect(() => { const r = ref.current?.getBoundingClientRect(); if (r) setAt({ x: Math.min(menu.x, window.innerWidth - r.width - 8), y: Math.min(menu.y, window.innerHeight - r.height - 8) }); }, [menu]);
  useEffect(() => {
    const close = (e: Event) => { if (!ref.current?.contains(e.target as globalThis.Node)) onClose(); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('scroll', close, true); window.removeEventListener('keydown', esc); };
  }, [onClose]);
  return (
    <div ref={ref} role="menu" data-testid="table-menu" className="fixed z-50 flex gap-1 rounded-md border bg-popover p-1 text-[13px] shadow-raised" style={{ left: at.x, top: at.y }}>
      {menu.groups.map((g) => (
        <div key={g.title} className="min-w-[9.5rem]">
          <p className="px-2 py-1 text-[11px] font-semibold text-muted-foreground">{g.title}</p>
          {g.items.map((i) => <button key={i.label} type="button" role="menuitem" disabled={i.disabled} onClick={() => { onClose(); i.run?.(); }} className={cn('block w-full rounded px-2 py-1 text-left hover:bg-muted disabled:opacity-40', i.danger && 'text-destructive')}>{i.label}</button>)}
        </div>
      ))}
    </div>
  );
}

interface FormField { key: string; label: string; value: string; hint?: string; mono?: boolean; options?: string[]; suggestions?: string[] }
function ColumnForm({ fields, onChange }: { fields: FormField[]; onChange: (key: string, value: string | undefined) => void }) {
  return (
    <div className="space-y-2.5">
      {fields.map((f) => (
        <div key={f.key} className="space-y-1">
          <Label htmlFor={`col-${f.key}`} className="text-xs">{f.label}</Label>
          {f.options ? (
            <select id={`col-${f.key}`} value={f.value} onChange={(e) => onChange(f.key, e.target.value || undefined)} className="h-8 w-full rounded-md border border-input bg-background px-2 text-[13px]"><option value="">—</option>{f.options.map((o) => <option key={o} value={o}>{o}</option>)}</select>
          ) : (
            <Input id={`col-${f.key}`} value={f.value} list={f.suggestions ? `sg-${f.key}` : undefined} className={cn('h-8 text-[13px]', f.mono && 'font-mono text-xs')} onChange={(e) => onChange(f.key, f.key === 'expression' ? e.target.value : e.target.value || undefined)} />
          )}
          {f.key === 'allowedValues' && <ValueChips text={f.value} onChange={(t) => onChange(f.key, t || undefined)} />}
          {f.suggestions && <datalist id={`sg-${f.key}`}>{f.suggestions.map((s) => <option key={s} value={s} />)}</datalist>}
          {f.hint && <p className="text-[11px] text-muted-foreground">{f.hint}</p>}
        </div>
      ))}
    </div>
  );
}

/** Predefined values as chips, when they are texts. */
export function ValueChips({ text, onChange }: { text: string; onChange: (text: string) => void }) {
  const values = text.trim() ? enumValues(text) : [];
  const [draft, setDraft] = useState('');
  if (!values) return null;
  const put = (list: string[]) => onChange(list.map((v) => JSON.stringify(v)).join(', '));
  const add = () => { const v = draft.trim(); if (v && !values.includes(v)) put([...values, v]); setDraft(''); };
  return (
    <div className="flex flex-wrap items-center gap-1">
      {values.map((v) => <span key={v} className="inline-flex items-center gap-0.5 rounded bg-muted py-0.5 pl-1.5 pr-0.5 text-[11.5px]">{v}<button type="button" aria-label={`Remove ${v}`} onClick={() => put(values.filter((x) => x !== v))}><X className="h-3 w-3" /></button></span>)}
      <input value={draft} aria-label="Add a value" placeholder="add a value" className="h-6 w-24 rounded border border-dashed bg-transparent px-1.5 text-[11.5px] outline-none" onChange={(e) => setDraft(e.target.value)} onBlur={add} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
    </div>
  );
}
