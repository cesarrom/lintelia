import { describe, expect, test } from 'bun:test';
import { checkModel, compileModel, decisionModelSchema, DecisionError, evaluateModel, exportDmn, graphOf, importDmn } from '../src';
import { run, tableModel } from './support';

const code = (fn: () => unknown) => { try { fn(); return 'no error'; } catch (e) { return e instanceof DecisionError ? e.code : `${e}`; } };

describe('hit policies', () => {
  test('unique: one rule, two are an error', () => {
    const m = tableModel('U', ['x:number'], ['r'], [['< 10', '"low"'], ['>= 5', '"high"']]);
    expect(run(m, { x: 3 })).toBe('low');
    expect(code(() => run(m, { x: 7 }))).toBe('unique_violation');
  });
  test('any: several may apply with the same result', () => {
    const m = tableModel('A', ['x:number'], ['r'], [['< 10', '"a"'], ['> 5', '"a"'], ['> 8', '"b"']]);
    expect(run(m, { x: 7 })).toBe('a');
    expect(code(() => run(m, { x: 9 }))).toBe('any_violation');
  });
  test('priority: the output values decide, then the order of the rules', () => {
    const m = tableModel('P', ['x:number'], [{ name: 'r', allowedValues: '"high", "medium", "low"' }], [['> 0', '"low"'], ['> 5', '"medium"'], ['> 9', '"high"']]);
    expect([run(m, { x: 1 }), run(m, { x: 6 }), run(m, { x: 10 })]).toEqual(['low', 'medium', 'high']);
  });
  test('first: top to bottom', () => { const m = tableModel('F', ['x:number'], ['r'], [['> 5', '"a"'], ['> 0', '"b"']]); expect([run(m, { x: 6 }), run(m, { x: 1 })]).toEqual(['a', 'b']); });
  test('rule order, output order, collect', () => {
    const rows = [['> 0', '"c"'], ['> 0', '"a"'], ['> 5', '"b"']];
    const out = [{ name: 'r', allowedValues: '"a", "b", "c"' }];
    expect(run(tableModel('R', ['x:number'], out, rows), { x: 6 })).toEqual(['c', 'a', 'b']);
    expect(run(tableModel('O', ['x:number'], out, rows), { x: 6 })).toEqual(['a', 'b', 'c']);
    expect(run(tableModel('C', ['x:number'], out, rows), { x: 6 })).toEqual(['c', 'a', 'b']);
    expect(run(tableModel('C', ['x:number'], out, rows), { x: -1 })).toEqual([]);
  });
  test('aggregations', () => {
    const rows = [['> 0', '0.1'], ['> 0', '0.2'], ['> 5', '7']];
    expect(run(tableModel('C+', ['x:number'], ['r'], rows), { x: 1 })).toBe(0.3);
    expect(run(tableModel('C<', ['x:number'], ['r'], rows), { x: 6 })).toBe(0.1);
    expect(run(tableModel('C>', ['x:number'], ['r'], rows), { x: 6 })).toBe(7);
    expect(run(tableModel('C#', ['x:number'], ['r'], rows), { x: 6 })).toBe(3);
    expect([run(tableModel('C+', ['x:number'], ['r'], rows), { x: -1 }), run(tableModel('C#', ['x:number'], ['r'], rows), { x: -1 }), run(tableModel('C<', ['x:number'], ['r'], rows), { x: -1 })]).toEqual([0, 0, null]);
    expect(code(() => run(tableModel('C+', ['x:number'], ['r'], [['-', '"a"']]), { x: 1 }))).toBe('aggregation');
  });
  test('several outputs, defaults, results computed from inputs', () => {
    const m = tableModel('U', ['x:number'], [{ name: 'rate', default: '9' }, { name: 'label', default: '"none"' }], [['> 10', 'x * 0.1', '"big"']]);
    expect(run(m, { x: 11 })).toEqual({ rate: 1.1, label: 'big' });
    expect(run(m, { x: 1 })).toEqual({ rate: 9, label: 'none' });
  });
});

