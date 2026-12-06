import type { Expr, UnaryTests } from '../feel/ast';
import { normalizeName } from '../feel/lexer';
import { parseExpression, parseUnaryTests, type ParseScope } from '../feel/parser';
import { NON_DETERMINISTIC } from '../feel/builtins';
import { walk, walkTest } from '../feel/ast';
import { evaluate, Runtime, Scope } from '../feel/evaluator';
import type { FeelValue } from '../feel/values';
import type { Decision, DecisionModel, DecisionTable, InputData, KnowledgeModel, Logic, Problem } from './schema';
import { ANY, parseAllowed, TypeRegistry, type ResolvedType } from './types';

/** A model ready to run: every expression parsed once, the graph checked and ordered. */
export interface CompiledModel {
  model: DecisionModel;
  types: TypeRegistry;
  inputs: Map<string, CompiledInput>;
  decisions: Map<string, CompiledDecision>;
  knowledge: Map<string, CompiledKnowledge>;
  /** Decisions in evaluation order (requirements first). */
  order: string[];
  problems: Problem[];
  /** Which results are adverse action (ids), when the model says so. */
  adverse: { decision: string; member: string | null; values: string[]; reasons: string } | null;
}
export interface CompiledInput { data: InputData; name: string; type: ResolvedType; allowed: UnaryTests | null }
export interface CompiledDecision { decision: Decision; name: string; type: ResolvedType; logic: CompiledLogic; /** Names its logic uses. */ used: Set<string> }
export interface CompiledKnowledge { knowledge: KnowledgeModel; name: string; params: Array<{ name: string; type: ResolvedType }>; type: ResolvedType; logic: CompiledLogic }

export type CompiledLogic =
  | { kind: 'literal'; ast: Expr | null }
  | CompiledTable
  | { kind: 'context'; entries: Array<{ name: string; type: ResolvedType; logic: CompiledLogic }>; result: CompiledLogic | null }
  | { kind: 'invocation'; fn: Expr | null; bindings: Array<{ name: string; logic: CompiledLogic }> }
  | { kind: 'list'; items: CompiledLogic[] }
  | { kind: 'relation'; columns: string[]; rows: Array<Array<Expr | null>> };

export interface CompiledColumn { id: string; label: string; ast: Expr | null; type: ResolvedType; allowed: UnaryTests | null; allowedSource: string | null }
export interface CompiledTable {
  kind: 'table';
  table: DecisionTable;
  label: string;
  element: string;
  inputs: CompiledColumn[];
  outputs: Array<{ id: string; name: string | null; label: string; type: ResolvedType; allowed: FeelValue[] | null; fallback: Expr | null }>;
  rules: Array<{ id: string; index: number; when: Array<UnaryTests | null>; then: Array<Expr | null>; annotation: string | null; valid: boolean }>;
}

