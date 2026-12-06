import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

/** What a column holds, for editing its cells without writing FEEL. */
export interface ColumnInfo { type: string; values: string[] | null; optional?: boolean }

type Simple =
  | { kind: 'any' } | { kind: 'missing' }
  | { kind: 'values'; not: boolean; values: string[] }
  | { kind: 'compare'; op: '=' | '<' | '<=' | '>' | '>='; value: string }
  | { kind: 'range'; from: string; to: string; openFrom: boolean; openTo: boolean }
  | { kind: 'boolean'; value: boolean };

const NUMBER = '-?\\d+(?:\\.\\d+)?';
const DATE = '(?:date\\("\\d{4}-\\d{2}-\\d{2}"\\)|@"\\d{4}-\\d{2}-\\d{2}")';
const bareDate = (s: string) => /\d{4}-\d{2}-\d{2}/.exec(s)?.[0] ?? s;

/** A cell as its simple form, when it is one. */
export function parseSimple(text: string, type: string): Simple | null {
  const t = text.trim();
  if (t === '' || t === '-') return { kind: 'any' };
  if (t === 'null') return { kind: 'missing' };
  if (type === 'boolean') return t === 'true' || t === 'false' ? { kind: 'boolean', value: t === 'true' } : null;
  const literal = type === 'date' ? DATE : NUMBER;
  const bare = type === 'date' ? bareDate : (s: string) => s;
  if (['number', 'integer', 'date'].includes(type)) {
    let m = new RegExp(`^(<=|>=|<|>|=)?\\s*(${literal})$`).exec(t);
    if (m) return { kind: 'compare', op: (m[1] as '=') ?? '=', value: bare(m[2]) };
    m = new RegExp(`^([\\[(\\]])\\s*(${literal})\\s*\\.\\.\\s*(${literal})\\s*([\\])\\[])$`).exec(t);
    return m ? { kind: 'range', from: bare(m[2]), to: bare(m[3]), openFrom: m[1] !== '[', openTo: m[4] !== ']' } : null;
  }
  if (type === 'string') {
    const not = /^not\((.*)\)$/s.exec(t);
    const body = not ? not[1] : t;
    const parts = body.match(/"(?:[^"\\]|\\.)*"/g) ?? [];
    return parts.length && body.replace(/"(?:[^"\\]|\\.)*"/g, '').replace(/[\s,]/g, '') === '' ? { kind: 'values', not: !!not, values: parts.map((p) => JSON.parse(p) as string) } : null;
  }
  return null;
}

/** The FEEL of a simple form. */
export function simpleText(s: Simple, type: string): string {
  const literal = (v: string) => (type === 'date' ? `date("${v}")` : v);
  switch (s.kind) {
    case 'any': return '-';
    case 'missing': return 'null';
    case 'boolean': return String(s.value);
    case 'values': { const list = s.values.map((v) => JSON.stringify(v)).join(', '); return !s.values.length ? '-' : s.not ? `not(${list})` : list; }
    case 'compare': return !s.value ? '-' : s.op === '=' ? literal(s.value) : `${s.op} ${literal(s.value)}`;
    default: return s.from && s.to ? `${s.openFrom ? '(' : '['}${literal(s.from)}..${literal(s.to)}${s.openTo ? ')' : ']'}` : '-';
  }
}

export const hasSimpleForm = (type: string) => ['number', 'integer', 'date', 'string', 'boolean'].includes(type);

