import type { TypeExpr, UnaryTests } from '../feel/ast';
import { parseType, parseUnaryTests } from '../feel/parser';
import { evaluateTests, Runtime, Scope } from '../feel/evaluator';
import { FeelContext, FeelRange, fromJson, isFunction, isNumber, kindOf, num, temporalOf, toFeel, type FeelValue } from './temporal';
import { normalizeName } from '../feel/lexer';
import type { ItemDefinition } from './schema';

/** Names of the built-in types, with the aliases other tools write. */
const ALIASES: Record<string, string> = {
  dateTime: 'date and time', 'date and time': 'date and time', dayTimeDuration: 'days and time duration', yearMonthDuration: 'years and months duration',
  'days and time duration': 'days and time duration', 'years and months duration': 'years and months duration', daysAndTimeDuration: 'days and time duration', yearsAndMonthsDuration: 'years and months duration',
  number: 'number', string: 'string', boolean: 'boolean', date: 'date', time: 'time', integer: 'integer', int: 'integer', long: 'number', double: 'number', decimal: 'number',
  Any: 'Any', any: 'Any', context: 'context', list: 'list', range: 'range', function: 'function', duration: 'duration', Null: 'Null',
};
export const BASIC_TYPES = ['string', 'number', 'integer', 'boolean', 'date', 'time', 'date and time', 'days and time duration', 'years and months duration', 'context', 'Any'] as const;

export interface ResolvedType {
  /** Built-in kind, or `structure`. */
  base: string;
  collection: boolean;
  /** Constraints, from the innermost definition out. */
  allowed: Array<{ source: string; tests: UnaryTests; onItems: boolean }>;
  members: Map<string, ResolvedType> | null;
  of: ResolvedType | null;
  name: string;
}

export const ANY: ResolvedType = { base: 'Any', collection: false, allowed: [], members: null, of: null, name: 'Any' };

export class TypeRegistry {
  private readonly definitions = new Map<string, ItemDefinition>();
  private readonly cache = new Map<string, ResolvedType>();
  readonly problems: Array<{ type: string; message: string }> = [];
  /** Every member name of every structure (how the parser recognises `Monthly Income` after a dot). */
  readonly memberNames = new Set<string>();

  constructor(items: ItemDefinition[]) {
    for (const item of items) {
      const n = normalizeName(item.name);
      if (this.definitions.has(n) || n in ALIASES) this.problems.push({ type: n, message: `the type "${n}" is defined twice or has the name of a built-in type` });
      else this.definitions.set(n, item);
      const collect = (i: ItemDefinition) => i.components?.forEach((c) => { this.memberNames.add(normalizeName(c.name)); collect(c); });
      collect(item);
    }
    for (const n of this.definitions.keys()) this.resolve(n);
  }

  get names() { return [...this.definitions.keys()]; }

  resolve(reference: string | undefined, where?: (message: string) => void): ResolvedType {
    if (!reference || !reference.trim()) return ANY;
    const ref = normalizeName(reference);
    const cached = this.cache.get(ref);
    if (cached) return cached;
    let type: TypeExpr;
    try { type = parseType(ref); } catch { where?.(`"${ref}" is not a type`); return ANY; }
    const resolved = this.fromExpr(type, where, []);
    if (resolved !== ANY || ref === 'Any') this.cache.set(ref, resolved);
    return resolved;
  }

  private fromExpr(type: TypeExpr, where: ((m: string) => void) | undefined, path: string[]): ResolvedType {
    if (type.kind === 'list') return { base: 'list', collection: true, allowed: [], members: null, of: this.fromExpr(type.of, where, path), name: `list<…>` };
    if (type.kind === 'range' || type.kind === 'function') return { ...ANY, base: type.kind, name: type.kind };
    if (type.kind === 'context') return { base: 'structure', collection: false, allowed: [], members: new Map(type.members.map((m) => [m.name, this.fromExpr(m.type, where, path)])), of: null, name: 'context' };
    if (type.kind !== 'named') return ANY;
    // A prefix (`feel:number`, `t.Applicant`) belongs to another tool's notation.
    const alias = ALIASES[type.name] ?? ALIASES[type.name.replace(/^feel[.:]/, '')];
    if (alias) return alias === 'Any' ? ANY : { ...ANY, base: alias, name: alias, collection: alias === 'list' };
    const definition = this.definitions.get(type.name) ?? this.definitions.get(type.name.split('.').pop()!);
    if (!definition) { where?.(`the type "${type.name}" is not defined`); return ANY; }
    if (path.includes(definition.name)) { this.problems.push({ type: definition.name, message: `the type "${definition.name}" refers to itself` }); return ANY; }
    return this.fromDefinition(definition, [...path, definition.name]);
  }

  private fromDefinition(item: ItemDefinition, path: string[]): ResolvedType {
    const complain = (message: string) => this.problems.push({ type: item.name, message: `type "${item.name}": ${message}` });
    let resolved: ResolvedType;
    if (item.components?.length) {
      resolved = { base: 'structure', collection: false, allowed: [], of: null, name: item.name, members: new Map(item.components.map((c) => [normalizeName(c.name), this.fromDefinition(c, path)])) };
    } else if (item.type) {
      let type: TypeExpr | null = null;
      try { type = parseType(normalizeName(item.type)); } catch { complain(`"${item.type}" is not a type`); }
      resolved = type ? { ...this.fromExpr(type, complain, path), name: item.name } : ANY;
    } else resolved = { ...ANY, name: item.name };
    const allowed = item.allowedValues?.trim() ? parseAllowed(item.allowedValues, complain) : null;
    if (item.collection) {
      const of = allowed ? { ...resolved, allowed: [...resolved.allowed, { source: item.allowedValues!, tests: allowed, onItems: false }] } : resolved;
      return { base: 'list', collection: true, allowed: [], members: null, of, name: item.name };
    }
    return allowed ? { ...resolved, allowed: [...resolved.allowed, { source: item.allowedValues!, tests: allowed, onItems: false }] } : resolved;
  }
}