/** Columns a value of this type is checked against: its own allowed values, else its type's. */
export function compileModel(model: DecisionModel): CompiledModel {
  const problems: Problem[] = [];
  const types = new TypeRegistry(model.types);
  for (const p of types.problems) problems.push({ severity: 'error', code: 'type', message: p.message });
  const add = (severity: Problem['severity'], code: string, element: string | undefined, message: string, extra: Partial<Problem> = {}) => problems.push({ severity, code, element, message, ...extra });

  // --- names and ids ---
  const ids = new Map<string, string>();
  const names = new Map<string, string>();
  for (const [kind, list] of [['input', model.inputs], ['decision', model.decisions], ['knowledge model', model.knowledge], ['knowledge source', model.sources]] as const) {
    for (const element of list) {
      if (ids.has(element.id)) add('error', 'duplicate_id', element.id, `The id "${element.id}" is used twice`);
      ids.set(element.id, kind);
      if (kind === 'knowledge source') continue;
      const name = normalizeName(element.name);
      if (names.has(name)) add('error', 'duplicate_name', element.id, `The name "${name}" is used twice`);
      names.set(name, element.id);
      if (!/^[\p{L}_]/u.test(name)) add('error', 'name', element.id, `"${name}": a name starts with a letter`);
    }
  }

  const inputs = new Map<string, CompiledInput>();
  for (const data of model.inputs) {
    const type = types.resolve(data.type, (m) => add('error', 'type', data.id, `Input "${data.name}": ${m}`));
    const allowed = data.allowedValues?.trim() ? parseAllowed(data.allowedValues, (m) => add('error', 'allowed_values', data.id, `Input "${data.name}": ${m}`)) : null;
    inputs.set(data.id, { data, name: normalizeName(data.name), type: allowed ? { ...type, allowed: [...type.allowed, { source: data.allowedValues!, tests: allowed, onItems: false }] } : type, allowed });
  }

  // --- graph ---
  const decisionsById = new Map(model.decisions.map((d) => [d.id, d]));
  const knowledgeById = new Map(model.knowledge.map((k) => [k.id, k]));
  const check = (owner: string, label: string, list: string[], has: (id: string) => boolean, kind: string) => {
    for (const ref of list) if (!has(ref)) add('error', 'requirement', owner, `${label} requires the ${kind} "${ref}", which does not exist`);
  };
  for (const d of model.decisions) {
    check(d.id, `"${d.name}"`, d.requires.inputs, (i) => inputs.has(i), 'input');
    check(d.id, `"${d.name}"`, d.requires.decisions, (i) => decisionsById.has(i), 'decision');
    check(d.id, `"${d.name}"`, d.requires.knowledge, (i) => knowledgeById.has(i), 'knowledge model');
    check(d.id, `"${d.name}"`, d.requires.sources, (i) => model.sources.some((s) => s.id === i), 'knowledge source');
  }
  for (const k of model.knowledge) check(k.id, `"${k.name}"`, k.requires, (i) => knowledgeById.has(i), 'knowledge model');
  const order = topological(model.decisions.map((d) => d.id), (i) => (decisionsById.get(i)?.requires.decisions ?? []).filter((r) => decisionsById.has(r)),
    (cycle) => add('error', 'cycle', cycle[0], `Decisions require each other in a circle: ${cycle.map((i) => `"${decisionsById.get(i)!.name}"`).join(' → ')}`));
  topological(model.knowledge.map((k) => k.id), (i) => (knowledgeById.get(i)?.requires ?? []).filter((r) => knowledgeById.has(r)),
    (cycle) => add('error', 'cycle', cycle[0], `Knowledge models require each other in a circle: ${cycle.map((i) => `"${knowledgeById.get(i)!.name}"`).join(' → ')}`));

  // --- logic ---
  const resultTypes = new Map<string, ResolvedType>();
  const members = new Set<string>(types.memberNames);
  const collectMembers = (logic: Logic) => {
    if (logic.kind === 'table' && logic.outputs.length > 1) for (const o of logic.outputs) if (o.name) members.add(normalizeName(o.name));
    if (logic.kind === 'context') for (const e of logic.entries) { members.add(normalizeName(e.name)); collectMembers(e.logic); }
    if (logic.kind === 'context' && logic.result) collectMembers(logic.result);
    if (logic.kind === 'relation') for (const c of logic.columns) members.add(normalizeName(c.name));
    if (logic.kind === 'list') logic.items.forEach(collectMembers);
    if (logic.kind === 'invocation') logic.bindings.forEach((b) => collectMembers(b.logic));
  };
  for (const d of model.decisions) collectMembers(d.logic);
  for (const k of model.knowledge) collectMembers(k.logic);

  const knowledge = new Map<string, CompiledKnowledge>();
  for (const k of model.knowledge) {
    const label = `"${k.name}"`;
    const params = k.parameters.map((p) => ({ name: normalizeName(p.name), type: types.resolve(p.type, (m) => add('error', 'type', k.id, `${label}: ${m}`)) }));
    const scope = new Map<string, ResolvedType>(params.map((p) => [p.name, p.type]));
    for (const r of k.requires) { const other = knowledgeById.get(r); if (other) scope.set(normalizeName(other.name), ANY); }
    const used = new Set<string>();
    const logic = compileLogic(k.logic, { scope, members, types, add, element: k.id, label, used });
    for (const r of k.requires) { const other = knowledgeById.get(r); if (other && !used.has(normalizeName(other.name))) add('warning', 'unused_requirement', k.id, `${label} requires "${other.name}" but does not use it`); }
    knowledge.set(k.id, { knowledge: k, name: normalizeName(k.name), params, type: types.resolve(k.type, (m) => add('error', 'type', k.id, `${label}: ${m}`)), logic });
  }

  const decisions = new Map<string, CompiledDecision>();
  for (const decisionId of order) {
    const d = decisionsById.get(decisionId)!;
    const label = `"${d.name}"`;
    const scope = new Map<string, ResolvedType>();
    for (const r of d.requires.inputs) { const i = inputs.get(r); if (i) scope.set(i.name, i.type); }
    for (const r of d.requires.decisions) { const other = decisionsById.get(r); if (other) scope.set(normalizeName(other.name), resultTypes.get(r) ?? ANY); }
    for (const r of d.requires.knowledge) { const k = knowledge.get(r); if (k) scope.set(k.name, ANY); }
    const used = new Set<string>();
    const logic = compileLogic(d.logic, { scope, members, types, add, element: d.id, label, used, others: names });
    const declared = types.resolve(d.type, (m) => add('error', 'type', d.id, `${label}: ${m}`));
    const type = declared === ANY ? inferred(logic) : declared;
    resultTypes.set(d.id, declared === ANY ? type : enriched(declared, logic));
    for (const [name] of scope) if (!used.has(name)) add('warning', 'unused_requirement', d.id, `${label} requires "${name}" but does not use it`);
    decisions.set(d.id, { decision: d, name: normalizeName(d.name), type: declared, logic, used });
  }
  for (const i of model.inputs) if (!model.decisions.some((d) => d.requires.inputs.includes(i.id))) add('warning', 'unused_input', i.id, `No decision requires the input "${i.name}"`);
  for (const t of model.tests) {
    for (const key of Object.keys(t.expected)) if (!model.decisions.some((d) => normalizeName(d.name) === normalizeName(key))) add('error', 'test', undefined, `Test "${t.name}" expects a decision "${key}", which does not exist`);
    for (const key of Object.keys(t.inputs)) if (!model.inputs.some((d) => normalizeName(d.name) === normalizeName(key))) add('error', 'test', undefined, `Test "${t.name}" gives an input "${key}", which does not exist`);
  }
  return { model, types, inputs, decisions, knowledge, order, problems, adverse: adverseOf(model, decisions) };
}

