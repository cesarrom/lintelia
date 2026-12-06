import DecimalJs from 'decimal.js';

/**
 * FEEL values. Numbers are decimals with 34 significant digits rounded half-even (IEEE 754-2008 decimal128, as the DMN
 * specification asks): `0.1 + 0.2 = 0.3`, and money never drifts. A private clone, so nobody else's configuration of
 * decimal.js can change a result.
 */
export const Decimal = DecimalJs.clone({ precision: 34, rounding: DecimalJs.ROUND_HALF_EVEN, toExpNeg: -40, toExpPos: 40, minE: -6143, maxE: 6144, modulo: DecimalJs.ROUND_FLOOR, defaults: true });
export type Decimal = InstanceType<typeof Decimal>;
export const isNumber = (value: unknown): value is Decimal => value instanceof Decimal;
export const num = (value: string | number | bigint | Decimal): Decimal => new Decimal(typeof value === 'bigint' ? value.toString() : value).toSignificantDigits(34);

export type FeelValue =
  | null | boolean | string | Decimal | FeelDate | FeelTime | FeelDateTime | DaysDuration | MonthsDuration
  | FeelRange | FeelContext | FeelFunction | FeelValue[];

/** Ordered map of names to values (FEEL contexts). Never a plain object: keys come from models and payloads. */
export class FeelContext {
  readonly entries: Map<string, FeelValue>;
  constructor(entries?: Iterable<readonly [string, FeelValue]>) { this.entries = new Map(entries); }
  get(key: string): FeelValue { return this.entries.get(key) ?? null; }
  has(key: string) { return this.entries.has(key); }
  set(key: string, value: FeelValue) { this.entries.set(key, value); return this; }
  keys() { return [...this.entries.keys()]; }
}

export class FeelRange {
  constructor(
    readonly startIncluded: boolean, readonly start: FeelValue,
    readonly end: FeelValue, readonly endIncluded: boolean,
  ) { }
}

export interface FeelFunction {
  readonly kind: 'function';
  readonly name: string;
  /** Names of the parameters, per overload (named arguments pick the overload). */
  readonly params: string[][];
  readonly variadic?: boolean;
  invoke(args: FeelValue[], runtime: FeelRuntime): FeelValue;
}
export const isFunction = (value: unknown): value is FeelFunction => !!value && typeof value === 'object' && (value as FeelFunction).kind === 'function';

/** What an evaluation carries: its budget (deterministic, counted in steps, never in time) and its warnings. */
export interface FeelRuntime {
  step(): void;
  /** Counts work proportional to a size (building long lists or strings). */
  spend(amount: number): void;
  warn(message: string): null;
  call(fn: FeelFunction, args: FeelValue[]): FeelValue;
}

export class FeelBudgetError extends Error {
  constructor(limit: number) { super(`The evaluation needs more than ${limit} steps (a loop or a recursion without end?)`); }
}

// --- calendar arithmetic (proleptic Gregorian, no Date objects: nothing depends on the host's time zone) ----------------

export const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const daysInMonth = (y: number, m: number) => (m === 2 && isLeap(y) ? 29 : MONTH_DAYS[m - 1]);

/** Days since 1970-01-01 (Howard Hinnant's algorithm). */
export function epochDay(y: number, m: number, d: number): number {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}
export function fromEpochDay(z: number): { year: number; month: number; day: number } {
  const s = z + 719468;
  const era = Math.floor(s / 146097);
  const doe = s - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: yoe + era * 400 + (month <= 2 ? 1 : 0), month, day: doy - Math.floor((153 * mp + 2) / 5) + 1 };
}
const pad = (n: number, width = 2) => String(Math.abs(n)).padStart(width, '0');
const MAX_YEAR = 999999999;