export function parseAllowed(source: string, complain: (message: string) => void): UnaryTests | null {
  try {
    const { ast, unknown } = parseUnaryTests(source);
    if (unknown.length) { complain(`the allowed values use "${unknown[0].name}", which is not a value (texts go between double quotes)`); return null; }
    return ast;
  } catch (error) { complain(`allowed values: ${(error as Error).message}`); return null; }
}

export type Coerced = { ok: true; value: FeelValue } | { ok: false; message: string };

/**
 * A JSON value as a value of a type. Strict: texts are not turned into numbers (`"5000"` is not an amount): a silent
 * conversion is a decision taken on something nobody declared. Dates, times and durations are read from ISO text.
 */
export function coerceInput(json: unknown, type: ResolvedType, label: string): Coerced {
  if (json === null || json === undefined) return { ok: true, value: null };
  if (type.collection || type.base === 'list') {
    if (!Array.isArray(json)) return { ok: false, message: `${label} expects a list, got ${describe(json)}` };
    const out: FeelValue[] = [];
    for (let i = 0; i < json.length; i++) {
      const item = coerceInput(json[i], type.of ?? ANY, `${label}[${i + 1}]`);
      if (!item.ok) return item;
      out.push(item.value);
    }
    return check(out, type, label);
  }
  if (type.members) {
    if (typeof json !== 'object' || Array.isArray(json)) return { ok: false, message: `${label} expects ${type.name}, got ${describe(json)}` };
    const out = new FeelContext();
    const record = json as Record<string, unknown>;
    for (const [key, member] of type.members) {
      const value = Object.prototype.hasOwnProperty.call(record, key) ? record[key] : null;
      const inner = coerceInput(value, member, `${label}.${key}`);
      if (!inner.ok) return inner;
      out.set(key, inner.value);
    }
    for (const key of Object.keys(record)) if (!type.members.has(key)) out.set(key, fromJson(record[key]));
    return check(out, type, label);
  }
  switch (type.base) {
    case 'Any': case 'context': case 'range': case 'function': return type.base === 'context' && (typeof json !== 'object' || Array.isArray(json)) ? { ok: false, message: `${label} expects a structure, got ${describe(json)}` } : check(fromJson(json), type, label);
    case 'string': return typeof json === 'string' ? check(json, type, label) : { ok: false, message: `${label} expects a text, got ${describe(json)}` };
    case 'boolean': return typeof json === 'boolean' ? check(json, type, label) : { ok: false, message: `${label} expects true or false, got ${describe(json)}` };
    case 'number': case 'integer': {
      if (typeof json !== 'number' || !Number.isFinite(json)) return { ok: false, message: `${label} expects a number, got ${describe(json)}` };
      const value = num(json);
      if (type.base === 'integer' && !value.isInteger()) return { ok: false, message: `${label} expects a whole number, got ${describe(json)}` };
      return check(value, type, label);
    }
    default: {
      const value = typeof json === 'string' ? temporalOf(json, type.base) : null;
      return value === null ? { ok: false, message: `${label} expects a ${type.base} (ISO text), got ${describe(json)}` } : check(value, type, label);
    }
  }
}

function check(value: FeelValue, type: ResolvedType, label: string): Coerced {
  for (const { tests, source } of type.allowed) {
    if (!evaluateTests(tests, value, Scope.of({}), new Runtime())) return { ok: false, message: `${label} does not allow ${toFeel(value)} (allowed: ${source})` };
  }
  return { ok: true, value };
}

const describe = (json: unknown) => { const s = JSON.stringify(json) ?? String(json); return s.length > 60 ? `${s.slice(0, 57)}…` : s; };

/** Does a result have the declared type? Singleton lists and single values convert into each other, as FEEL says. */
export function conform(value: FeelValue, type: ResolvedType, label: string): Coerced {
  if (value === null || (type.base === 'Any' && !type.allowed.length)) return { ok: true, value };
  if (type.collection || type.base === 'list') {
    const list = Array.isArray(value) ? value : [value];
    const out: FeelValue[] = [];
    for (let i = 0; i < list.length; i++) { const item = conform(list[i], type.of ?? ANY, `${label}[${i + 1}]`); if (!item.ok) return item; out.push(item.value); }
    return check(out, type, label);
  }
  if (Array.isArray(value) && value.length === 1) return conform(value[0], type, label);
  if (type.members) {
    if (!(value instanceof FeelContext)) return { ok: false, message: `${label} should be ${type.name}, but is a ${kindOf(value)}` };
    const out = new FeelContext(value.entries);
    for (const [key, member] of type.members) { const inner = conform(value.get(key), member, `${label}.${key}`); if (!inner.ok) return inner; out.set(key, inner.value); }
    return check(out, type, label);
  }
  const kind = kindOf(value);
  const ok = type.base === 'Any' ? true
    : type.base === 'integer' ? isNumber(value) && value.isInteger()
    : type.base === 'duration' ? kind.endsWith('duration')
    : type.base === 'function' ? isFunction(value)
    : type.base === 'range' ? value instanceof FeelRange
    : kind === type.base;
  return ok ? check(value, type, label) : { ok: false, message: `${label} should be a ${type.base === 'integer' ? 'whole number' : type.base}, but is ${toFeel(value).slice(0, 80)}` };
}