/** What a table's outputs say about the type of its result (their allowed values become the domain of later columns). */
function tableType(table: CompiledTable): ResolvedType {
  const multiple = !['U', 'A', 'P', 'F'].includes(table.table.hitPolicy);
  const one = (o: CompiledTable['outputs'][number], i: number): ResolvedType => {
    const source = table.table.outputs[i].allowedValues;
    const tests = source?.trim() ? parseAllowed(source, () => undefined) : null;
    // A table with no default that leaves gaps may answer null: the domain below is still the declared one.
    return tests ? { ...o.type, allowed: [...o.type.allowed, { source: source!, tests, onItems: false }] } : o.type;
  };
  const item: ResolvedType = table.outputs.length === 1 ? one(table.outputs[0], 0)
    : { base: 'structure', collection: false, allowed: [], of: null, name: table.label, members: new Map(table.outputs.map((o, i) => [o.name ?? o.id, one(o, i)])) };
  if (table.table.hitPolicy.length === 2) return { ...ANY, base: 'number', name: 'number' };
  return multiple ? { base: 'list', collection: true, allowed: [], members: null, of: item, name: 'list' } : item;
}
const inferred = (logic: CompiledLogic): ResolvedType => (logic.kind === 'table' ? tableType(logic) : logic.kind === 'context' && !logic.result
  ? { base: 'structure', collection: false, allowed: [], of: null, name: 'context', members: new Map(logic.entries.map((e) => [e.name, e.type])) } : ANY);
function enriched(declared: ResolvedType, logic: CompiledLogic): ResolvedType {
  const found = inferred(logic);
  if (declared.allowed.length || declared.members || found.base === 'Any') return declared;
  return found.base === declared.base ? { ...declared, allowed: found.allowed } : declared;
}

interface LogicContext {
  scope: Map<string, ResolvedType>;
  members: Set<string>;
  types: TypeRegistry;
  add(severity: Problem['severity'], code: string, element: string | undefined, message: string, extra?: Partial<Problem>): void;
  element: string;
  label: string;
  used: Set<string>;
  /** Names of the whole model: to suggest the missing requirement. */
  others?: Map<string, string>;
}