describe('inputs', () => {
  const m = tableModel('U', ['x:integer:[0..10]'], ['r'], [['<= 5', '"a"'], ['> 5', '"b"']]);
  test('missing, of the wrong type, not allowed: an error, never a silent null', () => {
    expect(code(() => run(m, {}))).toBe('missing_input');
    for (const x of ['5', 5.5, true, [], 11, -1]) expect(code(() => run(m, { x }))).toBe('invalid_input');
    expect(run(m, { x: 5 })).toBe('a');
  });
  test('structures, lists, dates', () => {
    const s = decisionModelSchema.parse({
      name: 'S', types: [{ name: 'Person', components: [{ name: 'Full Name', type: 'string' }, { name: 'Birth', type: 'date' }, { name: 'Scores', type: 'number', collection: true }] }],
      inputs: [{ id: 'p', name: 'Person', type: 'Person' }], decisions: [{ id: 'd', name: 'Result', requires: { inputs: ['p'] }, logic: { kind: 'literal', text: '{n: Person.Full Name, y: Person.Birth.year, s: sum(Person.Scores)}' } }],
    });
    expect(run(s, { Person: { 'Full Name': 'Ada', Birth: '1990-05-06', Scores: [1, 2] } })).toEqual({ n: 'Ada', y: 1990, s: 3 });
    expect(code(() => run(s, { Person: { 'Full Name': 'Ada', Birth: '1990-13-06', Scores: [] } }))).toBe('invalid_input');
    expect(code(() => run(s, { Person: 'Ada' }))).toBe('invalid_input');
  });
});

