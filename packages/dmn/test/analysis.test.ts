import { describe, expect, test } from 'bun:test';
import { analyzeModel, analyzeTable, checkModel, compileModel, evaluateModel, evaluateTests, fromJson, parseUnaryTests, Runtime, Scope, type CompiledTable, type DecisionModel, type HitPolicy } from '../src';
import { tableModel } from './support';

const analyse = (m: DecisionModel) => analyzeTable(compileModel(m).decisions.get('d')!.logic as CompiledTable, new Set(m.inputs.filter((i) => i.optional).map((i) => i.name)));
const codes = (m: DecisionModel, severity = 'error') => checkModel(m).problems.filter((p) => p.severity === severity).map((p) => p.code);

describe('gaps', () => {
  test('between numbers, at the edges, for whole numbers', () => {
    const gap = (type: string, cells: string[]) => analyse(tableModel('U', [`x:${type}`], ['r'], cells.map((c) => [c, '1']))).gaps.map((g) => g.when[0]);
    expect(gap('number', ['< 10', '> 10'])).toEqual(['10']);
    expect(gap('number', ['<= 10', '>= 11'])).toEqual(['(10..11)']);
    expect(gap('integer', ['<= 10', '>= 11'])).toEqual([]);
    expect(gap('number:[0..100]', ['[0..50)', '[50..100]'])).toEqual([]);
    expect(gap('number', ['[0..50)', '[50..100]'])).toEqual(['< 0, > 100']);
    expect(gap('integer', ['not([1..5])', '2, 3'])).toEqual(['1, [4..5]']);
    expect(gap('date', ['<= @"2024-12-31"', '>= @"2025-01-01"'])).toEqual([]);
    expect(gap('date', ['< @"2024-12-31"', '>= @"2025-01-01"'])).toEqual(['@"2024-12-31"']);
    expect(gap('days and time duration', ['< @"P1D"', '> @"P1D"'])).toEqual(['@"P1D"']);
    expect(gap('years and months duration', ['<= @"P1Y"', '>= @"P13M"'])).toEqual([]);
  });
  test('of texts, booleans, several columns', () => {
    expect(analyse(tableModel('U', ['x:string'], ['r'], [['"a"', '1'], ['"b", "c"', '2']])).gaps[0].when).toEqual(['not("a", "b", "c")']);
    expect(analyse(tableModel('U', ['x:string:"a", "b", "c"'], ['r'], [['"a"', '1'], ['"b"', '2']])).gaps[0].when).toEqual(['"c"']);
    expect(analyse(tableModel('U', ['x:string:"a", "b"'], ['r'], [['"a"', '1'], ['not("a")', '2']])).gaps).toEqual([]);
    expect(analyse(tableModel('U', ['x:boolean', 'y:boolean'], ['r'], [['true', '-', '1'], ['false', 'true', '2']])).gaps[0].when).toEqual(['false', 'false']);
    const g = analyse(tableModel('U', ['a:number:[0..100]', 'b:string:"x", "y"'], ['r'], [['< 50', '"x"', '1'], ['>= 50', '"y"', '2']])).gaps.map((x) => x.when);
    expect(g).toEqual([['[0..50)', '"y"'], ['[50..100]', '"x"']]);
  });
  test('an optional input may be absent', () => {
    const m = tableModel('U', ['x:number'], ['r'], [['< 5', '1'], ['>= 5', '2']]);
    m.inputs[0].optional = true;
    expect(analyse(m).gaps[0].when).toEqual(['null']);
  });
  test('a default or an accepted reason lets a table with gaps through; otherwise it does not', () => {
    const rows = [['< 10', '1']];
    expect(codes(tableModel('U', ['x:number'], ['r'], rows))).toContain('gap');
    expect(codes(tableModel('U', ['x:number'], [{ name: 'r', default: '0' }], rows))).toEqual([]);
    expect(codes(tableModel('U', ['x:number'], ['r'], rows, { acceptGaps: { reason: 'Only small amounts reach this table' } }))).toEqual([]);
    expect(codes(tableModel('C', ['x:number'], ['r'], rows))).toEqual([]);
  });
  test('upstream output values are the domain of the columns that read them', () => {
    const m = tableModel('U', ['x:number'], [{ name: 'r', type: 'string', allowedValues: '"low", "high"' }], [['< 10', '"low"'], ['>= 10', '"high"']]);
    m.decisions.push({ id: 'e', name: 'Next', requires: { inputs: [], decisions: ['d'], knowledge: [], sources: [] }, logic: { kind: 'table', hitPolicy: 'U', inputs: [{ id: 'i', expression: 'Result' }], outputs: [{ id: 'o' }], rules: [{ id: 'a', when: ['"low"'], then: ['1'] }, { id: 'b', when: ['"high"'], then: ['2'] }] } } as never);
    expect(checkModel(m).problems).toEqual([]);
  });
  test('the same expression in two columns is one value', () => {
    const m = tableModel('U', ['x:number'], ['r'], [['< 5', '1'], ['>= 5', '2']]);
    const t = m.decisions[0].logic as any;
    t.inputs.push({ id: 'again', expression: 'x' });
    t.rules[0].when.push('< 10'); t.rules[1].when.push('-');
    expect(analyse(m).gaps).toEqual([]);
  });
});