function compileLogic(logic: Logic, ctx: LogicContext): CompiledLogic {
  switch (logic.kind) {
    case 'literal':
      if (!logic.text.trim()) { ctx.add('error', 'empty', ctx.element, `${ctx.label} has no expression`); return { kind: 'literal', ast: null }; }
      return { kind: 'literal', ast: expression(logic.text, ctx, '') };
    case 'table': return compileTable(logic, ctx);
    case 'context': {
      const scope = new Map(ctx.scope);
      const entries = logic.entries.map((e) => {
        const name = normalizeName(e.name);
        if (scope.has(name) && !ctx.scope.has(name)) ctx.add('error', 'duplicate_name', ctx.element, `${ctx.label}: the entry "${name}" appears twice`);
        const inner = compileLogic(e.logic, { ...ctx, scope: new Map(scope), label: `${ctx.label} → ${name}` });
        const declared = ctx.types.resolve(e.type, (m) => ctx.add('error', 'type', ctx.element, `${ctx.label} → ${name}: ${m}`));
        const type = declared === ANY ? inferred(inner) : declared;
        scope.set(name, type);
        return { name, type: declared === ANY ? type : declared, logic: inner };
      });
      return { kind: 'context', entries, result: logic.result ? compileLogic(logic.result, { ...ctx, scope }) : null };
    }
    case 'invocation': return {
      kind: 'invocation', fn: expression(logic.function, ctx, 'function'),
      bindings: logic.bindings.map((b) => ({ name: normalizeName(b.name), logic: compileLogic(b.logic, { ...ctx, label: `${ctx.label} → ${b.name}` }) })),
    };
    case 'list': return { kind: 'list', items: logic.items.map((i) => compileLogic(i, ctx)) };
    default: return {
      kind: 'relation', columns: logic.columns.map((c) => normalizeName(c.name)),
      rows: logic.rows.map((row, r) => logic.columns.map((c, i) => (row[i]?.trim() ? expression(row[i], ctx, `row ${r + 1}, ${c.name}`) : null))),
    };
  }
}

const scopeOf = (ctx: LogicContext): ParseScope => ({ names: ctx.scope.keys(), members: ctx.members });

function report(ctx: LogicContext, where: string, parsed: { unknown: Array<{ name: string; position: number }>; used: string[]; functions: string[] }, extra: Partial<Problem>) {
  for (const name of parsed.used) ctx.used.add(name);
  const prefix = `${ctx.label}${where ? `, ${where}` : ''}`;
  for (const { name } of parsed.unknown) {
    const other = [...(ctx.others?.entries() ?? [])].find(([n]) => n === name || n.startsWith(`${name} `));
    ctx.add('error', 'unknown_name', ctx.element, `${prefix}: "${name}" is not known here${other ? ` (the model has "${other[0]}": add it to what ${ctx.label} requires)` : ' (texts go between double quotes)'}`, extra);
  }
  for (const fn of parsed.functions) {
    if (NON_DETERMINISTIC.has(fn)) ctx.add('error', 'non_deterministic', ctx.element, `${prefix}: ${fn}() depends on the clock, so the decision could not be replayed: add the date as an input`, extra);
  }
}

function expression(source: string, ctx: LogicContext, where: string, extra: Partial<Problem> = {}): Expr | null {
  try {
    const parsed = parseExpression(source, scopeOf(ctx));
    report(ctx, where, parsed, extra);
    return parsed.ast;
  } catch (error) {
    ctx.add('error', 'syntax', ctx.element, `${ctx.label}${where ? `, ${where}` : ''}: ${(error as Error).message}`, extra);
    return null;
  }
}

/** Type of a name or a path of names (what a column tests), when known. */
export function typeOf(ast: Expr | null, scope: Map<string, ResolvedType>): ResolvedType {
  if (!ast) return ANY;
  if (ast.type === 'name') return scope.get(ast.name) ?? ANY;
  if (ast.type === 'path') return typeOf(ast.base, scope).members?.get(ast.name) ?? ANY;
  return ANY;
}

export const constant = (ast: Expr): FeelValue | undefined => {
  let pure = true;
  walk(ast, (n) => { if (n.type === 'input' || (n.type === 'name' && n.unknown)) pure = false; });
  if (!pure) return undefined;
  const rt = new Runtime(20_000);
  try {
    const value = evaluate(ast, Scope.of({}), rt);
    return rt.warnings.length ? undefined : value;
  } catch { return undefined; }
};

