import {
  compare, DaysDuration, daysInMonth, Decimal, equals, epochDay, FeelContext, FeelDate, FeelDateTime, FeelRange, FeelTime, inRange, isFunction, isNumber, kindOf, MonthsDuration, num,
  parseDuration, sameZone, toText, type FeelFunction, type FeelRuntime, type FeelValue,
} from './values';

/**
 * FEEL built-in functions (DMN 1.5 §10.3.4). Wrong arguments give `null` with a warning, as the specification says.
 *
 * `now()` and `today()` are deliberately missing: a decision is a function of its inputs. The date an application is
 * decided on is an input of the decision, recorded with the case, so the decision can be replayed years later.
 */
export const NON_DETERMINISTIC = new Set(['now', 'today']);

type Impl = (args: FeelValue[], rt: FeelRuntime) => FeelValue;
const registry = new Map<string, FeelFunction>();

function define(name: string, params: string[][], impl: Impl, variadic = false) {
  const fn: FeelFunction = {
    kind: 'function', name, params, variadic,
    invoke(args, rt) {
      if (!variadic && !params.some((p) => p.length === args.length)) return rt.warn(`${name}() does not take ${args.length} argument${args.length === 1 ? '' : 's'}`);
      return impl(args, rt);
    },
  };
  registry.set(name, fn);
}

const bad = (rt: FeelRuntime, fn: string, why: string) => rt.warn(`${fn}(): ${why}`);
const str = (v: FeelValue): v is string => typeof v === 'string';
const int = (v: FeelValue): number | null => (isNumber(v) && v.isInteger() && v.abs().lte(1e15) ? v.toNumber() : null);
const asList = (v: FeelValue): FeelValue[] => (Array.isArray(v) ? v : [v]);
const chars = (s: string) => Array.from(s);
/** A function of a list that also accepts its items as arguments: max(1, 2, 3). */
const spread = (args: FeelValue[]): FeelValue[] => (args.length === 1 ? (Array.isArray(args[0]) ? args[0] : [args[0]]) : args);
const allNumbers = (list: FeelValue[]): list is Decimal[] => list.every(isNumber);

// --- conversion -------------------------------------------------------------------------------------------------------

