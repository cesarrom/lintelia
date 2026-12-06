import type { Expr, Test, TypeExpr, UnaryTests } from './ast';
import { walk } from './ast';
import { BUILTIN_FUNCTIONS, finite, NON_DETERMINISTIC, temporal } from './builtins';
import {
  compare, DaysDuration, Decimal, equals, FeelBudgetError, FeelContext, FeelDate, FeelDateTime, FeelRange, FeelTime, inRange, isFunction, isNumber, kindOf, MonthsDuration, num, zoneString,
  type FeelFunction, type FeelRuntime, type FeelValue,
} from './values';

/**
 * FEEL evaluator. Pure: no clock, no I/O, no randomness; its only limit is a budget counted in steps, so the same
 * expression over the same values always ends the same way, whatever the machine or its load.
 */
export const DEFAULT_BUDGET = 500_000;

export class Runtime implements FeelRuntime {
  readonly warnings: string[] = [];
  private spent = 0;
  private depth = 0;
  /** Resolves the names of item definitions in `instance of`. */
  typeCheck: ((value: FeelValue, type: string) => boolean | null) | null = null;

  constructor(private readonly budget = DEFAULT_BUDGET) { }
  step() { if (++this.spent > this.budget) throw new FeelBudgetError(this.budget); }
  spend(amount: number) { this.spent += amount; if (this.spent > this.budget) throw new FeelBudgetError(this.budget); }
  warn(message: string): null {
    if (this.warnings.length < 50 && !this.warnings.includes(message)) this.warnings.push(message);
    return null;
  }
  call(fn: FeelFunction, args: FeelValue[]): FeelValue {
    this.step();
    if (++this.depth > 120) throw new FeelBudgetError(this.budget);
    try { return fn.invoke(args, this); } finally { this.depth -= 1; }
  }
}

export class Scope {
  constructor(private readonly values: Map<string, FeelValue>, private readonly parent: Scope | null = null) { }
  static of(values: Record<string, FeelValue> | Map<string, FeelValue>) { return new Scope(values instanceof Map ? values : new Map(Object.entries(values))); }
  child(entries: Iterable<readonly [string, FeelValue]>) { return new Scope(new Map(entries), this); }
  lookup(name: string): FeelValue | undefined { return this.values.has(name) ? this.values.get(name) : this.parent?.lookup(name); }
}

/** `undefined` in the scope of a filter: the member is not there. */
class FilterScope extends Scope {
  constructor(private readonly item: FeelValue, private readonly outer: Scope) { super(new Map()); }
  override lookup(name: string): FeelValue | undefined {
    if (this.item instanceof FeelContext && this.item.has(name)) return this.item.get(name);
    if (name === 'item') return this.item;
    return this.outer.lookup(name);
  }
}