function compileTable(table: DecisionTable, ctx: LogicContext): CompiledTable {
  const inputs: CompiledColumn[] = table.inputs.map((column, i) => {
    const label = column.label?.trim() || column.expression.trim() || `column ${i + 1}`;
    const where = `column "${label}"`;
    const ast = column.expression.trim() ? expression(column.expression, ctx, where, { column: column.id }) : (ctx.add('error', 'empty', ctx.element, `${ctx.label}, ${where}: the input expression is missing`, { column: column.id }), null);
    const declared = ctx.types.resolve(column.type, (m) => ctx.add('error', 'type', ctx.element, `${ctx.label}, ${where}: ${m}`, { column: column.id }));
    const found = typeOf(ast, ctx.scope);
    const type = declared === ANY ? found : found.base === declared.base || (found.base === 'integer' && declared.base === 'number') ? { ...declared, base: found.base, allowed: declared.allowed.length ? declared.allowed : found.allowed } : declared;
    const allowed = column.allowedValues?.trim() ? parseAllowed(column.allowedValues, (m) => ctx.add('error', 'allowed_values', ctx.element, `${ctx.label}, ${where}: ${m}`, { column: column.id })) : type.allowed.at(-1)?.tests ?? null;
    return { id: column.id, label, ast, type, allowed, allowedSource: column.allowedValues?.trim() || (type.allowed.at(-1)?.source ?? null) };
  });
  const single = table.outputs.length === 1;
  const outputs = table.outputs.map((o, i) => {
    const label = o.label?.trim() || o.name?.trim() || (single ? 'Result' : `output ${i + 1}`);
    if (!single && !o.name?.trim()) ctx.add('error', 'output_name', ctx.element, `${ctx.label}: output ${i + 1} needs a name (the table has several)`, { column: o.id });
    let allowed: FeelValue[] | null = null;
    if (o.allowedValues?.trim()) {
      try {
        const { ast } = parseUnaryTests(o.allowedValues);
        const values = ast.tests.map((t) => (t.type === 'expr' ? constant(t.expr) : undefined));
        if (values.every((v): v is FeelValue => v !== undefined)) allowed = values;
      } catch { /* reported below */ }
      if (!allowed) {
        const tests = parseAllowed(o.allowedValues, (m) => ctx.add('error', 'allowed_values', ctx.element, `${ctx.label}, output "${label}": ${m}`, { column: o.id }));
        if (tests && (table.hitPolicy === 'P' || table.hitPolicy === 'O')) ctx.add('error', 'output_values', ctx.element, `${ctx.label}, output "${label}": ${table.hitPolicy === 'P' ? 'Priority' : 'Output order'} needs a list of values in order of priority`, { column: o.id });
      }
    }
    return {
      id: o.id, name: o.name ? normalizeName(o.name) : null, label, allowed,
      type: ctx.types.resolve(o.type, (m) => ctx.add('error', 'type', ctx.element, `${ctx.label}, output "${label}": ${m}`, { column: o.id })),
      fallback: o.default?.trim() ? expression(o.default, ctx, `default of "${label}"`, { column: o.id }) : null,
    };
  });
  if (new Set(outputs.map((o) => o.name ?? o.id)).size !== outputs.length) ctx.add('error', 'output_name', ctx.element, `${ctx.label}: two outputs have the same name`);
  if ((table.hitPolicy === 'P' || table.hitPolicy === 'O') && !table.outputs.some((o) => o.allowedValues?.trim())) ctx.add('error', 'output_values', ctx.element, `${ctx.label}: ${table.hitPolicy === 'P' ? 'Priority' : 'Output order'} needs the output values, in order of priority`);
  if (table.hitPolicy.length === 2 && !single) ctx.add('error', 'aggregation', ctx.element, `${ctx.label}: an aggregation (${table.hitPolicy}) needs exactly one output`);
  if (!table.rules.length) ctx.add('error', 'empty', ctx.element, `${ctx.label} has no rules`);

  const ruleIds = new Set<string>();
  const rules = table.rules.map((rule, index) => {
    const where = `rule ${index + 1}`;
    if (ruleIds.has(rule.id)) ctx.add('error', 'duplicate_id', ctx.element, `${ctx.label}: two rules have the id "${rule.id}"`, { rule: rule.id });
    ruleIds.add(rule.id);
    if (rule.when.length !== inputs.length || rule.then.length !== outputs.length) ctx.add('error', 'shape', ctx.element, `${ctx.label}, ${where}: needs ${inputs.length} condition(s) and ${outputs.length} result(s)`, { rule: rule.id });
    let valid = true;
    const when = inputs.map((column, i) => {
      const source = rule.when[i] ?? '-';
      try {
        const parsed = parseUnaryTests(source, scopeOf(ctx));
        report(ctx, `${where}, "${column.label}"`, parsed, { rule: rule.id, column: column.id });
        if (parsed.unknown.length) valid = false;
        kindCheck(parsed.ast, column, ctx, `${where}, "${column.label}"`, rule.id);
        return parsed.ast;
      } catch (error) {
        valid = false;
        ctx.add('error', 'syntax', ctx.element, `${ctx.label}, ${where}, "${column.label}": ${(error as Error).message}`, { rule: rule.id, column: column.id });
        return null;
      }
    });
    const then = outputs.map((o, i) => {
      const source = rule.then[i] ?? '';
      if (!source.trim() || source.trim() === '-') { ctx.add('error', 'empty', ctx.element, `${ctx.label}, ${where}: the result "${o.label}" is missing`, { rule: rule.id, column: o.id }); return null; }
      const ast = expression(source, ctx, `${where}, "${o.label}"`, { rule: rule.id, column: o.id });
      if (ast && o.allowed) {
        const value = constant(ast);
        if (value !== undefined && value !== null && !o.allowed.some((a) => JSON.stringify(a) === JSON.stringify(value) || String(a) === String(value))) ctx.add('error', 'output_values', ctx.element, `${ctx.label}, ${where}: ${source.trim()} is not one of the values of "${o.label}"`, { rule: rule.id, column: o.id });
      }
      return ast;
    });
    return { id: rule.id, index, when, then, annotation: rule.annotation?.trim() || null, valid };
  });
  return { kind: 'table', table, label: ctx.label, element: ctx.element, inputs, outputs, rules };
}

