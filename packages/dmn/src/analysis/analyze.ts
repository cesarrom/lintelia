import type { Expr, UnaryTests } from '../feel/ast';
import { evaluateTests, Runtime, Scope } from '../feel/evaluator';
import {
  DaysDuration, Decimal, equals, FeelDate, FeelDateTime, FeelRange, FeelTime, isNumber, kindOf, MonthsDuration, num, toFeel, toJson, type FeelValue,
} from '../feel/values';
import { constant, type CompiledLogic, type CompiledModel, type CompiledTable } from '../model/compile';
import type { Problem } from '../model/schema';

/**
 * Completeness and consistency of decision tables, checked before they decide anything (publish time).
 *
 * Every column is cut into the elementary segments its cells distinguish (`< 18`, `18`, `(18..65)`, …). A cell is
 * constant on a segment, so it is tested on one witness value of each with the *same evaluator* that runs decisions:
 * what the analysis says is what will happen. Gaps are the combinations of segments no rule covers (a decision diagram
 * over the columns: exact, and small because equal sub-problems are shared); overlaps are rules whose segments meet in
 * every column. Cells that depend on other values (`> limit`, `contains(?, "x")`) cannot be decided here: what rests on
 * them is reported as *possible*.
 */

export interface Region {
  /** FEEL unary tests per input column: usable as the `when` of a rule. */
  when: string[];
  /** One concrete combination of column values, as JSON. */
  witness: Array<{ label: string; value: unknown }>;
}
export interface Gap extends Region { possible: boolean }
export interface Overlap extends Region {
  /** Rule numbers (1-based). */
  rules: [number, number];
  /** The rules give different results (`null`: cannot be known here). */
  conflicting: boolean | null;
  possible: boolean;
}
export interface TableAnalysis {
  element: string;
  label: string;
  hitPolicy: string;
  rules: number;
  gaps: Gap[];
  overlaps: Overlap[];
  /** Rules that can never apply, or never win (rule numbers). */
  unreachable: Array<{ rule: number; reason: string }>;
  /** Gap regions / overlapping pairs beyond the ones listed. */
  moreGaps: boolean;
  moreOverlaps: boolean;
  /** False when some cells cannot be decided before running. */
  exact: boolean;
  /** The table was too large to finish. */
  incomplete: boolean;
  /** Share of the segment combinations covered by a rule (1 = complete). */
  coverage: number;
}

const MAX_GAPS = 40;
const MAX_OVERLAPS = 60;
const MAX_VISITS = 400_000;

// --- segments --------------------------------------------------------------------------------------------------------------

type Segment =
  | { kind: 'point'; value: FeelValue }
  /** Between two consecutive points (open); `null` is unbounded. */
  | { kind: 'open'; from: Decimal | null; to: Decimal | null; witness: FeelValue }
  /** Any value that is not one of the points. */
  | { kind: 'other'; witness: FeelValue }
  | { kind: 'any'; witness: FeelValue }
  | { kind: 'null' };

interface Dimension {
  columns: number[];
  label: string;
  base: string;
  segments: Segment[];
  /** Per rule: one flag per segment. 0 no, 1 yes, 2 cannot be known. */
  cover: Uint8Array[];
}

const keyOf = (value: FeelValue): Decimal | null => {
  if (isNumber(value)) return value;
  if (value instanceof FeelDate) return num(value.epochDay);
  if (value instanceof FeelTime) return value.zone === null ? value.seconds : null;
  if (value instanceof FeelDateTime) return value.time.zone === null ? value.localSeconds : null;
  if (value instanceof DaysDuration) return value.seconds;
  if (value instanceof MonthsDuration) return num(value.months);
  return null;
};
const fromKey = (key: Decimal, base: string): FeelValue => {
  switch (base) {
    case 'date': return FeelDate.fromEpochDay(key.toNumber());
    case 'time': return key.gte(0) && key.lt(86400) ? FeelTime.fromSeconds(key, null) : null;
    case 'date and time': return FeelDateTime.fromLocalSeconds(key, null);
    case 'days and time duration': return new DaysDuration(key);
    case 'years and months duration': return new MonthsDuration(key.toNumber());
    default: return key;
  }
};
const DISCRETE = new Set(['integer', 'date', 'years and months duration']);
const ORDERED = new Set(['number', 'integer', 'date', 'time', 'date and time', 'days and time duration', 'years and months duration']);