define('date', [['from'], ['year', 'month', 'day']], (args, rt) => {
  if (args.length === 3) {
    const [y, m, d] = args.map(int);
    return (y !== null && m !== null && d !== null && FeelDate.of(y, m, d)) || bad(rt, 'date', 'not a date of the calendar');
  }
  const [from] = args;
  if (str(from)) return FeelDate.parse(from) ?? bad(rt, 'date', `"${from}" is not a date (yyyy-mm-dd)`);
  if (from instanceof FeelDate) return from;
  if (from instanceof FeelDateTime) return from.date;
  return bad(rt, 'date', 'needs a text, a date or a date and time');
});
define('date and time', [['from'], ['date', 'time']], (args, rt) => {
  if (args.length === 2) {
    const date = args[0] instanceof FeelDateTime ? args[0].date : args[0];
    return date instanceof FeelDate && args[1] instanceof FeelTime ? new FeelDateTime(date, args[1]) : bad(rt, 'date and time', 'needs a date and a time');
  }
  const [from] = args;
  if (str(from)) return FeelDateTime.parse(from) ?? bad(rt, 'date and time', `"${from}" is not a date and time`);
  if (from instanceof FeelDateTime) return from;
  if (from instanceof FeelDate) return new FeelDateTime(from, FeelTime.of(0, 0, 0, { offset: 0 })!);
  return bad(rt, 'date and time', 'needs a text or a date');
});
define('time', [['from'], ['hour', 'minute', 'second'], ['hour', 'minute', 'second', 'offset']], (args, rt) => {
  if (args.length >= 3) {
    const [h, m] = [int(args[0]), int(args[1])];
    const offset = args[3] ?? null;
    if (h === null || m === null || !isNumber(args[2]) || (offset !== null && !(offset instanceof DaysDuration))) return bad(rt, 'time', 'needs numbers (and an offset duration)');
    return FeelTime.of(h, m, args[2], offset ? { offset: (offset as DaysDuration).seconds.toNumber() } : null) ?? bad(rt, 'time', 'not a time of the day');
  }
  const [from] = args;
  if (str(from)) return FeelTime.parse(from) ?? bad(rt, 'time', `"${from}" is not a time (hh:mm:ss)`);
  if (from instanceof FeelTime) return from;
  if (from instanceof FeelDateTime) return from.time;
  if (from instanceof FeelDate) return FeelTime.of(0, 0, 0, { offset: 0 });
  return bad(rt, 'time', 'needs a text or a date and time');
});
define('duration', [['from']], ([from], rt) => {
  if (from instanceof DaysDuration || from instanceof MonthsDuration) return from;
  return str(from) ? parseDuration(from) ?? bad(rt, 'duration', `"${from}" is not a duration (P1Y2M, P3DT4H)`) : bad(rt, 'duration', 'needs a text');
});
define('years and months duration', [['from', 'to']], ([from, to], rt) => {
  const date = (v: FeelValue) => (v instanceof FeelDateTime ? v.date : v instanceof FeelDate ? v : null);
  const [a, b] = [date(from), date(to)];
  if (!a || !b) return bad(rt, 'years and months duration', 'needs two dates');
  let months = (b.year - a.year) * 12 + (b.month - a.month);
  if (months > 0 && b.day < a.day) months -= 1;
  else if (months < 0 && b.day > a.day) months += 1;
  return new MonthsDuration(months);
});
define('number', [['from'], ['from', 'grouping separator', 'decimal separator']], ([from, group = null, dec = null], rt) => {
  if (isNumber(from)) return from;
  if (!str(from)) return bad(rt, 'number', 'needs a text');
  if ((group !== null && group !== ' ' && group !== ',' && group !== '.') || (dec !== null && dec !== ',' && dec !== '.') || (group !== null && group === dec)) return bad(rt, 'number', 'wrong separators');
  let text = from;
  if (group !== null) text = text.split(group as string).join('');
  if (dec !== null && dec !== '.') { if (text.includes('.')) return bad(rt, 'number', `"${from}" is not a number`); text = text.replace(dec as string, '.'); }
  return /^[+-]?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?$/.test(text) ? num(text) : bad(rt, 'number', `"${from}" is not a number`);
});
define('string', [['from'], ['mask']], ([from]) => toText(from));
define('context', [['entries']], ([entries], rt) => {
  const out = new FeelContext();
  for (const e of asList(entries)) {
    if (!(e instanceof FeelContext) || !str(e.get('key')) || !e.has('value')) return bad(rt, 'context', 'needs entries with a key and a value');
    if (out.has(e.get('key') as string)) return bad(rt, 'context', 'the same key appears twice');
    out.set(e.get('key') as string, e.get('value'));
  }
  return out;
});
define('range', [['from']], ([from], rt) => {
  if (!str(from)) return bad(rt, 'range', 'needs a text');
  const m = /^\s*([[(\]])\s*(.*?)\s*\.\.\s*(.*?)\s*([\])[])\s*$/.exec(from);
  const value = (t: string): FeelValue | undefined => {
    if (t === '') return null;
    if (/^-?(\d+(\.\d+)?|\.\d+)$/.test(t)) return num(t);
    const at = /^@?"(.*)"$/.exec(t);
    if (!at) return undefined;
    return t.startsWith('@') ? temporal(at[1]) ?? undefined : at[1];
  };
  if (!m) return bad(rt, 'range', `"${from}" is not a range`);
  const [a, b] = [value(m[2]), value(m[3])];
  if (a === undefined || b === undefined || (a === null && b === null) || (a !== null && b !== null && (compare(a, b) ?? 1) > 0)) return bad(rt, 'range', `"${from}" is not a range`);
  return new FeelRange(m[1] === '[' && a !== null, a, b, m[4] === ']' && b !== null);
});

/** `@"…"`: a date, a time, a date and time or a duration. */
export function temporal(text: string): FeelValue {
  return FeelDate.parse(text) ?? FeelTime.parse(text) ?? (text.includes('T') ? FeelDateTime.parse(text) : null) ?? parseDuration(text);
}

// --- boolean ------------------------------------------------------------------------------------------------------------

define('not', [['negand']], ([v]) => (typeof v === 'boolean' ? !v : null));
define('is', [['value1', 'value2']], ([a, b]) => {
  if (kindOf(a) !== kindOf(b)) return false;
  if (a instanceof FeelTime && b instanceof FeelTime) return a.second.eq(b.second) && a.hour === b.hour && a.minute === b.minute && sameZone(a.zone, b.zone);
  if (a instanceof FeelDateTime && b instanceof FeelDateTime) return a.date.toString() === b.date.toString() && a.time.toString() === b.time.toString();
  return equals(a, b) === true;
});
define('all', [['list']], (args) => {
  let unknown = false;
  for (const v of spread(args)) { if (v === false) return false; if (v !== true) unknown = true; }
  return unknown ? null : true;
}, true);
define('any', [['list']], (args) => {
  let unknown = false;
  for (const v of spread(args)) { if (v === true) return true; if (v !== false) unknown = true; }
  return unknown ? null : false;
}, true);