export class FeelDate {
  private constructor(readonly year: number, readonly month: number, readonly day: number) { }
  static of(year: number, month: number, day: number): FeelDate | null {
    if (![year, month, day].every(Number.isInteger) || Math.abs(year) > MAX_YEAR || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
    return new FeelDate(year, month, day);
  }
  static parse(text: string): FeelDate | null {
    const m = /^(-?)(\d{4,9})-(\d{2})-(\d{2})$/.exec(text);
    if (!m || (m[2].length > 4 && m[2].startsWith('0'))) return null;
    return FeelDate.of(Number(m[1] + m[2]), Number(m[3]), Number(m[4]));
  }
  static fromEpochDay(n: number) { const { year, month, day } = fromEpochDay(n); return FeelDate.of(year, month, day); }
  get epochDay() { return epochDay(this.year, this.month, this.day); }
  /** ISO weekday, Monday = 1. */
  get weekday() { return ((this.epochDay + 3) % 7 + 7) % 7 + 1; }
  plusMonths(months: number): FeelDate | null {
    const total = this.year * 12 + (this.month - 1) + months;
    const year = Math.floor(total / 12);
    const month = total - year * 12 + 1;
    return FeelDate.of(year, month, Math.min(this.day, daysInMonth(year, month)));
  }
  toString() { return `${this.year < 0 ? '-' : ''}${pad(this.year, 4)}-${pad(this.month)}-${pad(this.day)}`; }
}

/** Zone of a time: an offset in seconds, an IANA name, or nothing (local). */
export type Zone = { offset: number } | { name: string } | null;

function parseZone(text: string | undefined): Zone | undefined {
  if (!text) return null;
  if (text === 'Z' || text === 'z') return { offset: 0 };
  if (text.startsWith('@')) {
    const name = text.slice(1);
    try { new Intl.DateTimeFormat('en-GB', { timeZone: name }); } catch { return undefined; }
    return /^(Etc\/UTC|UTC)$/.test(name) ? { name } : { name };
  }
  const m = /^([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!m) return undefined;
  const [h, min, s] = [Number(m[2]), Number(m[3]), Number(m[4] ?? 0)];
  if (h > 18 || min > 59 || s > 59 || (h === 18 && (min || s))) return undefined;
  return { offset: (m[1] === '-' ? -1 : 1) * (h * 3600 + min * 60 + s) };
}
export const zoneString = (zone: Zone): string => {
  if (!zone) return '';
  if ('name' in zone) return `@${zone.name}`;
  if (zone.offset === 0) return 'Z';
  const abs = Math.abs(zone.offset);
  const seconds = abs % 60;
  return `${zone.offset < 0 ? '-' : '+'}${pad(Math.floor(abs / 3600))}:${pad(Math.floor(abs / 60) % 60)}${seconds ? `:${pad(seconds)}` : ''}`;
};
export const sameZone = (a: Zone, b: Zone) => zoneString(a) === zoneString(b);

export class FeelTime {
  private constructor(readonly hour: number, readonly minute: number, readonly second: Decimal, readonly zone: Zone) { }
  static of(hour: number, minute: number, second: Decimal | number, zone: Zone = null): FeelTime | null {
    const s = second instanceof Decimal ? second : num(second);
    if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59 || s.lt(0) || s.gte(60)) return null;
    return new FeelTime(hour, minute, s, zone);
  }
  static parse(text: string): FeelTime | null {
    const m = /^T?(\d{2}):(\d{2}):(\d{2}(?:\.\d{1,9})?)(.*)$/.exec(text);
    if (!m) return null;
    const zone = parseZone(m[4] || undefined);
    return zone === undefined ? null : FeelTime.of(Number(m[1]), Number(m[2]), num(m[3]), zone);
  }
  /** Seconds since midnight, as written. */
  get seconds(): Decimal { return this.second.plus(this.hour * 3600 + this.minute * 60); }
  static fromSeconds(total: Decimal, zone: Zone): FeelTime {
    const day = num(86400);
    const t = total.mod(day).plus(day).mod(day);
    const whole = t.floor().toNumber();
    return new FeelTime(Math.floor(whole / 3600), Math.floor(whole / 60) % 60, t.minus(Math.floor(whole / 60) * 60), zone);
  }
  get offset(): number | null { return this.zone && 'offset' in this.zone ? this.zone.offset : null; }
  toString() { return `${pad(this.hour)}:${pad(this.minute)}:${this.second.lt(10) ? '0' : ''}${this.second.toFixed()}${zoneString(this.zone)}`; }
}

/** Offset (seconds) of an IANA zone at a local wall-clock time: the earlier offset wins in overlaps, like java.time. */
function zoneOffset(name: string, localSeconds: number): number {
  const at = (utc: number) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: name, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(utc * 1000).map((p) => [p.type, Number(p.value)]));
    return epochDay(parts.year, parts.month, parts.day) * 86400 + parts.hour * 3600 + parts.minute * 60 + parts.second - utc;
  };
  const before = at(localSeconds - 86400);
  if (at(localSeconds - before) === before) return before;
  const after = at(localSeconds + 86400);
  return at(localSeconds - after) === after ? after : before;
}

