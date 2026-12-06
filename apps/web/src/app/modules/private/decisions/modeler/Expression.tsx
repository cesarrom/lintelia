import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import { parseExpression } from '@repo/dmn';
import { cn } from '@/lib/utils';

const FUNCTIONS = [
  'abs', 'all', 'any', 'append', 'ceiling', 'concatenate', 'contains', 'count', 'date', 'date and time', 'decimal', 'distinct values', 'duration', 'ends with', 'even', 'exp', 'extract', 'flatten', 'floor', 'get entries', 'get value', 'index of', 'insert before',
  'is', 'list contains', 'list replace', 'log', 'lower case', 'matches', 'max', 'mean', 'median', 'min', 'mode', 'modulo', 'not', 'number', 'odd', 'product', 'remove', 'replace', 'reverse', 'round half even', 'round half up', 'sort', 'split', 'sqrt', 'starts with', 'stddev', 'string',
  'string join', 'string length', 'sublist', 'substring', 'substring after', 'substring before', 'sum', 'time', 'union', 'upper case', 'years and months duration',
];
const KEYWORDS = ['if … then … else …', 'for … in … return …', 'some … in … satisfies …', 'every … in … satisfies …', 'instance of', 'between … and …'];

/** A FEEL expression: names and functions are proposed as one types, mistakes are shown where they are. */
export function ExpressionEditor({ value, onChange, names, readOnly, label = 'Expression', rows = 3, testId = 'literal', placeholder }: {
  value: string; onChange: (text: string) => void; names: string[]; readOnly?: boolean; label?: string; rows?: number; testId?: string; placeholder?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [at, setAt] = useState<number | null>(null);
  const [pick, setPick] = useState(0);
  const error = useMemo(() => {
    if (!value.trim()) return null;
    try { parseExpression(value, { names, members: [] }); return null; } catch (e) { return (e as Error).message; }
  }, [value, names]);
  const before = at === null ? '' : value.slice(0, at);
  const word = /[\p{L}_][\p{L}\p{N}_ ]*$/u.exec(before)?.[0] ?? '';
  // The end of what is typed may be the beginning of a name of several words.
  const options = useMemo(() => {
    if (at === null || word.trim().length < 1) return [];
    const tails = word.split(/\s+/).map((_, i, all) => all.slice(i).join(' ')).filter((t) => t.length > 0);
    const all = [...names.map((n) => ({ text: n, kind: 'name' })), ...FUNCTIONS.map((f) => ({ text: `${f}()`, kind: 'function' })), ...KEYWORDS.map((k) => ({ text: k, kind: 'keyword' }))];
    for (const tail of tails) {
      const found = all.filter((o) => o.text.toLowerCase().startsWith(tail.toLowerCase()) && o.text.toLowerCase() !== tail.toLowerCase());
      if (found.length) return found.slice(0, 8).map((o) => ({ ...o, tail }));
    }
    return [];
  }, [at, word, names]);
  const choose = (o: { text: string; tail: string }) => {
    const start = at! - o.tail.length;
    const text = o.text.replace(/ … /g, '  ').replace(' …', ' ');
    const next = value.slice(0, start) + text + value.slice(at!);
    onChange(next);
    const caret = start + (text.endsWith('()') ? text.length - 1 : text.length);
    setAt(null);
    setTimeout(() => { ref.current?.focus(); ref.current?.setSelectionRange(caret, caret); }, 0);
  };
  const onKey = (e: KeyboardEvent) => {
    if (!options.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setPick((pick + 1) % options.length); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setPick((pick - 1 + options.length) % options.length); }
    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); choose(options[Math.min(pick, options.length - 1)]); }
    if (e.key === 'Escape') setAt(null);
  };
  return (
    <div className="relative">
      <textarea ref={ref} data-testid={testId} aria-label={label} rows={Math.min(14, Math.max(rows, value.split('\n').length + 1))} spellCheck={false} readOnly={readOnly} value={value} placeholder={placeholder}
        onChange={(e) => { onChange(e.target.value); setAt(e.target.selectionStart); setPick(0); }} onKeyDown={onKey} onBlur={() => setTimeout(() => setAt(null), 150)} onClick={() => setAt(null)}
        className={cn('w-full resize-y rounded-md border border-foreground/25 bg-card px-3 py-2.5 font-mono text-[13px] leading-6 outline-none focus:ring-2 focus:ring-primary', error && 'border-destructive/60')} />
      {options.length > 0 && !readOnly && (
        <ul role="listbox" className="absolute left-2 top-full z-30 -mt-1 w-72 overflow-hidden rounded-md border bg-popover py-1 text-[13px] shadow-raised" data-testid="feel-suggestions">
          {options.map((o, i) => <li key={o.text} role="option" aria-selected={i === pick} className={cn('flex cursor-pointer items-center justify-between px-2.5 py-1', i === pick && 'bg-muted')} onMouseDown={(e) => { e.preventDefault(); choose(o); }}><code>{o.text}</code><span className="text-[10.5px] text-muted-foreground">{o.kind}</span></li>)}
        </ul>
      )}
      {error && <p className="mt-1 flex items-start gap-1.5 text-xs text-destructive"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{error}</p>}
    </div>
  );
}