// --- text ---------------------------------------------------------------------------------------------------------------

const text2 = (name: string, params: [string, string], impl: (a: string, b: string) => FeelValue) =>
  define(name, [params], ([a, b], rt) => (str(a) && str(b) ? impl(a, b) : bad(rt, name, 'needs two texts')));

define('substring', [['string', 'start position'], ['string', 'start position', 'length']], ([s, start, length], rt) => {
  const from = int(start);
  const n = length === undefined || length === null ? Infinity : int(length);
  if (!str(s) || from === null || n === null || from === 0 || n < 1) return bad(rt, 'substring', 'needs a text, a start position (not 0) and a positive length');
  const cs = chars(s);
  const begin = from > 0 ? from - 1 : Math.max(0, cs.length + from);
  return cs.slice(begin, n === Infinity ? undefined : begin + n).join('');
});
define('string length', [['string']], ([s], rt) => (str(s) ? num(chars(s).length) : bad(rt, 'string length', 'needs a text')));
define('upper case', [['string']], ([s], rt) => (str(s) ? s.toUpperCase() : bad(rt, 'upper case', 'needs a text')));
define('lower case', [['string']], ([s], rt) => (str(s) ? s.toLowerCase() : bad(rt, 'lower case', 'needs a text')));
define('trim', [['string']], ([s], rt) => (str(s) ? s.trim() : bad(rt, 'trim', 'needs a text')));
text2('substring before', ['string', 'match'], (s, m) => { const i = s.indexOf(m); return i < 0 ? '' : s.slice(0, i); });
text2('substring after', ['string', 'match'], (s, m) => { const i = s.indexOf(m); return i < 0 ? '' : s.slice(i + m.length); });
text2('contains', ['string', 'match'], (s, m) => s.includes(m));
text2('starts with', ['string', 'match'], (s, m) => s.startsWith(m));
text2('ends with', ['string', 'match'], (s, m) => s.endsWith(m));

const regexes = new Map<string, RegExp | string>();
/**
 * A regular expression that cannot take exponential time: patterns are checked (no nested repetition, bounded length)
 * because one institution's rule must never stall the engine the others share.
 */