export class FeelDateTime {
  constructor(readonly date: FeelDate, readonly time: FeelTime) { }
  static parse(text: string): FeelDateTime | null {
    const index = text.indexOf('T');
    if (index < 0) {
      const only = FeelDate.parse(text);
      return only ? new FeelDateTime(only, FeelTime.of(0, 0, 0)!) : null;
    }
    const date = FeelDate.parse(text.slice(0, index));
    let timeText = text.slice(index + 1);
    if (/^24:00:00(\.0+)?/.test(timeText)) return null;
    const time = FeelTime.parse(timeText);
    return date && time && !timeText.startsWith('T') ? new FeelDateTime(date, time) : null;
  }
  get offset(): number | null {
    const zone = this.time.zone;
    if (!zone) return null;
    if ('offset' in zone) return zone.offset;
    return zoneOffset(zone.name, this.date.epochDay * 86400 + this.time.seconds.floor().toNumber());
  }
  /** Seconds on the wall clock since the epoch. */
  get localSeconds(): Decimal { return this.time.seconds.plus(num(this.date.epochDay).times(86400)); }
  get instant(): Decimal { return this.localSeconds.minus(this.offset ?? 0); }
  static fromLocalSeconds(total: Decimal, zone: Zone): FeelDateTime | null {
    const day = total.div(86400).floor();
    const date = Math.abs(day.toNumber()) < 3.6e11 ? FeelDate.fromEpochDay(day.toNumber()) : null;
    return date ? new FeelDateTime(date, FeelTime.fromSeconds(total.minus(day.times(86400)), zone)) : null;
  }
  toString() { return `${this.date}T${this.time}`; }
}

/** Days and time duration, in seconds. */
export class DaysDuration {
  constructor(readonly seconds: Decimal) { }
  get parts() {
    const abs = this.seconds.abs();
    const whole = abs.floor();
    const sign = this.seconds.isNegative() ? -1 : 1;
    const n = (value: Decimal) => { const v = value.times(sign); return v.isZero() ? num(0) : v; };
    const total = whole;
    const days = total.div(86400).floor();
    const rest = total.minus(days.times(86400));
    const hours = rest.div(3600).floor();
    const minutes = rest.minus(hours.times(3600)).div(60).floor();
    return { days: n(days), hours: n(hours), minutes: n(minutes), seconds: n(abs.minus(days.times(86400)).minus(hours.times(3600)).minus(minutes.times(60))) };
  }
  toString() {
    if (this.seconds.isZero()) return 'PT0S';
    const p = this.parts;
    const v = (d: Decimal) => d.abs().toFixed();
    const time = `${p.hours.isZero() ? '' : `${v(p.hours)}H`}${p.minutes.isZero() ? '' : `${v(p.minutes)}M`}${p.seconds.isZero() ? '' : `${v(p.seconds)}S`}`;
    return `${this.seconds.isNegative() ? '-' : ''}P${p.days.isZero() ? '' : `${v(p.days)}D`}${time ? `T${time}` : ''}`;
  }
}

/** Years and months duration, in months. */
export class MonthsDuration {
  constructor(readonly months: number) { }
  get years() { return Math.trunc(this.months / 12) || 0; }
  get restMonths() { return (this.months % 12) || 0; }
  toString() {
    if (!this.months) return 'P0M';
    const [y, m] = [Math.abs(this.years), Math.abs(this.restMonths)];
    return `${this.months < 0 ? '-' : ''}P${y ? `${y}Y` : ''}${m ? `${m}M` : ''}`;
  }
}

export function parseDuration(text: string): DaysDuration | MonthsDuration | null {
  let m = /^(-?)P(?:(\d{1,12})Y)?(?:(\d{1,12})M)?$/.exec(text);
  if (m && (m[2] || m[3])) {
    const months = Number(m[2] ?? 0) * 12 + Number(m[3] ?? 0);
    return Number.isSafeInteger(months) ? new MonthsDuration(months * (m[1] ? -1 : 1) || 0) : null;
  }
  m = /^(-?)P(?:(\d{1,15})D)?(?:T(?:(\d{1,15})H)?(?:(\d{1,15})M)?(?:(\d{1,15}(?:\.\d{1,9})?)S)?)?$/.exec(text);
  if (!m || !(m[2] || m[3] || m[4] || m[5]) || text.endsWith('T')) return null;
  const seconds = num(m[2] ?? 0).times(86400).plus(num(m[3] ?? 0).times(3600)).plus(num(m[4] ?? 0).times(60)).plus(num(m[5] ?? 0));
  return new DaysDuration(m[1] ? seconds.neg() : seconds);
}