/** A cell of the wrong kind for its column never matches: say it while editing. */
function kindCheck(tests: UnaryTests, column: CompiledColumn, ctx: LogicContext, where: string, rule: string) {
  const base = column.type.base === 'integer' ? 'number' : column.type.base;
  if (['Any', 'structure', 'list', 'context', 'range', 'function', 'duration'].includes(base)) return;
  const kindOfAst = (ast: Expr): string | null => {
    switch (ast.type) {
      case 'number': return 'number';
      case 'string': return 'string';
      case 'boolean': return 'boolean';
      case 'negate': return kindOfAst(ast.operand);
      case 'range': return (ast.from && kindOfAst(ast.from)) ?? (ast.to && kindOfAst(ast.to));
      default: return null;
    }
  };
  for (const test of tests.tests) {
    let usesInput = false;
    walkTest(test, (n) => { if (n.type === 'input') usesInput = true; });
    if (usesInput) continue;
    const kind = kindOfAst(test.type === 'op' ? test.operand : test.expr);
    if (kind && kind !== base) ctx.add('error', 'cell_type', ctx.element, `${ctx.label}, ${where}: the column holds a ${column.type.base}, but the cell "${tests.source}" tests a ${kind}`, { rule, column: column.id });
  }
}

function topological(ids: string[], requires: (id: string) => string[], onCycle: (cycle: string[]) => void): string[] {
  const done: string[] = [];
  const state = new Map<string, 'open' | 'done'>();
  const visit = (id: string, path: string[]) => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'open') { onCycle([...path.slice(path.indexOf(id)), id]); return; }
    state.set(id, 'open');
    for (const r of requires(id)) visit(r, [...path, id]);
    state.set(id, 'done');
    done.push(id);
  };
  for (const id of ids) visit(id, []);
  return done;
}

function adverseOf(model: DecisionModel, decisions: Map<string, CompiledDecision>): CompiledModel['adverse'] {
  const spec = model.conduct?.adverse;
  if (!spec) return null;
  const find = (name: string) => [...decisions].find(([, d]) => d.name === normalizeName(name))?.[0];
  const dot = spec.decision.lastIndexOf('.');
  const whole = find(spec.decision);
  const decision = whole ?? (dot > 0 ? find(spec.decision.slice(0, dot)) : undefined);
  const reasons = find(spec.reasons);
  return decision && reasons ? { decision, member: whole ? null : spec.decision.slice(dot + 1).trim(), values: spec.values, reasons } : null;
}