describe('the graph', () => {
  const literal = (id: string, name: string, text: string, requires: Record<string, string[]> = {}) => ({ id, name, requires, logic: { kind: 'literal', text } });
  const problems = (raw: unknown) => compileModel(decisionModelSchema.parse(raw)).problems.map((p) => p.code);
  test('circles, unknown requirements, unknown names, clocks, duplicates are refused', () => {
    expect(problems({ name: 'M', decisions: [literal('a', 'A', 'B', { decisions: ['b'] }), literal('b', 'B', 'A', { decisions: ['a'] })] })).toContain('cycle');
    expect(problems({ name: 'M', decisions: [literal('a', 'A', '1', { decisions: ['zz'] })] })).toContain('requirement');
    expect(problems({ name: 'M', decisions: [literal('a', 'A', 'Income * 2')] })).toContain('unknown_name');
    expect(problems({ name: 'M', decisions: [literal('a', 'A', 'today()')] })).toContain('non_deterministic');
    expect(problems({ name: 'M', decisions: [literal('a', 'A', 'date and time(now())')] })).toContain('non_deterministic');
    expect(problems({ name: 'M', decisions: [literal('a', 'A', '1'), literal('b', 'A', '2')] })).toContain('duplicate_name');
    expect(problems({ name: 'M', decisions: [literal('a', 'A', '1 +')] })).toContain('syntax');
    expect(problems({ name: 'M', inputs: [{ id: 'x', name: 'X', type: 'nonsense' }], decisions: [literal('a', 'A', 'X', { inputs: ['x'] })] })).toContain('type');
  });
  test('a diamond: every decision once, requirements first; only what the target needs', () => {
    const m = decisionModelSchema.parse({ name: 'M', inputs: [{ id: 'x', name: 'X', type: 'number' }, { id: 'y', name: 'Y', type: 'number' }], decisions: [
      literal('top', 'Top', 'Left + Right', { decisions: ['l', 'r'] }), literal('l', 'Left', 'Base * 2', { decisions: ['b'] }), literal('r', 'Right', 'Base * 3', { decisions: ['b'] }), literal('b', 'Base', 'X + 1', { inputs: ['x'] }), literal('o', 'Other', 'Y', { inputs: ['y'] }),
    ] });
    const compiled = compileModel(m);
    const e = evaluateModel(compiled, { X: 1 }, { decisions: ['Top'] });
    expect(e.results).toEqual({ Top: 10 });
    expect(e.trace.map((t) => t.decision)).toEqual(['Base', 'Left', 'Right', 'Top']);
    expect(code(() => evaluateModel(compiled, { X: 1 }))).toBe('missing_input');
    expect(code(() => evaluateModel(compiled, { X: 1 }, { decisions: ['Nope'] }))).toBe('unknown_decision');
    const g = graphOf(m);
    expect(g.edges).toHaveLength(6);
    expect(g.nodes.find((n) => n.id === 'top')!.y).toBeLessThan(g.nodes.find((n) => n.id === 'x')!.y);
  });
  test('knowledge models, invocations, contexts, relations, lists', () => {
    const m = decisionModelSchema.parse({
      name: 'M', inputs: [{ id: 'x', name: 'X', type: 'number' }],
      knowledge: [
        { id: 'k1', name: 'Twice', parameters: [{ name: 'n', type: 'number' }], logic: { kind: 'literal', text: 'n * 2' } },
        { id: 'k2', name: 'Band', parameters: [{ name: 'n', type: 'number' }], requires: ['k1'], logic: { kind: 'table', hitPolicy: 'U', inputs: [{ id: 'i', expression: 'Twice(n)' }], outputs: [{ id: 'o' }], rules: [{ id: 'a', when: ['< 10'], then: ['"low"'] }, { id: 'b', when: ['>= 10'], then: ['"high"'] }] } },
      ],
      decisions: [{ id: 'd', name: 'Result', requires: { inputs: ['x'], knowledge: ['k2'] }, logic: { kind: 'context', entries: [
        { name: 'band', logic: { kind: 'invocation', function: 'Band', bindings: [{ name: 'n', logic: { kind: 'literal', text: 'X' } }] } },
        { name: 'rows', logic: { kind: 'relation', columns: [{ name: 'k' }, { name: 'v' }], rows: [['"a"', '1'], ['"b"', 'X']] } },
        { name: 'total', logic: { kind: 'literal', text: 'sum(rows.v)' } }, { name: 'list', logic: { kind: 'list', items: [{ kind: 'literal', text: 'band' }, { kind: 'literal', text: 'total' }] } },
      ] } }],
    });
    const compiled = compileModel(m);
    expect(compiled.problems.filter((p) => p.severity === 'error')).toEqual([]);
    const e = evaluateModel(compiled, { X: 5 });
    expect(e.results.Result).toEqual({ band: 'high', rows: [{ k: 'a', v: 1 }, { k: 'b', v: 5 }], total: 6, list: ['high', 6] });
    // The rules of a table inside a knowledge model are part of the trace.
    expect(e.trace[0].tables[0].matched.map((r) => r.rule)).toEqual([2]);
  });
  test('results have the declared type', () => {
    const typed = (type: string, text: string) => decisionModelSchema.parse({ name: 'M', decisions: [{ id: 'd', name: 'Result', type, logic: { kind: 'literal', text } }] });
    expect(code(() => run(typed('number', '"a"'), {}))).toBe('result_type');
    expect(code(() => run(typed('integer', '1.5'), {}))).toBe('result_type');
    expect(run(typed('list<number>', '1'), {})).toEqual([1]);
    expect(run(typed('number', '[1]'), {})).toBe(1);
  });
  test('a model with mistakes decides nothing', () => expect(code(() => run(tableModel('U', ['x:number'], ['r'], [['< ', '1']]), { x: 1 }))).toBe('invalid_model'));
  test('a cell of another kind than its column is a mistake', () => expect(compileModel(tableModel('U', ['x:number'], ['r'], [['"a"', '1']])).problems.map((p) => p.code)).toContain('cell_type'));
});

describe('examples', () => {
  test('run at every check; an expected error is an expectation too', () => {
    const m = { ...tableModel('U', ['x:number'], ['r'], [['< 10', '1'], ['>= 10', '2']]), tests: [
      { id: 'a', name: 'ok', inputs: { x: 5 }, expected: { Result: 1 } }, { id: 'b', name: 'wrong', inputs: { x: 50 }, expected: { Result: 1 } }, { id: 'c', name: 'error', inputs: {}, expected: { Result: { error: 'missing_input' } } },
    ] };
    const check = checkModel(m);
    expect(check.tests.map((t) => t.passed)).toEqual([true, false, true]);
    expect(check.publishable).toBe(false);
    expect(check.tests[1].differences).toEqual([{ decision: 'Result', expected: 1, actual: 2 }]);
  });
});