export function evaluate(node: Expr, scope: Scope, rt: Runtime, input?: FeelValue): FeelValue {
  rt.step();
  switch (node.type) {
    case 'number': return num(node.text);
    case 'string': return node.value;
    case 'boolean': return node.value;
    case 'null': return null;
    case 'temporal': return temporal(node.text) ?? rt.warn(`@"${node.text}" is not a date, time or duration`);
    case 'input': return input === undefined ? rt.warn('? has no value here') : input;
    case 'name': {
      const value = scope.lookup(node.name);
      if (value !== undefined) return value;
      const builtin = BUILTIN_FUNCTIONS.get(node.name);
      if (builtin) return builtin;
      if (NON_DETERMINISTIC.has(node.name)) return rt.warn(`${node.name}() depends on the clock: pass the date as an input instead`);
      return rt.warn(`"${node.name}" has no value`);
    }
    case 'list': {
      const out: FeelValue[] = [];
      for (const item of node.items) out.push(evaluate(item, scope, rt, input));
      return out;
    }
    case 'context': {
      const out = new FeelContext();
      let inner = scope;
      for (const { key, value } of node.entries) {
        const v = evaluate(value, inner, rt, input);
        out.set(key, v);
        inner = inner.child([[key, v]]);
        // A function of a context may call itself by its name.
        if (isFunction(v) && v instanceof Closure) v.bind(key, inner);
      }
      return out;
    }
    case 'range': {
      const from = node.from ? evaluate(node.from, scope, rt, input) : null;
      const to = node.to ? evaluate(node.to, scope, rt, input) : null;
      if (node.from && node.to && compare(from, to) === null) return from === null && to === null ? rt.warn('a range needs two comparable ends') : from === null || to === null ? rt.warn('a range needs two ends') : rt.warn('a range needs two comparable ends');
      if ((node.from && from === null) || (node.to && to === null)) return rt.warn('a range needs its end');
      return new FeelRange(node.startIncluded, from, to, node.endIncluded);
    }
    case 'negate': {
      const v = evaluate(node.operand, scope, rt, input);
      if (isNumber(v)) return v.isZero() ? v.abs() : v.neg();
      if (v instanceof DaysDuration) return new DaysDuration(v.seconds.neg());
      if (v instanceof MonthsDuration) return new MonthsDuration(-v.months || 0);
      return v === null ? null : rt.warn(`a ${kindOf(v)} cannot be negated`);
    }
    case 'binary': return arithmetic(node.op, evaluate(node.left, scope, rt, input), evaluate(node.right, scope, rt, input), rt);
    case 'compare': return comparison(node.op, evaluate(node.left, scope, rt, input), evaluate(node.right, scope, rt, input), rt);
    case 'and': {
      const l = evaluate(node.left, scope, rt, input);
      if (l === false) return false;
      const r = evaluate(node.right, scope, rt, input);
      return r === false ? false : l === true && r === true ? true : null;
    }
    case 'or': {
      const l = evaluate(node.left, scope, rt, input);
      if (l === true) return true;
      const r = evaluate(node.right, scope, rt, input);
      return r === true ? true : l === false && r === false ? false : null;
    }
    case 'between': {
      const v = evaluate(node.value, scope, rt, input);
      const low = comparison('>=', v, evaluate(node.low, scope, rt, input), rt);
      const high = comparison('<=', v, evaluate(node.high, scope, rt, input), rt);
      return low === false || high === false ? false : low === true && high === true ? true : null;
    }
    case 'in': {
      const v = evaluate(node.value, scope, rt, input);
      let unknown = false;
      for (const test of node.tests) {
        const r = evaluateTest(test, v, scope, rt);
        if (r === true) return true;
        if (r === null) unknown = true;
      }
      return unknown ? null : false;
    }
    case 'if': return evaluate(node.condition, scope, rt, input) === true ? evaluate(node.then, scope, rt, input) : evaluate(node.else, scope, rt, input);
    case 'for': {
      const out: FeelValue[] = [];
      // `partial` (the results so far) is copied only for the bodies that read it.
      const partial = mentions(node.body, 'partial');
      iterate(node.iterators, 0, scope, rt, input, (inner) => {
        if (partial) rt.spend(out.length);
        out.push(evaluate(node.body, partial ? inner.child([['partial', [...out]]]) : inner, rt, input));
        return true;
      });
      return out;
    }
    case 'quantified': {
      const some = node.quantifier === 'some';
      let unknown = false;
      let decided = false;
      iterate(node.iterators, 0, scope, rt, input, (inner) => {
        const r = evaluate(node.condition, inner, rt, input);
        if (r === some) { decided = true; return false; }
        if (r !== !some) unknown = true;
        return true;
      });
      return decided ? some : unknown ? null : !some;
    }
    case 'function': return new Closure('(anonymous)', node.params, node.body, scope, input);
    case 'call': return call(node, scope, rt, input);
    case 'path': return property(evaluate(node.base, scope, rt, input), node.name, rt);
    case 'filter': return filter(evaluate(node.base, scope, rt, input), node.condition, scope, rt, input);
    case 'instance': return instanceOf(evaluate(node.value, scope, rt, input), node.of, rt);
    default: throw new Error(`Unknown node ${(node as { type: string }).type}`);
  }
}