/** Constants a cell compares with, or `null` when the cell cannot be decided before running. */
function constantsOf(tests: UnaryTests, base: string): FeelValue[] | null {
  if (tests.any) return [];
  const out: FeelValue[] = [];
  let decidable = true;
  const addValue = (value: FeelValue) => {
    if (Array.isArray(value)) value.forEach(addValue);
    else if (value instanceof FeelRange) { if (value.start !== null) out.push(value.start); if (value.end !== null) out.push(value.end); if (kindOf(value.start ?? value.end) === 'string') decidable = false; } else out.push(value);
  };
  const addExpr = (ast: Expr) => { const value = constant(ast); if (value === undefined) decidable = false; else addValue(value); };
  /** Conditions on `?` made of comparisons with constants. */
  const condition = (ast: Expr): void => {
    switch (ast.type) {
      case 'and': case 'or': condition(ast.left); condition(ast.right); return;
      case 'compare': {
        const [value, other] = ast.left.type === 'input' ? [ast.left, ast.right] : [ast.right, ast.left];
        if (value.type !== 'input') { decidable = false; return; }
        addExpr(other);
        if (ast.op !== '=' && ast.op !== '!=' && base === 'string') decidable = false;
        return;
      }
      case 'between': if (ast.value.type !== 'input' || base === 'string') decidable = false; else { addExpr(ast.low); addExpr(ast.high); } return;
      case 'in':
        if (ast.value.type !== 'input') { decidable = false; return; }
        for (const t of ast.tests) { addExpr(t.type === 'op' ? t.operand : t.expr); if (t.type === 'op' && base === 'string') decidable = false; }
        return;
      case 'call': if (ast.fn.type === 'name' && ast.fn.name === 'not' && ast.args.length === 1) condition(ast.args[0]); else decidable = false; return;
      case 'input': if (base !== 'boolean') decidable = false; return;
      default: decidable = false;
    }
  };
  for (const test of tests.tests) {
    if (test.type === 'op') { addExpr(test.operand); if (test.op !== '=' && test.op !== '!=' && base === 'string') decidable = false; }
    else if (test.usesInput) condition(test.expr);
    else {
      addExpr(test.expr);
      // A condition on constants only (`true` in a column that is not boolean) is decided by the evaluator.
    }
  }
  return decidable ? out : null;
}

function inferBase(values: FeelValue[]): string {
  const kinds = new Set(values.filter((v) => v !== null).map(kindOf));
  return kinds.size === 1 ? [...kinds][0] : 'Any';
}