describe('overlaps', () => {
  test('unique refuses them, any refuses different results, the others live with them', () => {
    const rows = [['< 10', '1'], ['> 5', '2']];
    expect(codes(tableModel('U', ['x:number'], ['r'], rows))).toContain('overlap');
    expect(codes(tableModel('A', ['x:number'], ['r'], rows))).toContain('overlap');
    expect(codes(tableModel('A', ['x:number'], ['r'], [['< 10', '1'], ['> 5', '1']]))).toEqual([]);
    expect(codes(tableModel('F', ['x:number'], ['r'], rows))).toEqual([]);
    expect(analyse(tableModel('U', ['x:number'], ['r'], rows)).overlaps[0]).toMatchObject({ rules: [1, 2], when: ['(5..10)'], possible: false });
  });
  test('what depends on other values is possible, not certain', () => {
    const a = analyse(tableModel('U', ['x:number', 'limit:number'], ['r'], [['> limit', '-', '1'], ['< 5', '-', '2']]));
    expect([a.exact, a.overlaps[0].possible, a.gaps.every((g) => g.possible)]).toEqual([false, true, true]);
    expect(codes(tableModel('U', ['x:number', 'limit:number'], ['r'], [['> limit', '-', '1'], ['<= limit', '-', '2']]))).not.toContain('overlap');
  });
  test('rules that never decide', () => {
    expect(analyse(tableModel('F', ['x:number'], ['r'], [['-', '1'], ['> 5', '2']])).unreachable.map((u) => u.rule)).toEqual([2]);
    expect(analyse(tableModel('F', ['x:number'], ['r'], [['<= 5', '1'], ['> 3', '2'], ['[4..6]', '3']])).unreachable.map((u) => u.rule)).toEqual([3]);
    expect(analyse(tableModel('P', ['x:number'], [{ name: 'r', allowedValues: '"a", "b"' }], [['> 5', '"b"'], ['-', '"a"']])).unreachable.map((u) => u.rule)).toEqual([1]);
    expect(analyse(tableModel('U', ['x:number:[0..10]'], ['r'], [['-', '1'], ['> 20', '2']])).unreachable.map((u) => u.rule)).toEqual([2]);
  });
});