export function safeRegex(pattern: string, flags = ''): RegExp | string {
  const key = `${flags}/${pattern}`;
  let found = regexes.get(key);
  if (found) return found;
  found = compileRegex(pattern, flags);
  if (regexes.size > 500) regexes.clear();
  regexes.set(key, found);
  return found;
}
const MAX_REPETITIONS = 4;
/** The longest text a pattern with so many unbounded repetitions may be tried on. */
const REGEX_TEXT = [10_000, 10_000, 1_500, 300, 120];
const repetitions = (source: string) => (source.replace(/\\./g, 'e').replace(/\[[^\]]*\]/g, 'c').match(/[*+]|\{\d+,\}/g) ?? []).length;
function compileRegex(pattern: string, flags: string): RegExp | string {
  if (pattern.length > 500) return 'the pattern is longer than 500 characters';
  if (/[^smix]/.test(flags)) return `unknown flags "${flags}"`;
  let body = pattern;
  if (flags.includes('x')) body = body.replace(/\s+/g, '');
  // Nested repetition — (a+)+, (a*b?)*, (x|xy)+ — is what backtracks exponentially.
  const stack: Array<{ repeats: boolean; alternatives: boolean }> = [{ repeats: false, alternatives: false }];
  const quantified = (i: number) => /^([*+]|\{\d+,?\d*\})/.exec(body.slice(i));
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\\') { if (/[1-9]/.test(body[i + 1] ?? '')) return 'back-references are not supported'; i += 1; continue; }
    if (c === '[') { for (i += body[i + 1] === ']' ? 2 : 1; i < body.length && body[i] !== ']'; i++) if (body[i] === '\\') i += 1; continue; }
    if (c === '(') { stack.push({ repeats: false, alternatives: false }); if (/^\(\?(<?[=!])/.test(body.slice(i))) return 'look-around is not supported'; continue; }
    if (c === '|') { stack[stack.length - 1].alternatives = true; continue; }
    if (c === ')') {
      const inner = stack.pop();
      if (!inner || !stack.length) return 'the pattern has an unmatched parenthesis';
      if (quantified(i + 1) && (inner.repeats || inner.alternatives)) return 'a repeated group may not hold repetitions or alternatives (it could take exponential time)';
      if (inner.repeats) stack[stack.length - 1].repeats = true;
      continue;
    }
    if (quantified(i)) stack[stack.length - 1].repeats = true;
  }
  // Repetitions one after the other — .*.*.*x — backtrack polynomially, optionals — a?a?a? — exponentially: few of them.
  const stripped = body.replace(/\\./g, 'e').replace(/\[[^\]]*\]/g, 'c');
  const unbounded = (stripped.match(/[*+]|\{\d+,\}|\{\d*,?(?:[3-9]\d|\d{3,})\}/g) ?? []).length;
  if (unbounded > MAX_REPETITIONS) return `a pattern may repeat without limit ${MAX_REPETITIONS} times at most`;
  if ((stripped.match(/\?|\{\d+,\d+\}/g) ?? []).length > 12) return 'a pattern may have 12 optional parts at most';
  try {
    return new RegExp(body, `u${flags.includes('i') ? 'i' : ''}${flags.includes('s') ? 's' : ''}${flags.includes('m') ? 'm' : ''}`);
  } catch (error) { return (error as Error).message; }
}
function regex(rt: FeelRuntime, fn: string, input: string, pattern: string, flags: string, global = false): RegExp | null {
  // Polynomial patterns (.*a.*b) stay affordable on bounded text.
  const limit = REGEX_TEXT[Math.min(repetitions(pattern), MAX_REPETITIONS)];
  if (input.length > limit) return bad(rt, fn, `the text is longer than the ${limit} characters this pattern may be tried on`);
  rt.spend(Math.ceil(input.length / 20));
  const r = safeRegex(pattern, flags);
  if (typeof r === 'string') return bad(rt, fn, r);
  return global ? new RegExp(r.source, `${r.flags}g`) : r;
}
define('matches', [['input', 'pattern'], ['input', 'pattern', 'flags']], ([s, p, f = null], rt) => {
  if (!str(s) || !str(p) || (f !== null && !str(f))) return bad(rt, 'matches', 'needs texts');
  return regex(rt, 'matches', s, p, f ?? '')?.test(s) ?? null;
});
define('replace', [['input', 'pattern', 'replacement'], ['input', 'pattern', 'replacement', 'flags']], ([s, p, r, f = null], rt) => {
  if (!str(s) || !str(p) || !str(r) || (f !== null && !str(f))) return bad(rt, 'replace', 'needs texts');
  const re = regex(rt, 'replace', s, p, f ?? '', true);
  return re ? s.replace(re, r.replace(/\$0/g, '$$&').replace(/\\\$/g, '$$$$')) : null;
});
define('split', [['string', 'delimiter']], ([s, d], rt) => {
  if (!str(s) || !str(d)) return bad(rt, 'split', 'needs two texts');
  const re = regex(rt, 'split', s, d, '');
  return re ? s.split(re).map((x) => x ?? '') : null;
});
define('string join', [['list'], ['list', 'delimiter'], ['list', 'delimiter', 'prefix', 'suffix']], ([list, d = null, prefix = null, suffix = null], rt) => {
  const items = asList(list).filter((v) => v !== null);
  if (!items.every(str) || [d, prefix, suffix].some((v) => v !== null && !str(v))) return bad(rt, 'string join', 'needs a list of texts');
  return `${prefix ?? ''}${items.join((d as string) ?? '')}${suffix ?? ''}`;
});

// --- lists --------------------------------------------------------------------------------------------------------------