function buildDimension(table: CompiledTable, columns: number[], optional: boolean): Dimension {
  const first = table.inputs[columns[0]];
  let base = first.type.collection ? 'list' : first.type.base;
  const cells = columns.flatMap((c) => table.rules.map((r) => r.when[c]).filter((t): t is UnaryTests => !!t));
  if (base === 'Any') base = inferBase([...cells, ...columns.map((c) => table.inputs[c].allowed).filter((a): a is UnaryTests => !!a)].flatMap((t) => constantsOf(t, 'Any') ?? []));
  const allowed = columns.map((c) => table.inputs[c].allowed).filter((a): a is UnaryTests => !!a);

  const constants: FeelValue[] = [];
  const decidable = new Map<UnaryTests, boolean>();
  for (const tests of [...cells, ...allowed]) {
    const found = constantsOf(tests, base);
    decidable.set(tests, found !== null);
    if (found) constants.push(...found);
  }

  const segments: Segment[] = [];
  if (base === 'boolean') {
    segments.push({ kind: 'point', value: true }, { kind: 'point', value: false });
  } else if (ORDERED.has(base)) {
    const keys: Decimal[] = [];
    for (const c of constants) { const k = keyOf(c); if (k && !keys.some((x) => x.eq(k))) keys.push(k); }
    keys.sort((a, b) => a.cmp(b));
    const discrete = DISCRETE.has(base);
    const witness = (from: Decimal | null, to: Decimal | null): FeelValue => {
      if (!from && !to) return fromKey(num(base === 'time' ? 43200 : 0), base);
      if (!from) return fromKey(discrete ? to!.minus(1).ceil() : to!.minus(1), base);
      if (!to) return fromKey(discrete ? from.plus(1).floor() : from.plus(1), base);
      const mid = from.plus(to).div(2);
      return fromKey(discrete ? from.floor().plus(1) : mid, base);
    };
    const open = (from: Decimal | null, to: Decimal | null) => {
      // Whole numbers and days: nothing between 10 and 11.
      if (discrete && from && to && from.floor().plus(1).gte(to)) return;
      if (base === 'time' && ((!from && to && to.lte(0)) || (!to && from && from.gte(86399)))) return;
      const w = base === 'time' && !from && to ? fromKey(to.div(2), base) : base === 'time' && from && !to ? fromKey(from.plus(86399).div(2), base) : witness(from, to);
      if (w !== null) segments.push({ kind: 'open', from, to, witness: w });
    };
    open(null, keys[0] ?? null);
    keys.forEach((k, i) => {
      if (!(base === 'integer' && !k.isInteger())) segments.push({ kind: 'point', value: fromKey(k, base) });
      open(k, keys[i + 1] ?? null);
    });
  } else if (base === 'string' || base === 'Any') {
    const points: FeelValue[] = [];
    for (const c of constants) if (c !== null && !points.some((p) => equals(p, c) === true)) points.push(c);
    points.forEach((value) => segments.push({ kind: 'point', value }));
    let other = points.length ? 'another value' : 'any value';
    while (points.includes(other)) other += ' ';
    segments.push(points.length ? { kind: 'other', witness: other } : { kind: 'any', witness: other });
  } else {
    segments.push({ kind: 'any', witness: null });
  }
  const scope = Scope.of({});
  const rt = new Runtime(Number.MAX_SAFE_INTEGER);
  const valueOf = (s: Segment): FeelValue => (s.kind === 'point' ? s.value : s.kind === 'null' ? null : s.witness);
  // Segments no allowed value lives in are not part of the domain.
  let domain = segments.filter((s) => s.kind === 'any' || allowed.every((a) => decidable.get(a) === false || evaluateTests(a, valueOf(s), scope, rt)));
  if (optional) domain = [...domain, { kind: 'null' }];
  const cover = table.rules.map((rule) => {
    const flags = new Uint8Array(domain.length);
    domain.forEach((s, i) => {
      let state = 1;
      for (const c of columns) {
        const tests = rule.when[c];
        let one: number;
        if (!tests) one = 0;
        else if (tests.any) one = 1;
        else if (decidable.get(tests) === false || s.kind === 'any') one = 2;
        else one = evaluateTests(tests, valueOf(s), scope, rt) ? 1 : 0;
        state = one === 0 || state === 0 ? 0 : one === 2 || state === 2 ? 2 : 1;
      }
      flags[i] = state;
    });
    return flags;
  });
  return { columns, label: first.label, base, segments: domain, cover };
}

// --- describing ----------------------------------------------------------------------------------------------------------------

const witnessOf = (s: Segment): FeelValue => (s.kind === 'point' ? s.value : s.kind === 'null' ? null : s.witness);