describe('DMN XML', () => {
  test('our files are valid DMN 1.3 for another tool (dmn-moddle)', async () => {
    // @ts-expect-error no declarations
    const { DmnModdle } = await import('dmn-moddle');
    const m = tableModel('C+', ['Credit Score:integer:[300..850]', 'Type:string'], ['Points'], [['< 500', '"a & <b>"', '1'], ['>= 500', '-', '2']]);
    const { rootElement, warnings } = await new DmnModdle().fromXML(exportDmn(m), 'dmn:Definitions');
    expect(warnings.filter((w: any) => !/unknown|lintelia/i.test(w.message))).toEqual([]);
    const table = rootElement.drgElement.find((e: any) => e.$type === 'dmn:Decision').decisionLogic;
    expect([table.hitPolicy, table.aggregation, table.rule.length, table.rule[0].inputEntry[1].text]).toEqual(['COLLECT', 'SUM', 2, '"a & <b>"']);
  });
  test('a file of another tool comes in (1.2 namespace, prefixes, typeRef variants)', () => {
    const { model, warnings } = importDmn(`<?xml version="1.0"?><!-- c --><dmn:definitions xmlns:dmn="http://www.omg.org/spec/DMN/20180521/MODEL/" name="Dish" namespace="x">
      <dmn:inputData id="Season-1" name="Season"><dmn:variable name="Season" typeRef="string"/></dmn:inputData>
      <dmn:inputData id="_g" name="Guest Count"><dmn:variable name="Guest Count" typeRef="feel:integer"/></dmn:inputData>
      <dmn:decision id="_dish" name="Dish"><dmn:variable name="Dish" typeRef="string"/>
        <dmn:informationRequirement><dmn:requiredInput href="#Season-1"/></dmn:informationRequirement><dmn:informationRequirement><dmn:requiredInput href="#_g"/></dmn:informationRequirement>
        <dmn:decisionTable id="t" hitPolicy="FIRST"><dmn:input id="i1"><dmn:inputExpression typeRef="string"><dmn:text>Season</dmn:text></dmn:inputExpression></dmn:input><dmn:input id="i2"><dmn:inputExpression><dmn:text>Guest Count</dmn:text></dmn:inputExpression></dmn:input><dmn:output id="o"/>
          <dmn:rule id="r1"><dmn:description>cold</dmn:description><dmn:inputEntry><dmn:text><![CDATA["Winter"]]></dmn:text></dmn:inputEntry><dmn:inputEntry><dmn:text>&lt;= 8</dmn:text></dmn:inputEntry><dmn:outputEntry><dmn:text>"Stew"</dmn:text></dmn:outputEntry></dmn:rule>
          <dmn:rule id="r2"><dmn:inputEntry><dmn:text></dmn:text></dmn:inputEntry><dmn:inputEntry><dmn:text>-</dmn:text></dmn:inputEntry><dmn:outputEntry><dmn:text>"Salad"</dmn:text></dmn:outputEntry></dmn:rule>
        </dmn:decisionTable></dmn:decision></dmn:definitions>`);
    expect(warnings).toEqual([]);
    expect(evaluateModel(compileModel(model), { Season: 'Winter', 'Guest Count': 8 }).results).toEqual({ Dish: 'Stew' });
    expect(evaluateModel(compileModel(model), { Season: 'Summer', 'Guest Count': 8 }).results).toEqual({ Dish: 'Salad' });
  });
  test('hostile files are refused', () => {
    for (const xml of ['<!DOCTYPE a [<!ENTITY x "y">]><definitions name="&x;"/>', '<a/>', '<definitions>', 'nope', '<definitions name="&nope;"/>', '<definitions><decision></definitions>']) expect(() => importDmn(xml), xml).toThrow();
  });
});
