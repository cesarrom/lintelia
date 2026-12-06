import jsonata from 'jsonata';
import { useEffect, useRef, useState } from 'react';

/**
 * Expressions of the app, as the designer writes them: `= <JSONata>`, `{{ path | format }}` inside text, or a literal.
 * For display only: what a client may read and do is decided by the API.
 */
export type Scope = Record<string, any>;

const compiled = new Map<string, ReturnType<typeof jsonata> | null>();
function compile(expression: string) {
  if (!compiled.has(expression)) {
    try { compiled.set(expression, jsonata(expression)); } catch { compiled.set(expression, null); }
  }
  return compiled.get(expression) ?? null;
}

const bindingsOf = (scope: Scope) => ({ me: scope.me, records: scope.records, params: scope.params ?? {}, item: scope.item });

export async function evaluate(expression: string, input: unknown, scope: Scope = {}): Promise<unknown> {
  const source = expression.trim().replace(/^=\s*/, '');
  const program = source ? compile(source) : null;
  if (!program) return undefined;
  try {
    const value = await program.evaluate(input, bindingsOf(scope));
    return Array.isArray(value) ? Array.from(value) : value;
  } catch { return undefined; }
}

export const isExpression = (value: unknown): value is string => typeof value === 'string' && value.trim().startsWith('=');
const display = (value: unknown) => (value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value));

const FORMATS: Record<string, (value: unknown) => string> = {
  money: (v) => (v !== '' && v !== null && Number.isFinite(Number(v)) ? Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : display(v)),
  number: (v) => (v !== '' && v !== null && Number.isFinite(Number(v)) ? Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }) : display(v)),
  date: (v) => { const d = new Date(String(v)); return v && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' }) : display(v); },
  upper: (v) => display(v).toUpperCase(),
};

export async function renderTemplate(text: string, scope: Scope): Promise<string> {
  if (!text.includes('{{')) return text;
  const parts = text.split(/(\{\{[^}]+\}\})/g);
  const out = await Promise.all(parts.map(async (part) => {
    const match = part.match(/^\{\{\s*([^}]+?)\s*\}\}$/);
    if (!match) return part;
    const pipe = match[1].match(/^(.*)\|\s*([a-z]+)\s*$/);
    const format = pipe && FORMATS[pipe[2]] ? FORMATS[pipe[2]] : null;
    const value = await evaluate(format ? pipe![1] : match[1], scope, scope);
    return format ? format(value) : display(value);
  }));
  return out.join('');
}

export async function resolveValue(value: unknown, scope: Scope): Promise<unknown> {
  if (isExpression(value)) return evaluate(value, scope, scope);
  if (typeof value === 'string' && value.includes('{{')) return renderTemplate(value, scope);
  return value;
}

/** What item expressions read: the item's own fields, plus `item`, `me`, `records`, `params`. */
export function itemInput(item: unknown, scope: Scope): Scope {
  const fields = item && typeof item === 'object' && !Array.isArray(item) ? (item as Scope) : {};
  return { me: scope.me, records: scope.records, params: scope.params, ...fields, item };
}
export async function resolveItemValue(value: unknown, item: unknown, scope: Scope): Promise<unknown> {
  const input = itemInput(item, scope);
  const itemScope = { ...scope, item };
  if (isExpression(value)) return evaluate(value, input, itemScope);
  if (typeof value === 'string' && value.includes('{{')) return renderTemplate(value, { ...input, ...itemScope });
  return value;
}
export async function filterItems<T>(items: T[], filter: unknown, scope: Scope): Promise<T[]> {
  if (typeof filter !== 'string' || !filter.trim()) return items;
  const keep = await Promise.all(items.map(async (item) => Boolean(await evaluate(filter, itemInput(item, scope), { ...scope, item }))));
  return items.filter((_, i) => keep[i]);
}
export async function resolveProps(props: Record<string, any>, scope: Scope): Promise<Record<string, any>> {
  const entries = await Promise.all(Object.entries(props).map(async ([key, value]) => [key, await resolveValue(value, scope)] as const));
  return Object.fromEntries(entries);
}

/** Run a computation when its (JSON-comparable) inputs change; `undefined` until the first result. */
export function useResolved<T>(compute: () => Promise<T>, inputs: unknown[]): T | undefined {
  const [state, setState] = useState<{ value: T } | undefined>(undefined);
  const generation = useRef(0);
  const key = JSON.stringify(inputs);
  useEffect(() => {
    const mine = ++generation.current;
    compute().then((value) => { if (mine === generation.current) setState({ value }); }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state?.value;
}

/** True when the (optional) rule holds; hidden until it was evaluated. */
export function useVisible(rule: string | undefined, scope: Scope) {
  const visible = useResolved(async () => (rule?.trim() ? Boolean(await evaluate(rule, scope, scope)) : true), [rule, scope]);
  return rule?.trim() ? visible === true : true;
}