define('list contains', [['list', 'element']], ([list, e], rt) => (list === null ? bad(rt, 'list contains', 'needs a list') : asList(list).some((v) => equals(v, e) === true)));
define('count', [['list']], ([list], rt) => (list === null ? bad(rt, 'count', 'needs a list') : num(asList(list).length)));
const extreme = (name: string, sign: 1 | -1) => define(name, [['list']], (args, rt) => {
  const list = spread(args);
  if (!list.length || list.some((v) => v === null)) return null;
  let best = list[0];
  for (const v of list.slice(1)) {
    const c = compare(v, best);
    if (c === null) return bad(rt, name, 'the items cannot be compared');
    if (c * sign > 0) best = v;
  }
  return list.length === 1 && compare(best, best) === null ? bad(rt, name, 'the items cannot be compared') : best;
}, true);
extreme('max', 1);
extreme('min', -1);
const aggregate = (name: string, impl: (list: Decimal[], rt: FeelRuntime) => FeelValue) => define(name, [['list']], (args, rt) => {
  const list = spread(args);
  if (!list.length) return null;
  return allNumbers(list) ? impl(list, rt) : bad(rt, name, 'needs numbers');
}, true);
const total = (list: Decimal[]) => list.reduce((a, b) => a.plus(b), num(0));
const mean = (list: Decimal[]) => total(list).div(list.length);
aggregate('sum', total);
aggregate('product', (list) => list.reduce((a, b) => a.times(b), num(1)));
aggregate('mean', mean);
aggregate('median', (list) => { const s = [...list].sort((a, b) => a.cmp(b)); const m = s.length >> 1; return s.length % 2 ? s[m] : s[m - 1].plus(s[m]).div(2); });
aggregate('stddev', (list, rt) => {
  if (list.length < 2) return bad(rt, 'stddev', 'needs two numbers or more');
  const m = mean(list);
  return total(list.map((v) => v.minus(m).pow(2))).div(list.length - 1).sqrt();
});
define('mode', [['list']], (args, rt) => {
  const list = spread(args);
  if (!allNumbers(list)) return bad(rt, 'mode', 'needs numbers');
  const counts = new Map<string, { value: Decimal; n: number }>();
  for (const v of list) { const k = v.toString(); const c = counts.get(k); if (c) c.n += 1; else counts.set(k, { value: v, n: 1 }); }
  const most = Math.max(0, ...[...counts.values()].map((c) => c.n));
  return [...counts.values()].filter((c) => c.n === most).map((c) => c.value).sort((a, b) => a.cmp(b));
}, true);
define('sublist', [['list', 'start position'], ['list', 'start position', 'length']], ([list, start, length], rt) => {
  const from = int(start);
  const n = length === undefined || length === null ? Infinity : int(length);
  if (list === null || from === null || from === 0 || n === null || n < 1) return bad(rt, 'sublist', 'needs a list and positions');
  const l = asList(list);
  const begin = from > 0 ? from - 1 : l.length + from;
  return begin < 0 || begin >= l.length || (n !== Infinity && begin + n > l.length) ? bad(rt, 'sublist', 'outside the list') : l.slice(begin, n === Infinity ? undefined : begin + n);
});
define('append', [['list', 'item']], ([list, ...items]) => [...(list === null ? [] : asList(list)), ...items], true);
define('concatenate', [['list']], (args) => args.flatMap((a) => asList(a)), true);
define('insert before', [['list', 'position', 'newItem']], ([list, position, item], rt) => {
  const p = int(position);
  const l = list === null ? null : asList(list);
  if (!l || p === null || p === 0 || Math.abs(p) > l.length) return bad(rt, 'insert before', 'the position is outside the list');
  const i = p > 0 ? p - 1 : l.length + p;
  return [...l.slice(0, i), item, ...l.slice(i)];
});
define('remove', [['list', 'position']], ([list, position], rt) => {
  const p = int(position);
  const l = list === null ? null : asList(list);
  if (!l || p === null || p === 0 || Math.abs(p) > l.length) return bad(rt, 'remove', 'the position is outside the list');
  const i = p > 0 ? p - 1 : l.length + p;
  return [...l.slice(0, i), ...l.slice(i + 1)];
});
define('list replace', [['list', 'position', 'newItem'], ['list', 'match', 'newItem']], ([list, where, item], rt) => {
  if (list === null) return bad(rt, 'list replace', 'needs a list');
  const l = asList(list);
  if (isFunction(where)) {
    const out: FeelValue[] = [];
    for (const v of l) { const r = rt.call(where, [v, item]); if (typeof r !== 'boolean') return bad(rt, 'list replace', 'the match must answer true or false'); out.push(r ? item : v); }
    return out;
  }
  const p = int(where);
  if (p === null || p === 0 || Math.abs(p) > l.length) return bad(rt, 'list replace', 'the position is outside the list');
  const i = p > 0 ? p - 1 : l.length + p;
  return l.map((v, j) => (j === i ? item : v));
});
define('reverse', [['list']], ([list], rt) => (list === null ? bad(rt, 'reverse', 'needs a list') : [...asList(list)].reverse()));
define('index of', [['list', 'match']], ([list, m], rt) => (list === null ? bad(rt, 'index of', 'needs a list') : asList(list).flatMap((v, i) => (equals(v, m) === true ? [num(i + 1)] : []))));
const distinct = (list: FeelValue[], rt: FeelRuntime) => {
  const out: FeelValue[] = [];
  for (const v of list) { rt.spend(out.length); if (!out.some((o) => equals(o, v) === true)) out.push(v); }
  return out;
};
define('distinct values', [['list']], ([list], rt) => (list === null ? bad(rt, 'distinct values', 'needs a list') : distinct(asList(list), rt)));
define('union', [['list']], (args, rt) => distinct(args.flatMap((a) => asList(a)), rt), true);
define('duplicate values', [['list']], ([list], rt) => {
  if (list === null) return bad(rt, 'duplicate values', 'needs a list');
  const l = asList(list);
  return distinct(l.filter((v) => l.filter((o) => equals(o, v) === true).length > 1), rt);
});
define('flatten', [['list']], ([list], rt) => {
  if (list === null) return bad(rt, 'flatten', 'needs a list');
  const go = (v: FeelValue): FeelValue[] => (Array.isArray(v) ? v.flatMap(go) : [v]);
  return go(asList(list));
});
define('sort', [['list'], ['list', 'precedes']], ([list, precedes], rt) => {
  if (list === null) return bad(rt, 'sort', 'needs a list');
  const items = [...asList(list)];
  rt.spend(items.length * 4);
  let failed = false;
  const before = (a: FeelValue, b: FeelValue): boolean => {
    if (isFunction(precedes ?? null)) return rt.call(precedes as FeelFunction, [a, b]) === true;
    const c = compare(a, b);
    if (c === null) failed = true;
    return (c ?? 0) < 0;
  };
  // Merge sort: stable, and the same order of comparisons on every engine.
  const sort = (l: FeelValue[]): FeelValue[] => {
    if (l.length < 2) return l;
    const [a, b] = [sort(l.slice(0, l.length >> 1)), sort(l.slice(l.length >> 1))];
    const out: FeelValue[] = [];
    let [i, j] = [0, 0];
    while (i < a.length && j < b.length) out.push(before(b[j], a[i]) ? b[j++] : a[i++]);
    return [...out, ...a.slice(i), ...b.slice(j)];
  };
  const sorted = sort(items);
  return failed ? bad(rt, 'sort', 'the items cannot be compared') : sorted;
});