// --- kinds, text ------------------------------------------------------------------------------------------------------

export type Kind = 'null' | 'boolean' | 'string' | 'number' | 'date' | 'time' | 'date and time' | 'days and time duration'
  | 'years and months duration' | 'range' | 'context' | 'function' | 'list';

export function kindOf(value: FeelValue): Kind {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'string') return 'string';
  if (Array.isArray(value)) return 'list';
  if (value instanceof Decimal) return 'number';
  if (value instanceof FeelDate) return 'date';
  if (value instanceof FeelTime) return 'time';
  if (value instanceof FeelDateTime) return 'date and time';
  if (value instanceof DaysDuration) return 'days and time duration';
  if (value instanceof MonthsDuration) return 'years and months duration';
  if (value instanceof FeelRange) return 'range';
  if (value instanceof FeelContext) return 'context';
  return 'function';
}

const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}"`;

export function formatNumber(value: Decimal): string {
  return value.isZero() ? '0' : value.toString();
}

/** FEEL source of a value (used in messages, analysis and inside `string([...])`). */
export function toFeel(value: FeelValue): string {
  switch (kindOf(value)) {
    case 'null': return 'null';
    case 'string': return quote(value as string);
    case 'boolean': return String(value);
    case 'number': return formatNumber(value as Decimal);
    case 'list': return `[${(value as FeelValue[]).map(toFeel).join(', ')}]`;
    case 'context': return `{${[...(value as FeelContext).entries].map(([k, v]) => `${/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(k) ? k : quote(k)}: ${toFeel(v)}`).join(', ')}}`;
    case 'range': { const r = value as FeelRange; return `${r.startIncluded ? '[' : '('}${toFeel(r.start)} .. ${toFeel(r.end)}${r.endIncluded ? ']' : ')'}`; }
    case 'function': return `function ${(value as FeelFunction).name}`;
    default: return `@"${String(value)}"`;
  }
}

/** `string(value)`. */
export function toText(value: FeelValue): string | null {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  switch (kindOf(value)) {
    case 'number': return formatNumber(value as Decimal);
    case 'list': case 'context': return toFeel(value);
    case 'range': { const r = value as FeelRange; return `${r.startIncluded ? '[' : '('}${toFeel(r.start)}..${toFeel(r.end)}${r.endIncluded ? ']' : ')'}`; }
    case 'function': return toFeel(value);
    default: return String(value);
  }
}

// --- comparison ---------------------------------------------------------------------------------------------------------

/** FEEL equality: `null` when the kinds differ (the comparison means nothing). */
export function equals(a: FeelValue, b: FeelValue): boolean | null {
  if (a === null || b === null) return a === null && b === null;
  const kind = kindOf(a);
  if (kind !== kindOf(b)) return null;
  switch (kind) {
    case 'boolean': case 'string': return a === b;
    case 'number': return (a as Decimal).eq(b as Decimal);
    case 'date': return (a as FeelDate).toString() === (b as FeelDate).toString();
    case 'time': {
      const [x, y] = [a as FeelTime, b as FeelTime];
      if ((x.zone === null) !== (y.zone === null)) return false;
      return x.offset !== null && y.offset !== null ? x.seconds.minus(x.offset).eq(y.seconds.minus(y.offset)) : x.toString() === y.toString();
    }
    case 'date and time': {
      const [x, y] = [a as FeelDateTime, b as FeelDateTime];
      if ((x.time.zone === null) !== (y.time.zone === null)) return false;
      return x.time.zone === null ? x.localSeconds.eq(y.localSeconds) : x.instant.eq(y.instant);
    }
    case 'days and time duration': return (a as DaysDuration).seconds.eq((b as DaysDuration).seconds);
    case 'years and months duration': return (a as MonthsDuration).months === (b as MonthsDuration).months;
    case 'range': {
      const [x, y] = [a as FeelRange, b as FeelRange];
      return x.startIncluded === y.startIncluded && x.endIncluded === y.endIncluded && equals(x.start, y.start) === true && equals(x.end, y.end) === true;
    }
    case 'list': {
      const [x, y] = [a as FeelValue[], b as FeelValue[]];
      if (x.length !== y.length) return false;
      for (let i = 0; i < x.length; i++) if (equals(x[i], y[i]) !== true) return false;
      return true;
    }
    case 'context': {
      const [x, y] = [a as FeelContext, b as FeelContext];
      if (x.entries.size !== y.entries.size) return false;
      for (const [k, v] of x.entries) if (!y.has(k) || equals(v, y.get(k)) !== true) return false;
      return true;
    }
    default: return a === b;
  }
}