const mentioned = new WeakMap<Expr, Map<string, boolean>>();
function mentions(node: Expr, name: string): boolean {
  let known = mentioned.get(node);
  if (!known) mentioned.set(node, known = new Map());
  let found = known.get(name);
  if (found === undefined) {
    found = false;
    walk(node, (n) => { if (n.type === 'name' && n.name === name) found = true; });
    known.set(name, found);
  }
  return found;
}

/** A function defined in FEEL (literal function or business knowledge model). */
export class Closure implements FeelFunction {
  readonly kind = 'function' as const;
  readonly params: string[][];
  constructor(
    public name: string, private readonly declared: Array<{ name: string; type: TypeExpr | null }>,
    private readonly body: Expr, private scope: Scope, private readonly input?: FeelValue,
  ) { this.params = [declared.map((p) => p.name)]; }
  bind(name: string, scope: Scope) { if (this.name === '(anonymous)') this.name = name; this.scope = scope; }
  invoke(args: FeelValue[], rt: FeelRuntime): FeelValue {
    if (args.length !== this.declared.length) return rt.warn(`${this.name}() takes ${this.declared.length} argument(s), not ${args.length}`);
    const runtime = rt as Runtime;
    for (let i = 0; i < args.length; i++) {
      const { type, name } = this.declared[i];
      if (type && args[i] !== null && instanceOf(args[i], type, runtime) === false) return rt.warn(`${this.name}(): the argument "${name}" has the wrong type`);
    }
    return evaluate(this.body, this.scope.child(this.declared.map((p, i) => [p.name, args[i]] as const)), runtime, this.input);
  }
}

function call(node: Extract<Expr, { type: 'call' }>, scope: Scope, rt: Runtime, input?: FeelValue): FeelValue {
  const fn = evaluate(node.fn, scope, rt, input);
  if (!isFunction(fn)) return rt.warn(node.fn.type === 'name' ? (NON_DETERMINISTIC.has(node.fn.name) ? `${node.fn.name}() depends on the clock: pass the date as an input instead` : `"${node.fn.name}" is not a function`) : 'this is not a function');
  const args = node.args.map((a) => evaluate(a, scope, rt, input));
  if (!node.names) return rt.call(fn, args);
  const names = node.names;
  const params = fn.params.find((p) => names.every((n) => p.includes(n)) && names.length <= p.length && new Set(names).size === names.length);
  if (!params) return rt.warn(`${fn.name}() has no parameters named ${names.join(', ')}`);
  const positional: FeelValue[] = params.map((p) => { const i = names.indexOf(p); return i < 0 ? null : args[i]; });
  // Optional parameters left out at the end are not passed at all.
  const last = Math.max(...names.map((n) => params.indexOf(n)));
  const exact = fn.params.some((p) => p.length === last + 1) ? positional.slice(0, last + 1) : positional;
  return rt.call(fn, exact);
}

function iterate(iterators: Array<{ name: string; from: Expr; to: Expr | null }>, index: number, scope: Scope, rt: Runtime, input: FeelValue | undefined, body: (scope: Scope) => boolean): boolean {
  if (index === iterators.length) return body(scope);
  const { name, from, to } = iterators[index];
  const first = evaluate(from, scope, rt, input);
  let items: Iterable<FeelValue>;
  if (to) items = sequence(first, evaluate(to, scope, rt, input), rt);
  else if (first instanceof FeelRange) items = rangeItems(first, rt);
  else items = Array.isArray(first) ? first : first === null ? [] : [first];
  for (const item of items) {
    rt.step();
    if (!iterate(iterators, index + 1, scope.child([[name, item]]), rt, input, body)) return false;
  }
  return true;
}