// --- numbers ------------------------------------------------------------------------------------------------------------

type RoundingMode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
const rounding = (name: string, mode: RoundingMode) => define(name, [['n'], ['n', 'scale']], ([n, scale], rt) => {
  const s = scale === undefined ? 0 : int(scale);
  if (!isNumber(n) || s === null || Math.abs(s) > 6111) return bad(rt, name, 'needs a number and a whole scale');
  return round(n, s, mode);
});
const round = (n: Decimal, scale: number, mode: RoundingMode): Decimal => {
  if (scale >= 0) return n.toDecimalPlaces(scale, mode);
  const unit = num(10).pow(-scale);
  return n.div(unit).toDecimalPlaces(0, mode).times(unit);
};
define('decimal', [['n', 'scale']], ([n, scale], rt) => {
  const s = int(scale);
  return isNumber(n) && s !== null && Math.abs(s) <= 6111 ? round(n, s, Decimal.ROUND_HALF_EVEN) : bad(rt, 'decimal', 'needs a number and a whole scale');
});
rounding('floor', Decimal.ROUND_FLOOR);
rounding('ceiling', Decimal.ROUND_CEIL);
rounding('round up', Decimal.ROUND_UP);
rounding('round down', Decimal.ROUND_DOWN);
rounding('round half up', Decimal.ROUND_HALF_UP);
rounding('round half down', Decimal.ROUND_HALF_DOWN);
define('abs', [['n']], ([n], rt) => {
  if (isNumber(n)) return n.abs();
  if (n instanceof DaysDuration) return new DaysDuration(n.seconds.abs());
  if (n instanceof MonthsDuration) return new MonthsDuration(Math.abs(n.months));
  return bad(rt, 'abs', 'needs a number or a duration');
});
define('modulo', [['dividend', 'divisor']], ([a, b], rt) => (isNumber(a) && isNumber(b) && !b.isZero() ? a.minus(b.times(a.div(b).floor())) : bad(rt, 'modulo', 'needs two numbers (the divisor not 0)')));
define('sqrt', [['number']], ([n], rt) => (isNumber(n) && !n.isNegative() ? n.sqrt() : bad(rt, 'sqrt', 'needs a number not below 0')));
define('log', [['number']], ([n], rt) => (isNumber(n) && n.gt(0) ? n.ln() : bad(rt, 'log', 'needs a number above 0')));
define('exp', [['number']], ([n], rt) => (isNumber(n) && n.abs().lte(10000) ? finite(n.exp(), rt, 'exp') : bad(rt, 'exp', 'needs a number up to 10,000')));
define('odd', [['number']], ([n], rt) => (isNumber(n) ? n.isInteger() && !n.mod(2).isZero() : bad(rt, 'odd', 'needs a number')));
define('even', [['number']], ([n], rt) => (isNumber(n) ? n.isInteger() && n.mod(2).isZero() : bad(rt, 'even', 'needs a number')));
export const finite = (d: Decimal, rt: FeelRuntime, what: string): FeelValue => (d.isFinite() ? d.toSignificantDigits(34) : rt.warn(`${what}: the result is too large`));