/** FEEL unary tests of a set of segments. */
function describe(dim: Dimension, indexes: number[]): string {
  if (indexes.length === dim.segments.length) return '-';
  const set = new Set(indexes);
  const chosen = indexes.map((i) => dim.segments[i]);
  const parts: string[] = [];
  if (!ORDERED.has(dim.base)) {
    const other = chosen.some((s) => s.kind === 'other' || s.kind === 'any');
    if (other) {
      const excluded = dim.segments.filter((s, i): s is Extract<Segment, { kind: 'point' }> => s.kind === 'point' && !set.has(i));
      const base = excluded.length ? `not(${excluded.map((s) => toFeel(s.value)).join(', ')})` : '-';
      return base;
    }
    for (const s of chosen) parts.push(s.kind === 'point' ? toFeel(s.value) : 'null');
    return parts.join(', ');
  }
  const v = (key: Decimal) => toFeel(fromKey(key, dim.base));
  let run: Segment[] = [];
  const flush = () => {
    if (!run.length) return;
    const [a, b] = [run[0], run[run.length - 1]];
    const from = a.kind === 'point' ? { value: keyOf(a.value)!, included: true } : a.kind === 'open' && a.from ? { value: a.from, included: false } : null;
    const to = b.kind === 'point' ? { value: keyOf(b.value)!, included: true } : b.kind === 'open' && b.to ? { value: b.to, included: false } : null;
    // Whole numbers and days read better with their own ends: [4..5], not (3..5].
    if (DISCRETE.has(dim.base) && from && to) {
      if (!from.included) { from.value = from.value.floor().plus(1); from.included = true; }
      if (!to.included) { to.value = to.value.ceil().minus(1); to.included = true; }
    }
    if (!from && !to) parts.push('-');
    else if (!from) parts.push(`${to!.included ? '<=' : '<'} ${v(to!.value)}`);
    else if (!to) parts.push(`${from.included ? '>=' : '>'} ${v(from.value)}`);
    else if (from.value.eq(to.value)) parts.push(v(from.value));
    else parts.push(`${from.included ? '[' : '('}${v(from.value)}..${v(to.value)}${to.included ? ']' : ')'}`);
    run = [];
  };
  dim.segments.forEach((s, i) => {
    if (!set.has(i)) { flush(); return; }
    if (s.kind === 'null') { flush(); parts.push('null'); return; }
    run.push(s);
  });
  flush();
  return parts.join(', ') || '-';
}

function region(table: CompiledTable, dims: Dimension[], picks: Array<number[] | null>): Region {
  const when = table.inputs.map(() => '-');
  const witness: Region['witness'] = [];
  dims.forEach((dim, d) => {
    const pick = picks[d] ?? dim.segments.map((_, i) => i);
    when[dim.columns[0]] = describe(dim, pick);
    // A point of the region that reads well: a plain value rather than an edge.
    const best = pick.map((i) => dim.segments[i]).sort((a, b) => rank(a) - rank(b))[0];
    witness.push({ label: dim.label, value: best ? toJson(witnessOf(best)) : null });
  });
  return { when, witness };
}
const rank = (s: Segment) => (s.kind === 'open' && s.from && s.to ? 0 : s.kind === 'point' ? 1 : s.kind === 'open' ? 2 : s.kind === 'null' ? 4 : 3);

// --- rule sets as bit sets -------------------------------------------------------------------------------------------------------

type Bits = Uint32Array;
const bits = (n: number) => new Uint32Array(Math.ceil(n / 32) || 1);
const setBit = (b: Bits, i: number) => { b[i >> 5] |= 1 << (i & 31); };
const and = (a: Bits, b: Bits) => { const out = new Uint32Array(a.length); for (let i = 0; i < a.length; i++) out[i] = a[i] & b[i]; return out; };
const isEmpty = (a: Bits) => { for (let i = 0; i < a.length; i++) if (a[i]) return false; return true; };
const keyBits = (a: Bits) => { let s = ''; for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i] & 0xffff, a[i] >>> 16); return s; };

class TooLarge extends Error { }

/**
 * Combinations of segments not covered by a set of rules, inside a region (`within`: segments per dimension), as
 * merged boxes. Dimensions are walked in order with the set of rules still alive; an empty set is a gap.
 */