function* sequence(a: FeelValue, b: FeelValue, rt: Runtime): Generator<FeelValue> {
  if (isNumber(a) && isNumber(b) && a.isInteger() && b.isInteger()) {
    const up = a.lte(b);
    for (let i: Decimal = a; up ? i.lte(b) : i.gte(b); i = up ? i.plus(1) : i.minus(1)) { rt.step(); yield i; }
  } else if (a instanceof FeelDate && b instanceof FeelDate) {
    const [from, to] = [a.epochDay, b.epochDay];
    for (let d = from; from <= to ? d <= to : d >= to; d += from <= to ? 1 : -1) { rt.step(); yield FeelDate.fromEpochDay(d)!; }
  } else rt.warn('a loop runs over whole numbers or dates');
}
function rangeItems(range: FeelRange, rt: Runtime): Iterable<FeelValue> {
  const shift = (v: FeelValue, by: number): FeelValue => (isNumber(v) ? v.plus(by) : v instanceof FeelDate ? FeelDate.fromEpochDay(v.epochDay + by) : v);
  const from = range.startIncluded ? range.start : shift(range.start, 1);
  const to = range.endIncluded ? range.end : shift(range.end, -1);
  if (compare(from, to) === 1) return [];
  return sequence(from, to, rt);
}

// --- operators ----------------------------------------------------------------------------------------------------------

export function arithmetic(op: '+' | '-' | '*' | '/' | '**', a: FeelValue, b: FeelValue, rt: Runtime): FeelValue {
  if (a === null || b === null) return rt.warn(`an operand of "${op}" is null`);
  const wrong = () => rt.warn(`"${op}" does not apply to ${kindOf(a)} and ${kindOf(b)}`);
  const months = (n: Decimal) => (n.abs().lte(1e12) ? new MonthsDuration(n.trunc().toNumber() || 0) : rt.warn('the duration is too long'));
  if (isNumber(a) && isNumber(b)) {
    switch (op) {
      case '+': return finite(a.plus(b), rt, 'addition');
      case '-': return finite(a.minus(b), rt, 'subtraction');
      case '*': return finite(a.times(b), rt, 'multiplication');
      case '/': return b.isZero() ? rt.warn('division by zero') : finite(a.div(b), rt, 'division');
      default: {
        if (b.abs().gt(10000)) return rt.warn('the exponent is too large');
        const r = a.pow(b);
        return r.isNaN() ? rt.warn('the power is not a number') : finite(r, rt, 'power');
      }
    }
  }
  if (op === '+') {
    if (typeof a === 'string' && typeof b === 'string') { rt.spend(Math.ceil((a.length + b.length) / 50)); return a + b; }
    if (a instanceof DaysDuration && b instanceof DaysDuration) return new DaysDuration(a.seconds.plus(b.seconds));
    if (a instanceof MonthsDuration && b instanceof MonthsDuration) return new MonthsDuration(a.months + b.months);
    return shift(a, b, 1, rt) ?? shift(b, a, 1, rt) ?? wrong();
  }
  if (op === '-') {
    if (a instanceof DaysDuration && b instanceof DaysDuration) return new DaysDuration(a.seconds.minus(b.seconds));
    if (a instanceof MonthsDuration && b instanceof MonthsDuration) return new MonthsDuration(a.months - b.months);
    if (a instanceof FeelTime && b instanceof FeelTime) {
      if ((a.zone === null) !== (b.zone === null)) return wrong();
      return new DaysDuration(a.seconds.minus(a.offset ?? 0).minus(b.seconds.minus(b.offset ?? 0)));
    }
    const instant = (v: FeelValue): { zoned: boolean; at: Decimal } | null => (v instanceof FeelDateTime ? { zoned: v.time.zone !== null, at: v.instant } : v instanceof FeelDate ? { zoned: true, at: num(v.epochDay).times(86400) } : null);
    if (a instanceof FeelDate && b instanceof FeelDate) return new DaysDuration(num(a.epochDay - b.epochDay).times(86400));
    const [x, y] = [instant(a), instant(b)];
    if (x && y) return x.zoned !== y.zoned ? wrong() : new DaysDuration(x.at.minus(y.at));
    if (b instanceof DaysDuration || b instanceof MonthsDuration) return shift(a, b, -1, rt) ?? wrong();
    return wrong();
  }
  if (op === '*') {
    const [n, d] = isNumber(a) ? [a, b] : [b, a];
    if (isNumber(n) && d instanceof DaysDuration) return new DaysDuration(d.seconds.times(n).toDecimalPlaces(9, Decimal.ROUND_DOWN));
    if (isNumber(n) && d instanceof MonthsDuration) return months(n.times(d.months));
    return wrong();
  }
  if (op === '/') {
    if (isNumber(b)) {
      if (b.isZero()) return rt.warn('division by zero');
      if (a instanceof DaysDuration) return new DaysDuration(a.seconds.div(b).toDecimalPlaces(9, Decimal.ROUND_DOWN));
      if (a instanceof MonthsDuration) return months(num(a.months).div(b));
    }
    if (a instanceof DaysDuration && b instanceof DaysDuration) return b.seconds.isZero() ? rt.warn('division by zero') : a.seconds.div(b.seconds);
    if (a instanceof MonthsDuration && b instanceof MonthsDuration) return b.months === 0 ? rt.warn('division by zero') : num(a.months).div(b.months);
  }
  return wrong();
}