// --- dates --------------------------------------------------------------------------------------------------------------

const dateOf = (v: FeelValue) => (v instanceof FeelDateTime ? v.date : v instanceof FeelDate ? v : null);
const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ofDate = (name: string, impl: (d: FeelDate) => FeelValue) => define(name, [['date']], ([v], rt) => { const d = dateOf(v); return d ? impl(d) : bad(rt, name, 'needs a date'); });
ofDate('day of year', (d) => num(d.epochDay - epochDay(d.year, 1, 1) + 1));
ofDate('day of week', (d) => dayNames[d.weekday - 1]);
ofDate('month of year', (d) => monthNames[d.month - 1]);
ofDate('week of year', (d) => {
  // ISO 8601: the week holding the year's first Thursday is week 1.
  const thursday = FeelDate.fromEpochDay(d.epochDay - d.weekday + 4)!;
  return num(Math.floor((thursday.epochDay - epochDay(thursday.year, 1, 1)) / 7) + 1);
});
ofDate('last day of month', (d) => num(daysInMonth(d.year, d.month)));

// --- ranges (DMN 1.3 §10.3.4.8) -------------------------------------------------------------------------------------------

const isRange = (v: FeelValue): v is FeelRange => v instanceof FeelRange;
function rangePair(name: string, params: [string, string], impl: (a: FeelValue, b: FeelValue) => boolean | null) {
  define(name, [params], ([a, b], rt) => impl(a, b) ?? bad(rt, name, 'needs comparable points or ranges'));
}
const and = (...vs: Array<boolean | null>): boolean | null => (vs.includes(false) ? false : vs.includes(null) ? null : true);
const or = (...vs: Array<boolean | null>): boolean | null => (vs.includes(true) ? true : vs.includes(null) ? null : false);
const lt = (a: FeelValue, b: FeelValue) => { const c = compare(a, b); return c === null ? null : c < 0; };
const eq = (a: FeelValue, b: FeelValue) => { const c = compare(a, b); return c === null ? null : c === 0; };
const before = (a: FeelValue, b: FeelValue): boolean | null => {
  if (isRange(a) && isRange(b)) return or(lt(a.end, b.start), and(!(a.endIncluded && b.startIncluded), eq(a.end, b.start)));
  if (isRange(a)) return or(lt(a.end, b), and(!a.endIncluded, eq(a.end, b)));
  if (isRange(b)) return or(lt(a, b.start), and(!b.startIncluded, eq(a, b.start)));
  return lt(a, b);
};
const includes = (a: FeelValue, b: FeelValue): boolean | null => {
  if (!isRange(a)) return null;
  if (!isRange(b)) return inRange(b, a);
  return and(or(lt(a.start, b.start), and(eq(a.start, b.start), a.startIncluded || !b.startIncluded)), or(lt(b.end, a.end), and(eq(a.end, b.end), a.endIncluded || !b.endIncluded)));
};
rangePair('before', ['point1', 'point2'], before);
rangePair('after', ['point1', 'point2'], (a, b) => before(b, a));
rangePair('meets', ['range1', 'range2'], (a, b) => (isRange(a) && isRange(b) ? and(a.endIncluded, b.startIncluded, eq(a.end, b.start)) : null));
rangePair('met by', ['range1', 'range2'], (a, b) => (isRange(a) && isRange(b) ? and(a.startIncluded, b.endIncluded, eq(a.start, b.end)) : null));
rangePair('overlaps', ['range1', 'range2'], (a, b) => (isRange(a) && isRange(b) ? and(
  or(lt(b.start, a.end), and(eq(a.end, b.start), a.endIncluded, b.startIncluded)), or(lt(a.start, b.end), and(eq(b.end, a.start), b.endIncluded, a.startIncluded))) : null));