function uncovered(dims: Dimension[], masks: Bits[][], alive: Bits, within: Array<number[]>, limit: number): { boxes: Array<Array<number[] | null>>; more: boolean } {
  let visits = 0;
  const hasGap = new Map<string, boolean>();
  const exists = (d: number, live: Bits): boolean => {
    if (isEmpty(live)) return true;
    if (d === dims.length) return false;
    const key = `${d}|${keyBits(live)}`;
    const known = hasGap.get(key);
    if (known !== undefined) return known;
    if (++visits > MAX_VISITS) throw new TooLarge();
    let found = false;
    for (const s of within[d]) if (exists(d + 1, and(live, masks[d][s]))) { found = true; break; }
    hasGap.set(key, found);
    return found;
  };
  const boxes: Array<Array<number[] | null>> = [];
  let more = false;
  const collect = (d: number, live: Bits, picks: Array<number[] | null>) => {
    if (boxes.length >= limit) { more = true; return; }
    if (isEmpty(live)) { boxes.push(dims.map((_, i) => (i < d ? picks[i] : within[i].length === dims[i].segments.length ? null : within[i]))); return; }
    if (d === dims.length) return;
    // Segments that leave the same rules alive are one region.
    const groups = new Map<string, { live: Bits; segments: number[] }>();
    for (const s of within[d]) {
      const next = and(live, masks[d][s]);
      const key = keyBits(next);
      const g = groups.get(key);
      if (g) g.segments.push(s); else groups.set(key, { live: next, segments: [s] });
    }
    for (const g of groups.values()) if (exists(d + 1, g.live)) collect(d + 1, g.live, [...picks, g.segments]);
  };
  if (within.every((w) => w.length)) collect(0, alive, []);
  return { boxes, more };
}

// --- a table --------------------------------------------------------------------------------------------------------------------------