/** A point in time moved by a duration. */
function shift(point: FeelValue, by: FeelValue, sign: 1 | -1, rt: Runtime): FeelValue | undefined {
  if (by instanceof MonthsDuration) {
    if (point instanceof FeelDate) return point.plusMonths(by.months * sign) ?? rt.warn('the date is out of range');
    if (point instanceof FeelDateTime) { const d = point.date.plusMonths(by.months * sign); return d ? new FeelDateTime(d, point.time) : rt.warn('the date is out of range'); }
    return undefined;
  }
  if (by instanceof DaysDuration) {
    if (point instanceof FeelDate) {
      const day = num(point.epochDay).times(86400).plus(by.seconds.times(sign)).div(86400).floor();
      return (day.abs().lte(1e11) ? FeelDate.fromEpochDay(day.toNumber()) : null) ?? rt.warn('the date is out of range');
    }
    if (point instanceof FeelDateTime) return FeelDateTime.fromLocalSeconds(point.localSeconds.plus(by.seconds.times(sign)), point.time.zone) ?? rt.warn('the date is out of range');
    if (point instanceof FeelTime) return FeelTime.fromSeconds(point.seconds.plus(by.seconds.times(sign)), point.zone);
  }
  return undefined;
}

export function comparison(op: '=' | '!=' | '<' | '<=' | '>' | '>=', a: FeelValue, b: FeelValue, rt: Runtime): boolean | null {
  if (op === '=' || op === '!=') {
    const r = equals(a, b);
    if (r === null) { if (a !== null && b !== null) rt.warn(`${kindOf(a)} and ${kindOf(b)} cannot be compared`); return a === null || b === null ? op === '!=' : null; }
    return op === '=' ? r : !r;
  }
  const c = compare(a, b);
  if (c === null) { if (a !== null && b !== null) rt.warn(`${kindOf(a)} and ${kindOf(b)} cannot be compared`); return null; }
  return op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0;
}

export function property(base: FeelValue, name: string, rt: Runtime): FeelValue {
  if (base === null) return null;
  if (Array.isArray(base)) return base.map((v) => property(v, name, rt));
  if (base instanceof FeelContext) return base.has(name) ? base.get(name) : rt.warn(`there is no "${name}" here`);
  if (base instanceof FeelDate || base instanceof FeelDateTime) {
    const d = base instanceof FeelDate ? base : base.date;
    switch (name) { case 'year': return num(d.year); case 'month': return num(d.month); case 'day': return num(d.day); case 'weekday': return num(d.weekday); default: break; }
  }
  if (base instanceof FeelTime || base instanceof FeelDateTime) {
    const t = base instanceof FeelTime ? base : base.time;
    switch (name) {
      case 'hour': return num(t.hour); case 'minute': return num(t.minute); case 'second': return t.second;
      case 'time offset': { const o = base.offset; return o === null ? null : new DaysDuration(num(o)); }
      case 'timezone': return t.zone && 'name' in t.zone ? zoneString(t.zone).slice(1) : null;
      default: break;
    }
  }
  if (base instanceof DaysDuration) { const p = base.parts; if (name === 'days' || name === 'hours' || name === 'minutes' || name === 'seconds') return p[name]; }
  if (base instanceof MonthsDuration) { if (name === 'years') return num(base.years); if (name === 'months') return num(base.restMonths); }
  if (base instanceof FeelRange) {
    switch (name) { case 'start': return base.start; case 'end': return base.end; case 'start included': return base.startIncluded; case 'end included': return base.endIncluded; default: break; }
  }
  return rt.warn(`a ${kindOf(base)} has no "${name}"`);
}

