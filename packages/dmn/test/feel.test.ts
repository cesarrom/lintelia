import { describe, expect, test } from 'bun:test';
import { evaluate, evaluateTests, parseExpression, parseUnaryTests, Runtime, Scope, fromJson, toFeel, FeelSyntaxError } from '../src';
import { feel } from './support';

const is = (source: string, expected: string, vars: Record<string, unknown> = {}) => expect(`${source} → ${toFeel(feel(source, vars))}`).toBe(`${source} → ${expected}`);

/** Expected values come from the DMN 1.5 specification (chapter 10) and its examples, written down by hand. */
describe('FEEL: the specification', () => {
  test('numbers are decimals with 34 digits, half-even', () => {
    is('0.1 + 0.2', '0.3');
    is('0.1 + 0.2 = 0.3', 'true');
    is('1/3', '0.3333333333333333333333333333333333');
    is('10/3*3', '9.999999999999999999999999999999999');
    is('1000000000000000000000000000000000 + 1', '1000000000000000000000000000000001');
    is('decimal(2.5, 0)', '2'); is('decimal(1.5, 0)', '2'); is('decimal(1/3, 2)', '0.33'); is('decimal(0.125, 2)', '0.12'); is('decimal(1234.5678, -2)', '1200');
    is('round half up(2.5, 0)', '3'); is('round half up(-2.5, 0)', '-3'); is('round half down(2.5, 0)', '2'); is('round up(1.121, 2)', '1.13'); is('round down(-1.126, 2)', '-1.12');
    is('floor(-1.5)', '-2'); is('ceiling(-1.5)', '-1'); is('floor(1.56, 1)', '1.5'); is('floor(1234, -2)', '1200');
    is('modulo(12, 5)', '2'); is('modulo(-12, 5)', '3'); is('modulo(12, -5)', '-3'); is('modulo(-12, -5)', '-2'); is('modulo(10.1, 4.5)', '1.1');
    is('sqrt(16)', '4'); is('2 ** 10', '1024'); is('4 ** 0.5', '2'); is('2 ** -1', '0.5');
    is('odd(5)', 'true'); is('even(-2)', 'true'); is('abs(-10)', '10'); is('1 / 0', 'null'); is('exp(0)', '1');
    is('-2 ** 2', '4'); is('2 ** 3 ** 2', '64'); is('.5 + 1e2', '100.5');
  });
  test('precedence', () => {
    is('1 + 2 * 3', '7'); is('(1 + 2) * 3', '9'); is('10 - 4 - 3', '3'); is('2 * -3', '-6'); is('not(true) or true', 'true'); is('true or false and false', 'true'); is('1 + 1 = 2 and 3 > 2', 'true');
  });
  test('three-valued logic', () => {
    is('true and null', 'null'); is('false and null', 'false'); is('true or null', 'true'); is('false or null', 'null'); is('null and false', 'false'); is('null or true', 'true');
    is('"x" and true', 'null'); is('not(null)', 'null'); is('not("x")', 'null');
    is('1 = "1"', 'null'); is('null = null', 'true'); is('1 = null', 'false'); is('1 != null', 'true'); is('null < 1', 'null'); is('"a" < 1', 'null');
    is('if null then 1 else 2', '2'); is('if "x" then 1 else 2', '2');
    is('all([true, null])', 'null'); is('all([false, null])', 'false'); is('any([true, null])', 'true'); is('any([])', 'false'); is('all([])', 'true');
  });
  test('between, in, ranges', () => {
    is('5 between 1 and 10', 'true'); is('5 in [1..5]', 'true'); is('5 in [1..5)', 'false'); is('5 in ]5..9]', 'false'); is('5 in (1, 3, 5)', 'true'); is('5 in (< 3, > 4)', 'true'); is('5 in < 3', 'false');
    is('5 in ([1..3], [4..6])', 'true'); is('5 in (1..9)', 'true'); is('"b" in ["a".."c"]', 'true'); is('x in ]1..5[ and true', 'true', { x: 3 }); is('5 in [1, 5]', 'true'); is('(< 5).end', '5'); is('(>= 5).start included', 'true');
    is('[1..5].start', '1'); is('(1..5].start included', 'false');
    is('@"2024-02-29" in [@"2024-01-01"..@"2024-12-31"]', 'true');
  });
  test('text', () => {
    is('substring("foobar", 3)', '"obar"'); is('substring("foobar", 3, 3)', '"oba"'); is('substring("foobar", -2, 1)', '"a"'); is('substring("\u{1F40E}ab", 2)', '"ab"'); is('string length("\u{1F40E}ab")', '3');
    is('upper case("aBc4")', '"ABC4"'); is('substring before("foobar", "bar")', '"foo"'); is('substring after("foobar", "ob")', '"ar"'); is('substring after("", "a")', '""'); is('substring before("foobar", "xyz")', '""');
    is('replace("abcd", "(ab)|(a)", "[1=$1][2=$2]")', '"[1=ab][2=]cd"'); is('contains("foobar", "of")', 'false'); is('starts with("foobar", "fo")', 'true'); is('matches("foobar", "^fo*b")', 'true'); is('matches("FOO", "foo", "i")', 'true');
    is('split("John Doe", "\\s")', '["John", "Doe"]'); is('split("a;b;c;;", ";")', '["a", "b", "c", "", ""]'); is('string join(["a","b","c"], "_and_")', '"a_and_b_and_c"'); is('string join(["a",null,"c"], "X")', '"aXc"'); is('string join(["a","b"], ",", "[", "]")', '"[a,b]"');
    is('"foo" + "bar"', '"foobar"'); is('"a" + 1', 'null'); is('string(1.10)', '"1.1"'); is('string(null)', 'null'); is('string([1,"b"])', '"[1, \\"b\\"]"'); is('string(@"2024-01-02")', '"2024-01-02"'); is('"\\u0041"', '"A"');
  });
  test('lists', () => {
    is('[1,2,3][1]', '1'); is('[1,2,3][-1]', '3'); is('[1,2,3][4]', 'null'); is('[1,2,3][item >= 2]', '[2, 3]'); is('100[1]', '100'); is('100[item > 200]', '[]'); is('null[1]', 'null'); is('[1,2,3][true]', '[1, 2, 3]');
    is('list contains([1,2,null], null)', 'true'); is('count([1,2,null])', '3'); is('min(1,2,3)', '1'); is('max([1,5,3])', '5'); is('min([])', 'null'); is('sum([1,2,3])', '6'); is('sum(1,2)', '3'); is('sum([])', 'null'); is('mean([1,2,3])', '2'); is('median([8,2,5,3,4])', '4'); is('median([6,1,2,3])', '2.5'); is('mode([6,3,9,6,6])', '[6]'); is('mode([6,1,9,6,1])', '[1, 6]'); is('mode([])', '[]'); is('stddev([2,4,7,5])', '2.081665999466132735282297706979931'); is('product([2,3,4])', '24');
    is('sublist([4,5,6], 1, 2)', '[4, 5]'); is('append([1], 2, 3)', '[1, 2, 3]'); is('concatenate([1,2],[3])', '[1, 2, 3]'); is('insert before([1,3],1,2)', '[2, 1, 3]'); is('remove([1,2,3], 2)', '[1, 3]'); is('reverse([1,2,3])', '[3, 2, 1]'); is('index of([1,2,3,2],2)', '[2, 4]'); is('union([1,2],[2,3])', '[1, 2, 3]'); is('distinct values([1,2,3,2,1])', '[1, 2, 3]'); is('flatten([[1,2],[[3]], 4])', '[1, 2, 3, 4]'); is('sort([3,1,4], function(x,y) x < y)', '[1, 3, 4]'); is('sort([3,1,4])', '[1, 3, 4]'); is('list replace([2,4,7,8], 3, 6)', '[2, 4, 6, 8]'); is('list replace([2,4,7,8], function(item, newItem) item < newItem, 5)', '[5, 5, 7, 8]'); is('duplicate values([1,2,1])', '[1]');
    is('[{a: 1}, {a: 2}].a', '[1, 2]'); is('[{a: 1}, {a: 2}][a > 1].a', '[2]'); is('[{item: 5}, {item: 9}][item > 6]', '[{item: 9}]');
  });
  test('loops, quantifiers', () => {
    is('for i in [1,2] return i * 2', '[2, 4]'); is('for i in 1..3 return i', '[1, 2, 3]'); is('for i in 3..1 return i', '[3, 2, 1]'); is('for i in 1..2, j in [10,20] return i + j', '[11, 21, 12, 22]'); is('for i in 0..4 return if i = 0 then 1 else i * partial[-1]', '[1, 1, 2, 6, 24]'); is('for d in @"2024-02-28"..@"2024-03-01" return string(d)', '["2024-02-28", "2024-02-29", "2024-03-01"]'); is('for i in [1..3] return i', '[1, 2, 3]'); is('for i in (1..4) return i', '[2, 3]');
    is('some x in [1,2,3] satisfies x > 2', 'true'); is('every x in [1,2,3] satisfies x > 2', 'false'); is('every x in [] satisfies false', 'true'); is('some x in [1,2], y in [2,3] satisfies x = y', 'true');
  });
  test('contexts and functions', () => {
    is('{a: 1, b: a + 1}.b', '2'); is('{"x y": 1}.x y', '1'); is('{f: function(n) if n <= 1 then 1 else n * f(n - 1), r: f(5)}.r', '120'); is('get value({a: 1}, "a")', '1'); is('get entries({a: 1})', '[{key: "a", value: 1}]'); is('context put({a: 1}, "b", 2)', '{a: 1, b: 2}'); is('context put({x: {y: 0}}, ["x", "y"], 2)', '{x: {y: 2}}'); is('context merge([{a: 1}, {a: 2, b: 3}])', '{a: 2, b: 3}'); is('context([{key: "a", value: 1}])', '{a: 1}');
    is('substring(string: "foobar", start position: 3)', '"obar"'); is('(function(a, b) a - b)(b: 1, a: 3)', '2'); is('number("1,000.5", ",", ".")', '1000.5'); is('number("1.000,5", ".", ",")', '1000.5'); is('number("x")', 'null');
  });
  test('dates, times, durations', () => {
    is('date("2024-02-30")', 'null'); is('date(2024, 2, 29)', '@"2024-02-29"'); is('date("2024-01-31") + duration("P1M")', '@"2024-02-29"'); is('date("2024-03-31") - duration("P1M")', '@"2024-02-29"'); is('date("2024-01-01") - date("2023-01-01")', '@"P365D"'); is('@"2024-03-01" - @"P1D"', '@"2024-02-29"'); is('years and months duration(date("2011-12-22"), date("2013-08-24"))', '@"P1Y8M"'); is('years and months duration(@"2024-03-31", @"2024-02-29")', '@"-P1M"');
    is('date and time("2016-12-09T15:37:00") + duration("P1DT2H")', '@"2016-12-10T17:37:00"'); is('time("23:59:00") + duration("PT2M")', '@"00:01:00"'); is('date and time("2024-01-01T10:00:00Z") - date and time("2024-01-01T10:00:00+01:00")', '@"PT1H"'); is('date and time("2024-07-01T10:00:00@Europe/Madrid") = date and time("2024-07-01T08:00:00Z")', 'true'); is('time("10:00:00Z") = time("11:00:00+01:00")', 'true');
    is('duration("P1D") * 2', '@"P2D"'); is('duration("PT36H")', '@"P1DT12H"'); is('duration("P14M")', '@"P1Y2M"'); is('duration("P2Y2M").months', '2'); is('duration("P2DT20H14M").hours', '20'); is('duration("P1D") / duration("PT12H")', '2'); is('-duration("P1D")', '@"-P1D"'); is('duration("P1D") < duration("PT25H")', 'true'); is('duration("P1Y") = duration("P12M")', 'true');
    is('@"2024-02-29".weekday', '4'); is('day of week(@"2024-02-29")', '"Thursday"'); is('day of year(@"2024-12-31")', '366'); is('week of year(@"2005-01-01")', '53'); is('week of year(@"2024-12-30")', '1'); is('month of year(@"2024-02-29")', '"February"'); is('@"2024-02-29T10:11:12".minute', '11'); is('time("10:00:00+02:00").time offset', '@"PT2H"'); is('date and time(@"2024-01-01", @"10:00:00")', '@"2024-01-01T10:00:00"'); is('last day of month(@"2023-02-10")', '28');
  });
  test('range functions', () => {
    is('before(1, 10)', 'true'); is('before([1..10], [10..20])', 'false'); is('before([1..10), [10..20])', 'true'); is('after([11..20], [1..10])', 'true'); is('meets([1..5], [5..10])', 'true'); is('meets([1..5), [5..10])', 'false'); is('met by([5..10], [1..5])', 'true'); is('overlaps([1..5], [3..8])', 'true'); is('overlaps([1..5), [5..8])', 'false'); is('overlaps before([1..5], [3..8])', 'true'); is('overlaps after([3..8], [1..5])', 'true'); is('finishes(10, [1..10])', 'true'); is('finished by([1..10], [5..10])', 'true'); is('includes([1..10], 5)', 'true'); is('during([4..6], [1..10])', 'true'); is('starts(1, [1..10])', 'true'); is('started by([1..10], [1..5])', 'true'); is('coincides([1..5], [1..5])', 'true'); is('coincides(1, 1)', 'true');
  });
  test('types', () => {
    is('1 instance of number', 'true'); is('1 instance of integer', 'true'); is('[1,2] instance of list<number>', 'true'); is('{a: 1} instance of context<a: number>', 'true'); is('null instance of number', 'false'); is('@"P1D" instance of days and time duration', 'true'); is('@"2024-01-01" instance of date', 'true'); is('is(@"23:00:50z", @"23:00:50")', 'false'); is('[1..2] instance of range<number>', 'true');
  });
  test('names may hold spaces and operators', () => {
    is('Monthly Income - Existing Debt', '3000', { 'Monthly Income': 5000, 'Existing Debt': 2000 });
    is('Pre-bureau risk category = "LOW"', 'true', { 'Pre-bureau risk category': 'LOW' });
    is('applicant.Monthly Income * 12', '12000', { applicant: { 'Monthly Income': 1000 } });
    is('Applicants[Age > 30].Full Name', '["Bo"]', { Applicants: [{ Age: 20, 'Full Name': 'Al' }, { Age: 40, 'Full Name': 'Bo' }] });
    is('Tier 1 Amount + 1', '6', { 'Tier 1 Amount': 5 });
    is('a-b', '7', { a: 1, b: 2, 'a-b': 7 });
    is('for Line Item in Items return Line Item * 2', '[2, 4]', { Items: [1, 2] });
  });
  test('unary tests', () => {
    const cell = (source: string, value: unknown, vars: Record<string, unknown> = {}) => evaluateTests(parseUnaryTests(source, { names: Object.keys(vars) }).ast, fromJson(value), Scope.of(Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, fromJson(v)]))), new Runtime());
    expect(cell('-', null)).toBe(true); expect(cell('', 5)).toBe(true);
    expect(cell('< 10', 9)).toBe(true); expect(cell('[10..20), > 50', 20)).toBe(false); expect(cell('[10..20), > 50', 51)).toBe(true);
    expect(cell('"a", "b"', 'b')).toBe(true); expect(cell('not("a", "b")', 'c')).toBe(true); expect(cell('not("a", "b")', 'a')).toBe(false);
    expect(cell('true', false)).toBe(false); expect(cell('false', false)).toBe(true);
    expect(cell('null', null)).toBe(true); expect(cell('null', 1)).toBe(false); expect(cell('not(null)', 1)).toBe(true); expect(cell('< 10', null)).toBe(false); expect(cell('not(< 10)', null)).toBe(false);
    expect(cell('? > 5 and ? < 8', 6)).toBe(true); expect(cell('contains(?, "x")', 'axb')).toBe(true); expect(cell('> Limit', 6, { Limit: 5 })).toBe(true); expect(cell('Allowed', 'x', { Allowed: ['x', 'y'] })).toBe(true);
    expect(cell('[1,2,3]', 2)).toBe(true); expect(cell('@"2024-01-01"', 'x')).toBe(false); expect(cell('-5', -5)).toBe(true); expect(cell('= 5', 5)).toBe(true); expect(cell('!= 5', 5)).toBe(false);
  });
  test('mistakes are explained where they are', () => {
    for (const [source, message] of [['1 +', 'missing'], ['if true then 1', 'else'], ['(1', 'parenthesis'], ['"abc', 'Unfinished text'], ['{a: 1, a: 2}', 'twice'], ['1 2', 'Unexpected'], ['[1..', 'missing'], ['some x in [1] return x', 'satisfies'], ['f(a: 1, 2)', 'mixed'], ['#', 'Unexpected']] as const) {
      expect(() => parseExpression(source), source).toThrow(message);
    }
    expect(() => parseUnaryTests('>= 10 and < 20')).toThrow('one comparison');
    expect(() => parseExpression('('.repeat(500) + '1' + ')'.repeat(500))).toThrow(FeelSyntaxError);
    expect(parseExpression('Amount * rate', { names: ['Amount'] }).unknown.map((u) => u.name)).toEqual(['rate']);
    expect(parseExpression('today()').functions).toEqual(['today']);
  });
});