const overlapsBefore = (a: FeelValue, b: FeelValue) => (isRange(a) && isRange(b) ? and(
  or(lt(a.start, b.start), and(eq(a.start, b.start), a.startIncluded, !b.startIncluded)),
  or(lt(b.start, a.end), and(eq(a.end, b.start), a.endIncluded, b.startIncluded)),
  or(lt(a.end, b.end), and(eq(a.end, b.end), !a.endIncluded || b.endIncluded))) : null);
rangePair('overlaps before', ['range1', 'range2'], overlapsBefore);
rangePair('overlaps after', ['range1', 'range2'], (a, b) => (isRange(a) && isRange(b) ? and(
  or(lt(b.start, a.start), and(eq(b.start, a.start), b.startIncluded, !a.startIncluded)),
  or(lt(a.start, b.end), and(eq(b.end, a.start), b.endIncluded, a.startIncluded)),
  or(lt(b.end, a.end), and(eq(b.end, a.end), a.endIncluded, !b.endIncluded))) : null));
const finishes = (a: FeelValue, b: FeelValue) => (!isRange(b) ? null : isRange(a)
  ? and(a.endIncluded === b.endIncluded, eq(a.end, b.end), or(lt(b.start, a.start), and(eq(a.start, b.start), !a.startIncluded || b.startIncluded))) : and(b.endIncluded, eq(a, b.end)));
const starts = (a: FeelValue, b: FeelValue) => (!isRange(b) ? null : isRange(a)
  ? and(a.startIncluded === b.startIncluded, eq(a.start, b.start), or(lt(a.end, b.end), and(eq(a.end, b.end), !a.endIncluded || b.endIncluded))) : and(b.startIncluded, eq(a, b.start)));
rangePair('finishes', ['point', 'range'], finishes);
rangePair('finished by', ['range', 'point'], (a, b) => finishes(b, a));
rangePair('includes', ['range', 'point'], includes);
rangePair('during', ['point', 'range'], (a, b) => includes(b, a));
rangePair('starts', ['point', 'range'], starts);
rangePair('started by', ['range', 'point'], (a, b) => starts(b, a));
rangePair('coincides', ['point1', 'point2'], (a, b) => (isRange(a) && isRange(b)
  ? and(a.startIncluded === b.startIncluded, a.endIncluded === b.endIncluded, eq(a.start, b.start), eq(a.end, b.end)) : isRange(a) || isRange(b) ? null : eq(a, b)));

// --- contexts -------------------------------------------------------------------------------------------------------------

define('get value', [['m', 'key'], ['context', 'key']], ([m, key], rt) => (m instanceof FeelContext && str(key) ? m.get(key) : bad(rt, 'get value', 'needs a context and a key')));
define('get entries', [['m'], ['context']], ([m], rt) => (m instanceof FeelContext ? [...m.entries].map(([k, v]) => new FeelContext([['key', k], ['value', v]])) : bad(rt, 'get entries', 'needs a context')));
const put = (c: FeelContext, path: string[], value: FeelValue): FeelContext | null => {
  const [head, ...rest] = path;
  const out = new FeelContext(c.entries);
  if (!rest.length) return out.set(head, value);
  const inner = c.get(head);
  if (inner !== null && !(inner instanceof FeelContext)) return null;
  const next = put(inner ?? new FeelContext(), rest, value);
  return next && out.set(head, next);
};
define('context put', [['context', 'key', 'value'], ['context', 'keys', 'value']], ([c, key, value], rt) => {
  const keys = asList(key);
  if (!(c instanceof FeelContext) || !keys.length || !keys.every(str)) return bad(rt, 'context put', 'needs a context and a key');
  return put(c, keys as string[], value) ?? bad(rt, 'context put', 'the path does not lead to a context');
});
define('context merge', [['contexts']], ([list], rt) => {
  const out = new FeelContext();
  for (const c of asList(list)) { if (!(c instanceof FeelContext)) return bad(rt, 'context merge', 'needs contexts'); for (const [k, v] of c.entries) out.set(k, v); }
  return out;
});

export const BUILTIN_FUNCTIONS: ReadonlyMap<string, FeelFunction> = registry;
/** Names the parser knows as functions (`now` and `today` included, to say why they are refused). */
export const BUILTIN_NAMES: ReadonlySet<string> = new Set([...registry.keys(), ...NON_DETERMINISTIC]);