/** -1 / 0 / 1 for ordered kinds (numbers, strings, temporals, durations); `null` otherwise. */
export function compare(a: FeelValue, b: FeelValue): number | null {
  if (a === null || b === null) return null;
  const kind = kindOf(a);
  if (kind !== kindOf(b)) return null;
  const sign = (d: Decimal) => (d.isZero() ? 0 : d.isNegative() ? -1 : 1);
  switch (kind) {
    case 'number': return (a as Decimal).cmp(b as Decimal);
    // By code point, never by locale: the same order on every machine.
    case 'string': {
      const [x, y] = [Array.from(a as string), Array.from(b as string)];
      for (let i = 0; i < Math.min(x.length, y.length); i++) {
        const d = x[i].codePointAt(0)! - y[i].codePointAt(0)!;
        if (d) return d < 0 ? -1 : 1;
      }
      return Math.sign(x.length - y.length);
    }
    case 'date': return Math.sign((a as FeelDate).epochDay - (b as FeelDate).epochDay);
    case 'time': {
      const [x, y] = [a as FeelTime, b as FeelTime];
      if ((x.zone === null) !== (y.zone === null)) return null;
      return sign(x.seconds.minus(x.offset ?? 0).minus(y.seconds.minus(y.offset ?? 0)));
    }
    case 'date and time': {
      const [x, y] = [a as FeelDateTime, b as FeelDateTime];
      if ((x.time.zone === null) !== (y.time.zone === null)) return null;
      return sign(x.instant.minus(y.instant));
    }
    case 'days and time duration': return (a as DaysDuration).seconds.cmp((b as DaysDuration).seconds);
    case 'years and months duration': return Math.sign((a as MonthsDuration).months - (b as MonthsDuration).months);
    default: return null;
  }
}

/** Is the value inside the range (`null` when it cannot be compared)? An absent end is unbounded. */
export function inRange(value: FeelValue, range: FeelRange): boolean | null {
  let low: boolean | null = true;
  if (range.start !== null) { const c = compare(value, range.start); low = c === null ? null : range.startIncluded ? c >= 0 : c > 0; }
  let high: boolean | null = true;
  if (range.end !== null) { const c = compare(value, range.end); high = c === null ? null : range.endIncluded ? c <= 0 : c < 0; }
  if (low === false || high === false) return false;
  return low === null || high === null ? null : true;
}

// --- JSON ----------------------------------------------------------------------------------------------------------------

/** A JSON value as a FEEL value, without a declared type (strings stay strings). */
export function fromJson(value: unknown): FeelValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? num(value) : null;
  if (typeof value === 'bigint') return num(value);
  if (Array.isArray(value)) return value.map(fromJson);
  if (typeof value === 'object') {
    if (kindOf(value as FeelValue) !== 'function') return value as FeelValue;
    return new FeelContext(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, fromJson(v)] as const));
  }
  return null;
}

/** A FEEL value as JSON: numbers as JSON numbers (nearest double), temporals as ISO text. */
export function toJson(value: FeelValue): unknown {
  switch (kindOf(value)) {
    case 'null': return null;
    case 'boolean': case 'string': return value;
    case 'number': { const n = (value as Decimal).toNumber(); return Object.is(n, -0) ? 0 : n; }
    case 'list': return (value as FeelValue[]).map(toJson);
    case 'context': {
      const out: Record<string, unknown> = {};
      for (const [k, v] of (value as FeelContext).entries) Object.defineProperty(out, k, { value: toJson(v), enumerable: true, configurable: true, writable: true });
      return out;
    }
    case 'function': return null;
    default: return toText(value);
  }
}

/** The exact value as canonical text (34 digits, sorted keys): what hashes are made of. */
export function canonical(value: FeelValue): string {
  switch (kindOf(value)) {
    case 'list': return `[${(value as FeelValue[]).map(canonical).join(',')}]`;
    case 'context': return `{${[...(value as FeelContext).entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${quote(k)}:${canonical(v)}`).join(',')}}`;
    default: return toFeel(value);
  }
}