describe('FEEL: safety', () => {
  test('endless work stops at the same step everywhere, never by time', () => {
    const run = (source: string) => { try { evaluate(parseExpression(source).ast, Scope.of({}), new Runtime(50_000)); return 'ended'; } catch (e) { return (e as Error).message; } };
    for (const source of ['for i in 1..100000000 return i', '{f: function(n) f(n + 1), r: f(1)}.r', 'for a in 1..1000, b in 1..1000 return a * b']) {
      expect(run(source)).toContain('50000 steps');
      expect(run(source)).toBe(run(source));
    }
  });
  test('patterns that could stall the engine are refused', () => {
    for (const pattern of ['(a+)+$', '(a|aa)+$', '(.*)*x', '.*.*.*.*.*=', '(a?)(a?)\\\\1', `${'a?'.repeat(20)}${'a'.repeat(20)}`, '(?=a)b']) {
      const started = performance.now();
      expect(toFeel(feel(`matches(x, "${pattern}")`, { x: 'a'.repeat(90) + '!' })), pattern).toBe('null');
      expect(performance.now() - started).toBeLessThan(200);
    }
    expect(feel('matches(x, "^[A-Z]{1,2}[0-9][A-Z0-9]? ?[0-9][A-Z]{2}$")', { x: 'SW1A 1AA' })).toBe(true);
    expect(feel('matches(x, "^[^@\\s]+@[^@\\s]+\\.[a-z]+$")', { x: 'ada@bank.example' })).toBe(true);
  });
  test('keys of payloads cannot reach the prototype', () => {
    expect(toFeel(feel('x.constructor', { x: { a: 1 } }))).toBe('null');
    expect(toFeel(feel('get value(x, "__proto__")', { x: JSON.parse('{"__proto__": 5}') }))).toBe('5');
  });
});