export function analyzeTable(table: CompiledTable, optionalInputs: Set<string> = new Set()): TableAnalysis {
  const result: TableAnalysis = {
    element: table.element, label: table.label, hitPolicy: table.table.hitPolicy, rules: table.rules.length,
    gaps: [], overlaps: [], unreachable: [], moreGaps: false, moreOverlaps: false, exact: true, incomplete: false, coverage: 1,
  };
  if (table.rules.some((r) => !r.valid) || table.inputs.some((i) => !i.ast) || !table.rules.length) return { ...result, incomplete: true };

  // Columns testing the same expression are one dimension.
  const groups = new Map<string, number[]>();
  table.inputs.forEach((_, i) => { const key = table.table.inputs[i].expression.trim().replace(/\s+/g, ' '); groups.set(key, [...(groups.get(key) ?? []), i]); });
  const dims = [...groups].map(([expression, columns]) => buildDimension(table, columns, optionalInputs.has(expression)));
  result.exact = dims.every((d) => d.cover.every((c) => !c.includes(2)));
  const n = table.rules.length;
  const policy = table.table.hitPolicy;

  const masksFor = (accept: (flag: number) => boolean) => dims.map((d) => d.segments.map((_, s) => { const b = bits(n); for (let r = 0; r < n; r++) if (accept(d.cover[r][s])) setBit(b, r); return b; }));
  const certain = masksFor((f) => f === 1);
  const all = bits(n);
  for (let r = 0; r < n; r++) setBit(all, r);
  const everywhere = dims.map((d) => d.segments.map((_, i) => i));

  try {
    const { boxes, more } = uncovered(dims, certain, all, everywhere, MAX_GAPS);
    result.moreGaps = more;
    const possibleMasks = result.exact ? null : masksFor((f) => f >= 1);
    for (const box of boxes) {
      const within = box.map((b, d) => b ?? everywhere[d]);
      // A definite gap stays uncovered even if every undecidable cell applies.
      const possible = possibleMasks ? uncovered(dims, possibleMasks, all, within, 1).boxes.length === 0 : false;
      result.gaps.push({ ...region(table, dims, box), possible });
    }
    const cells = dims.reduce((p, d) => p * Math.max(1, d.segments.length), 1);
    const missing = boxes.reduce((sum, box) => sum + box.reduce<number>((p, b, d) => p * (b ?? everywhere[d]).length, 1), 0);
    result.coverage = Math.max(0, 1 - missing / cells);
  } catch (error) {
    if (!(error instanceof TooLarge)) throw error;
    result.incomplete = true;
  }

  // --- rules that can never apply ---
  const empty = new Set<number>();
  table.rules.forEach((rule, r) => {
    const never = dims.find((d) => d.segments.length > 0 && !d.cover[r].some((f) => f >= 1));
    if (never) { empty.add(r); result.unreachable.push({ rule: r + 1, reason: `"${never.label}" never satisfies ${table.inputs.length > 1 || rule.when[never.columns[0]] ? rule.when[never.columns[0]]!.source : 'its condition'}` }); }
  });

  // --- overlaps, pair by pair ---
  const sameOutputs = (a: number, b: number): boolean | null => {
    const [x, y] = [table.table.rules[a].then, table.table.rules[b].then];
    let unknown = false;
    for (let i = 0; i < table.outputs.length; i++) {
      if ((x[i] ?? '').trim() === (y[i] ?? '').trim()) continue;
      const [u, v] = [table.rules[a].then[i], table.rules[b].then[i]];
      const [p, q] = [u ? constant(u) : undefined, v ? constant(v) : undefined];
      if (p === undefined || q === undefined) { unknown = true; continue; }
      if (equals(p, q) !== true) return false;
    }
    return unknown ? null : true;
  };
  outer: for (let a = 0; a < n; a++) {
    if (empty.has(a)) continue;
    for (let b = a + 1; b < n; b++) {
      if (empty.has(b)) continue;
      let possible = false;
      const picks: number[][] = [];
      for (const d of dims) {
        const sure: number[] = [];
        const maybe: number[] = [];
        const [ca, cb] = [d.cover[a], d.cover[b]];
        for (let s = 0; s < ca.length; s++) if (ca[s] && cb[s]) (ca[s] === 1 && cb[s] === 1 ? sure : maybe).push(s);
        // The same undecidable cell in both rules: they apply together whenever it does.
        if (!sure.length) { if (!maybe.length) { picks.length = 0; break; } possible = true; }
        picks.push(sure.length ? sure : maybe);
      }
      if (picks.length !== dims.length) continue;
      if (result.overlaps.length >= MAX_OVERLAPS) { result.moreOverlaps = true; break outer; }
      const same = sameOutputs(a, b);
      result.overlaps.push({ ...region(table, dims, picks), rules: [a + 1, b + 1], conflicting: same === null ? null : !same, possible });
    }
  }

  // --- rules that never win: covered by the rules that come before them (F), or that have priority (P) ---
  if ((policy === 'F' || policy === 'P') && !result.incomplete) {
    const priority = (r: number) => table.outputs.map((o, i) => {
      const ast = table.rules[r].then[i];
      const value = ast ? constant(ast) : undefined;
      return !o.allowed || value === undefined ? null : o.allowed.findIndex((x) => equals(x, value) === true);
    });
    for (let r = 0; r < n; r++) {
      if (empty.has(r)) continue;
      const stronger = bits(n);
      let any = false;
      for (let q = 0; q < n; q++) {
        if (q === r || empty.has(q)) continue;
        let wins = policy === 'F' && q < r;
        if (policy === 'P') {
          const [x, y] = [priority(q), priority(r)];
          for (let i = 0; i < x.length; i++) {
            if (x[i] === null || y[i] === null) break;
            if (x[i]! !== y[i]!) { wins = x[i]! < y[i]!; break; }
          }
        }
        if (wins) { setBit(stronger, q); any = true; }
      }
      if (!any) continue;
      const within = dims.map((d) => d.segments.map((_, i) => i).filter((i) => d.cover[r][i] >= 1));
      try {
        if (!uncovered(dims, certain, stronger, within, 1).boxes.length) result.unreachable.push({ rule: r + 1, reason: policy === 'F' ? 'the rules above it always apply first' : 'rules with a higher priority always apply too' });
      } catch (error) { if (!(error instanceof TooLarge)) throw error; }
    }
  }
  return result;
}

// --- a model ---------------------------------------------------------------------------------------------------------------------------

function tablesOf(logic: CompiledLogic): CompiledTable[] {
  switch (logic.kind) {
    case 'table': return [logic];
    case 'context': return [...logic.entries.flatMap((e) => tablesOf(e.logic)), ...(logic.result ? tablesOf(logic.result) : [])];
    case 'invocation': return logic.bindings.flatMap((b) => tablesOf(b.logic));
    case 'list': return logic.items.flatMap(tablesOf);
    default: return [];
  }
}