function filter(base: FeelValue, condition: Expr, scope: Scope, rt: Runtime, input?: FeelValue): FeelValue {
  const list = Array.isArray(base) ? base : base === null ? [] : [base];
  // A number picks an item (1-based; negative from the end); anything else keeps the items for which it is true.
  const literal = condition.type === 'number' || (condition.type === 'negate' && condition.operand.type === 'number');
  const index = literal ? evaluate(condition, scope, rt, input) : undefined;
  const pick = (n: Decimal): FeelValue => {
    const i = n.isInteger() && n.abs().lte(1e9) ? n.toNumber() : 0;
    return i === 0 ? null : (i > 0 ? list[i - 1] : list[list.length + i]) ?? null;
  };
  if (isNumber(index)) return pick(index);
  const out: FeelValue[] = [];
  for (const item of list) {
    rt.step();
    const r = evaluate(condition, new FilterScope(item, scope), rt, input);
    if (isNumber(r)) return pick(r);
    if (r === true) out.push(item);
  }
  return out;
}

// --- types -----------------------------------------------------------------------------------------------------------------

export function instanceOf(value: FeelValue, type: TypeExpr, rt: Runtime): boolean {
  switch (type.kind) {
    case 'list': return Array.isArray(value) && value.every((v) => instanceOf(v, type.of, rt));
    case 'range': return value instanceof FeelRange && [value.start, value.end].every((v) => v === null || instanceOf(v, type.of, rt));
    case 'context': return value instanceof FeelContext && type.members.every((m) => value.has(m.name) && instanceOf(value.get(m.name), m.type, rt));
    case 'function': return isFunction(value);
    default: break;
  }
  if (type.name === 'Any') return value !== null;
  if (type.name === 'Null' || type.name === 'null') return value === null;
  if (value === null) return false;
  const kind = kindOf(value);
  switch (type.name) {
    case 'duration': return kind === 'days and time duration' || kind === 'years and months duration';
    case 'integer': return isNumber(value) && value.isInteger();
    case 'number': case 'string': case 'boolean': case 'date': case 'time': case 'date and time': case 'days and time duration':
    case 'years and months duration': case 'context': case 'list': case 'range': case 'function': return kind === type.name;
    default: return rt.typeCheck?.(value, type.name) ?? false;
  }
}

// --- unary tests -------------------------------------------------------------------------------------------------------------

export function evaluateTest(test: Test, value: FeelValue, scope: Scope, rt: Runtime): boolean | null {
  if (test.type === 'op') {
    const operand = evaluate(test.operand, scope, rt, value);
    return comparison(test.op, value, operand, rt);
  }
  const result = evaluate(test.expr, scope, rt, value);
  if (test.usesInput) return result === true ? true : result === false ? false : null;
  if (result === null) return value === null;
  // A condition on other variables: true means the cell matches (a boolean input is compared with it instead).
  if (typeof result === 'boolean' && typeof value !== 'boolean') return result;
  if (result instanceof FeelRange && !(value instanceof FeelRange)) return value === null ? false : inRange(value, result);
  if (Array.isArray(result) && !Array.isArray(value)) {
    return result.some((r) => (r instanceof FeelRange && !(value instanceof FeelRange) ? inRange(value, r) === true : equals(value, r) === true));
  }
  if (Array.isArray(result) && Array.isArray(value)) return equals(value, result) === true || result.some((r) => equals(value, r) === true);
  if (value === null) return false;
  return equals(value, result) ?? false;
}

/** Does the value satisfy the cell? Anything undecidable (`null`) does not. */
export function evaluateTests(tests: UnaryTests, value: FeelValue, scope: Scope, rt: Runtime): boolean {
  if (tests.any) return true;
  let unknown = false;
  for (const test of tests.tests) {
    const r = evaluateTest(test, value, scope, rt);
    if (r === true) return !tests.negated;
    if (r === null) unknown = true;
  }
  return tests.negated ? !unknown : false;
}