/** A condition, chosen instead of written. */
export function ConditionForm({ value, column, onChange }: { value: string; column: ColumnInfo; onChange: (text: string) => void }) {
  const { type } = column;
  const parsed = parseSimple(value, type);
  const [s, setS] = useState<Simple>(parsed ?? { kind: 'any' });
  // What is half chosen ("between", without its ends) is not yet a cell.
  useEffect(() => { const p = parseSimple(value, type); if (p) setS((now) => (simpleText(now, type) === value.trim() ? now : p)); }, [value, type]);
  const put = (next: Simple) => { setS(next); onChange(simpleText(next, type)); };
  const field = type === 'date' ? 'date' : 'number';
  const modes: Array<[string, string]> = [
    ['any', 'Any value'],
    ...(type === 'boolean' ? [['boolean', 'Is']] : type === 'string' ? [['values', 'Is one of'], ['not', 'Is none of']] : [['compare', 'Compare'], ['range', 'Between']]) as Array<[string, string]>,
    ...(column.optional ? [['missing', 'Is missing']] as Array<[string, string]> : []),
  ];
  const mode = s.kind === 'values' && s.not ? 'not' : s.kind;
  return (
    <div className="space-y-2.5" data-testid="condition-form">
      {!parsed && <p className="rounded-md bg-muted px-2 py-1.5 text-[11.5px] text-muted-foreground">This cell is an expression. Choosing here replaces it.</p>}
      <div className="flex flex-wrap gap-1">
        {modes.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={mode === key} className={cn('rounded-md border px-2 py-1 text-xs', mode === key ? 'border-primary bg-primary/10 text-primary' : 'hover:bg-muted')}
            onClick={() => put(key === 'any' ? { kind: 'any' } : key === 'missing' ? { kind: 'missing' } : key === 'boolean' ? { kind: 'boolean', value: true } : key === 'values' || key === 'not' ? { kind: 'values', not: key === 'not', values: s.kind === 'values' ? s.values : [] }
              : key === 'compare' ? { kind: 'compare', op: '=', value: s.kind === 'range' ? s.from : '' } : { kind: 'range', from: s.kind === 'compare' ? s.value : '', to: '', openFrom: false, openTo: false })}>{label}</button>
        ))}
      </div>
      {s.kind === 'boolean' && <div className="flex gap-4 text-[13px]">{[true, false].map((v) => <label key={String(v)} className="flex items-center gap-1.5"><input type="radio" checked={s.value === v} onChange={() => put({ kind: 'boolean', value: v })} />{v ? 'Yes' : 'No'}</label>)}</div>}
      {s.kind === 'compare' && (
        <div className="flex gap-2">
          <select aria-label="Operator" value={s.op} onChange={(e) => put({ ...s, op: e.target.value as '=' })} className="h-8 rounded-md border border-input bg-background px-2 text-[13px]">
            {([['=', 'equals'], ['<', 'less than'], ['<=', 'at most'], ['>', 'more than'], ['>=', 'at least']] as const).map(([op, label]) => <option key={op} value={op}>{op === '=' ? '=' : op} {label}</option>)}
          </select>
          <Input aria-label="Value" type={field} step="any" className="h-8 text-[13px]" value={s.value} onChange={(e) => put({ ...s, value: e.target.value })} />
        </div>
      )}
      {s.kind === 'range' && (
        <div className="space-y-1.5">
          {(['from', 'to'] as const).map((end) => (
            <div key={end} className="flex items-center gap-2">
              <Label className="w-9 text-xs text-muted-foreground">{end === 'from' ? 'From' : 'To'}</Label>
              <Input aria-label={end === 'from' ? 'From' : 'To'} type={field} step="any" className="h-8 text-[13px]" value={s[end]} onChange={(e) => put({ ...s, [end]: e.target.value })} />
              <label className="flex shrink-0 items-center gap-1 text-[11.5px]"><input type="checkbox" checked={end === 'from' ? !s.openFrom : !s.openTo} onChange={(e) => put(end === 'from' ? { ...s, openFrom: !e.target.checked } : { ...s, openTo: !e.target.checked })} />included</label>
            </div>
          ))}
        </div>
      )}
      {s.kind === 'values' && (column.values
        ? <div className="max-h-48 space-y-1 overflow-y-auto">{column.values.map((v) => <label key={v} className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={s.values.includes(v)} onChange={(e) => put({ ...s, values: e.target.checked ? column.values!.filter((x) => x === v || s.values.includes(x)) : s.values.filter((x) => x !== v) })} />{v}</label>)}</div>
        : <Input aria-label="Values" className="h-8 text-[13px]" placeholder="separated by commas" defaultValue={s.values.join(', ')} onChange={(e) => put({ ...s, values: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />)}
    </div>
  );
}

/** A result, chosen instead of written. */
export function ResultForm({ value, column, onChange }: { value: string; column: ColumnInfo; onChange: (text: string) => void }) {
  const t = value.trim();
  if (column.values) {
    return <div className="max-h-52 space-y-1 overflow-y-auto" data-testid="result-form">{column.values.map((v) => <label key={v} className="flex items-center gap-2 text-[13px]"><input type="radio" checked={t === JSON.stringify(v)} onChange={() => onChange(JSON.stringify(v))} />{v}</label>)}</div>;
  }
  if (column.type === 'boolean') return <div className="flex gap-4 text-[13px]" data-testid="result-form">{['true', 'false'].map((v) => <label key={v} className="flex items-center gap-1.5"><input type="radio" checked={t === v} onChange={() => onChange(v)} />{v === 'true' ? 'Yes' : 'No'}</label>)}</div>;
  if (column.type === 'date') return <Input data-testid="result-form" aria-label="Value" type="date" className="h-8 text-[13px]" value={/\d{4}-\d{2}-\d{2}/.exec(t)?.[0] ?? ''} onChange={(e) => onChange(e.target.value ? `date("${e.target.value}")` : '')} />;
  if (['number', 'integer'].includes(column.type)) return <Input data-testid="result-form" aria-label="Value" type="number" step="any" className="h-8 text-[13px]" value={/^-?\d+(\.\d+)?$/.test(t) ? t : ''} placeholder={t || '0'} onChange={(e) => onChange(e.target.value)} />;
  const text = /^"(?:[^"\\]|\\.)*"$/.test(t) ? (JSON.parse(t) as string) : '';
  return <Input data-testid="result-form" aria-label="Text" className="h-8 text-[13px]" value={text} placeholder={t && !text ? 'This cell is an expression' : 'Text'} onChange={(e) => onChange(e.target.value === '' ? '' : JSON.stringify(e.target.value))} />;
}