const SINGLE = new Set(['U', 'A', 'P', 'F']);

export interface ModelAnalysis { tables: TableAnalysis[]; problems: Problem[] }

/** Analyse every table of a model; problems say what stops publishing. */
export function analyzeModel(compiled: CompiledModel): ModelAnalysis {
  const problems: Problem[] = [];
  const tables: TableAnalysis[] = [];
  const add = (severity: Problem['severity'], code: string, t: TableAnalysis, message: string, rule?: string) => problems.push({ severity, code, element: t.element, message: `${t.label}: ${message}`, rule });
  const all: Array<{ table: CompiledTable; optional: Set<string> }> = [];
  for (const [, d] of compiled.decisions) {
    const optional = new Set(d.decision.requires.inputs.map((i) => compiled.inputs.get(i)).filter((i) => i?.data.optional).map((i) => i!.name));
    for (const table of tablesOf(d.logic)) all.push({ table, optional });
  }
  for (const [, k] of compiled.knowledge) for (const table of tablesOf(k.logic)) all.push({ table, optional: new Set() });

  for (const { table, optional } of all) {
    const a = analyzeTable(table, optional);
    tables.push(a);
    const ruleId = (n: number) => table.rules[n - 1]?.id;
    if (a.incomplete && !compiled.problems.some((p) => p.severity === 'error' && p.element === a.element)) add('warning', 'analysis_incomplete', a, 'too large to analyse completely');
    const policy = a.hitPolicy;
    const hasDefault = table.outputs.every((o) => o.fallback);
    const accepted = table.table.acceptGaps?.reason;
    const where = (r: Region) => table.inputs.map((c, i) => (r.when[i] === '-' ? null : `${c.label} ${r.when[i]}`)).filter(Boolean).join(' and ') || 'everything';
    for (const gap of a.gaps.slice(0, 10)) {
      const severity = !SINGLE.has(policy) || hasDefault || accepted ? 'info' : gap.possible ? 'warning' : 'error';
      const outcome = hasDefault ? ' (the default output applies)' : accepted ? ` (accepted: ${accepted})` : !SINGLE.has(policy) ? ` (the result is ${policy === 'C+' || policy === 'C#' ? '0' : policy.length === 2 ? 'null' : 'an empty list'})` : '';
      add(severity, 'gap', a, `${gap.possible ? 'possibly no' : 'no'} rule applies when ${where(gap)}${outcome}`);
    }
    const extraGaps = a.gaps.length - Math.min(10, a.gaps.length);
    if (extraGaps || a.moreGaps) add(SINGLE.has(policy) && !hasDefault && !accepted ? 'warning' : 'info', 'gap', a, `${a.moreGaps ? 'many' : extraGaps} more combinations without a rule`);
    let reported = 0;
    for (const o of a.overlaps) {
      const [x, y] = o.rules;
      if (policy === 'U') { if (++reported <= 20) add(o.possible ? 'warning' : 'error', 'overlap', a, `rules ${x} and ${y} ${o.possible ? 'may both apply' : 'both apply'} when ${where(o)} (Unique allows one)`, ruleId(y)); }
      else if (policy === 'A' && o.conflicting !== false) { if (++reported <= 20) add(o.conflicting && !o.possible ? 'error' : 'warning', 'overlap', a, `rules ${x} and ${y} ${o.possible ? 'may both apply' : 'both apply'}${o.conflicting ? ' with different results' : ' and may give different results'} when ${where(o)} (Any asks for the same)`, ruleId(y)); }
    }
    for (const u of a.unreachable) add('warning', 'unreachable', a, `rule ${u.rule} never ${u.reason.startsWith('"') ? 'applies' : 'decides'}: ${u.reason}`, ruleId(u.rule));
    if (!a.exact && (policy === 'U' || policy === 'A' || policy === 'P' || policy === 'F') && !hasDefault) add('info', 'analysis_inexact', a, 'some cells depend on other values: gaps and overlaps that rest on them are reported as possible');
  }
  return { tables, problems };
}