/** Random tables, checked point by point with the evaluator: the analysis neither misses nor invents anything. */
describe('the analysis against the evaluator', () => {
  function random(seed: number) { let s = seed; return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; }; }
  test('400 random tables', () => {
    let gapsSeen = 0; let overlapsSeen = 0; let complete = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const rnd = random(seed * 7919);
      const pick = <T>(l: T[]): T => l[Math.floor(rnd() * l.length)];
      const n = () => Math.floor(rnd() * 6);
      const kinds = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => pick(['integer:[0..6]', 'number', 'string:"a", "b", "c"', 'string', 'boolean']));
      const cell = (kind: string): string => {
        if (rnd() < 0.25) return '-';
        if (kind.startsWith('string')) return pick(['"a"', '"b"', '"a", "c"', 'not("a")', 'not("b", "c")', '"z"'].slice(0, kind === 'string' ? 6 : 5));
        if (kind === 'boolean') return pick(['true', 'false']);
        const [a, b] = [n(), n()].sort((x, y) => x - y);
        return pick([`< ${a}`, `<= ${a}`, `> ${a}`, `>= ${a}`, `[${a}..${b}]`, `(${a}..${b + 1})`, `${a}`, `${a}, ${b}`, `not(${a})`, `< ${a}, > ${b}`, `? > ${a} and ? <= ${b + 1}`]);
      };
      const policy: HitPolicy = pick(['U', 'F', 'C']);
      const rows = Array.from({ length: 1 + Math.floor(rnd() * 6) }, (_, r) => [...kinds.map(cell), String(r)]);
      const m = tableModel(policy, kinds.map((k, i) => `v${i}:${k}`), ['r'], rows);
      const a = analyse(m);
      expect(a.incomplete).toBe(false);
      const scope = Scope.of({});
      const cells = rows.map((r) => r.slice(0, kinds.length).map((c) => parseUnaryTests(c).ast));
      const hits = (values: unknown[]) => cells.flatMap((row, r) => (row.every((t, i) => evaluateTests(t, fromJson(values[i]), scope, new Runtime())) ? [r + 1] : []));
      const inside = (when: string[], values: unknown[]) => when.every((w, i) => evaluateTests(parseUnaryTests(w).ast, fromJson(values[i]), scope, new Runtime()));
      const order = a.gaps[0]?.witness.map((w) => Number(w.label.slice(1))) ?? [];
      // Every gap reported is real: its witness satisfies no rule. Every overlap too: both rules apply.
      for (const g of a.gaps) { const values = kinds.map((_, i) => g.witness.find((w) => w.label === `v${i}`)!.value); expect(hits(values)).toEqual([]); expect(inside(g.when, values)).toBe(true); gapsSeen += 1; }
      for (const o of a.overlaps) { const values = kinds.map((_, i) => o.witness.find((w) => w.label === `v${i}`)!.value); expect(hits(values)).toEqual(expect.arrayContaining(o.rules)); overlapsSeen += 1; }
      void order;
      // None is missed: 60 random points agree with the report.
      const domain = (k: string) => (k.startsWith('integer') ? n() + pick([0, 1]) : k === 'number' ? pick([n(), n() + 0.5, -1.25, 9]) : k === 'string' ? pick(['a', 'b', 'c', 'z', 'other']) : k === 'boolean' ? rnd() < 0.5 : pick(['a', 'b', 'c']));
      if (!a.moreGaps && !a.moreOverlaps) {
        for (let p = 0; p < 60; p++) {
          const values = kinds.map(domain);
          const h = hits(values);
          expect({ seed, values, uncovered: h.length === 0 }).toEqual({ seed, values, uncovered: a.gaps.some((g) => inside(g.when, values)) });
          for (let i = 0; i < h.length; i++) for (let j = i + 1; j < h.length; j++) expect(a.overlaps.some((o) => o.rules[0] === h[i] && o.rules[1] === h[j])).toBe(true);
        }
        if (!a.gaps.length) complete += 1;
      }
      // A rule said never to decide with First never does.
      if (policy === 'F') for (const u of a.unreachable) for (let p = 0; p < 40; p++) expect(hits(kinds.map(domain))[0]).not.toBe(u.rule);
      if (policy === 'U' && !a.overlaps.length) for (let p = 0; p < 10; p++) evaluateModel(compileModel(m), Object.fromEntries(kinds.map((k, i) => [`v${i}`, domain(k)])));
    }
    expect([gapsSeen > 300, overlapsSeen > 300, complete > 20]).toEqual([true, true, true]);
  });
  test('a large table (300 rules, 8 columns) is analysed in seconds', () => {
    const rnd = random(42);
    const rows = Array.from({ length: 300 }, (_, i) => [`[${i}..${i + 1})`, ...Array.from({ length: 7 }, (_, c) => (rnd() < 0.5 ? '-' : c % 2 ? '"a", "b"' : `>= ${Math.floor(rnd() * 50)}`)), String(i)]);
    const m = tableModel('U', ['k:number', ...Array.from({ length: 7 }, (_, c) => `c${c}:${c % 2 ? 'string' : 'number'}`)], ['r'], rows);
    const started = performance.now();
    const a = analyzeModel(compileModel(m)).tables[0];
    expect(performance.now() - started).toBeLessThan(8000);
    expect(a.overlaps).toEqual([]);
    expect(a.gaps.length).toBeGreaterThan(0);
  });
});
