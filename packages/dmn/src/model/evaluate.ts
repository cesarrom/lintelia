import { evaluate as evalFeel, evaluateTests, DEFAULT_BUDGET, Runtime, Scope } from '../feel/evaluator';
import { normalizeName } from '../feel/lexer';
import {
  canonical, compare, equals, FeelBudgetError, FeelContext, isFunction, isNumber, kindOf, num, toFeel, toJson,
  type FeelFunction, type FeelRuntime, type FeelValue,
} from '../feel/values';
import type { CompiledKnowledge, CompiledLogic, CompiledModel, CompiledTable } from './compile';
import { coerceInput, conform, type ResolvedType } from './types';

export type DecisionErrorCode = 'missing_input' | 'invalid_input' | 'unknown_decision' | 'unique_violation' | 'any_violation' | 'priority_violation' | 'aggregation' | 'result_type' | 'budget' | 'invalid_model' | 'adverse_without_reasons';

/** A decision that cannot be taken. Always the same one for the same inputs. */
export class DecisionError extends Error {
  constructor(readonly code: DecisionErrorCode, message: string, readonly decision?: string) { super(message); }
}

export interface TableTrace {
  /** Label of the table (the decision, or an entry of its context). */
  table: string;
  hitPolicy: string;
  inputs: Array<{ label: string; value: unknown }>;
  /** Rules that apply, from top to bottom (1-based). */
  matched: Array<{ rule: number; id: string; annotation: string | null; outputs: Record<string, unknown> }>;
  /** The default outputs were used: no rule applied. */
  defaulted: boolean;
}
export interface DecisionTrace { decision: string; id: string; result: unknown; tables: TableTrace[]; warnings: string[] }

export interface Evaluation {
  /** Results of the requested decisions, by name. */
  results: Record<string, unknown>;
  /** Every decision evaluated on the way, in order, with the rules that applied. */
  trace: DecisionTrace[];
  warnings: string[];
  /** Exact inputs and results (34 digits, sorted keys): equal text means equal values. */
  canonicalInputs: string;
  canonicalResults: string;
}

export interface EvaluateOptions {
  /** Names or ids of the decisions wanted (default: those no other decision requires). */
  decisions?: string[];
  budget?: number;
}

/** Decisions no other decision requires: what the model is for. */
export function topDecisions(compiled: CompiledModel): string[] {
  const required = new Set(compiled.model.decisions.flatMap((d) => d.requires.decisions));
  return compiled.model.decisions.filter((d) => !required.has(d.id)).map((d) => d.id);
}

export function findDecision(compiled: CompiledModel, reference: string): string | null {
  if (compiled.decisions.has(reference)) return reference;
  const name = normalizeName(reference);
  for (const [id, d] of compiled.decisions) if (d.name === name) return id;
  return null;
}

/** Inputs (by id) a decision needs, through everything it requires. */
export function requiredInputs(compiled: CompiledModel, decisionIds: string[]): string[] {
  const seen = new Set<string>();
  const inputs = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const d = compiled.decisions.get(id)?.decision;
    d?.requires.inputs.forEach((i) => inputs.add(i));
    d?.requires.decisions.forEach(visit);
  };
  decisionIds.forEach(visit);
  return compiled.model.inputs.filter((i) => inputs.has(i.id)).map((i) => i.id);
}

/** Decisions (by id) with everything they require. */
function closure(compiled: CompiledModel, ids: string[]): Set<string> {
  const out = new Set<string>();
  const visit = (id: string) => { if (out.has(id)) return; out.add(id); compiled.decisions.get(id)!.decision.requires.decisions.forEach(visit); };
  ids.forEach(visit);
  return out;
}

/** Evaluate decisions of a model. Pure: same model and inputs, same evaluation, always. */
export function evaluateModel(compiled: CompiledModel, json: Record<string, unknown>, options: EvaluateOptions = {}): Evaluation {
  const broken = compiled.problems.find((p) => p.severity === 'error');
  if (broken) throw new DecisionError('invalid_model', broken.message);
  const targets = (options.decisions?.length ? options.decisions : topDecisions(compiled)).map((reference) => {
    const id = findDecision(compiled, reference);
    if (!id) throw new DecisionError('unknown_decision', `The model has no decision "${reference}"`);
    return id;
  });

  const adverse = compiled.adverse && closure(compiled, targets).has(compiled.adverse.decision) ? compiled.adverse : null;
  // An adverse result always comes with its principal reasons, asked for or not.
  const wanted = adverse ? [...targets, adverse.reasons] : targets;

  // --- inputs ---
  const given = new Map(Object.entries(json).map(([k, v]) => [normalizeName(k), v]));
  const values = new Map<string, FeelValue>();
  const used = new FeelContext();
  for (const id of requiredInputs(compiled, wanted)) {
    const input = compiled.inputs.get(id)!;
    const raw = given.has(input.name) ? given.get(input.name) : given.get(id);
    if (raw === null || raw === undefined) {
      if (!input.data.optional) throw new DecisionError('missing_input', `The input "${input.name}" is missing`);
      values.set(input.name, null);
      used.set(input.name, null);
      continue;
    }
    const coerced = coerceInput(raw, input.type, `The input "${input.name}"`);
    if (!coerced.ok) throw new DecisionError('invalid_input', coerced.message);
    values.set(input.name, coerced.value);
    used.set(input.name, coerced.value);
  }

  // --- decisions, requirements first ---
  const needed = closure(compiled, wanted);
  const trace: DecisionTrace[] = [];
  const rt = new Runtime(options.budget ?? DEFAULT_BUDGET);
  rt.typeCheck = (value, type) => { const resolved = compiled.types.resolve(type); return resolved.base === 'Any' ? value !== null : value !== null && conform(value, resolved, '').ok; };
  let tables: TableTrace[] = [];
  const record = { push: (t: TableTrace) => { if (tables.length < 200) tables.push(t); } };

  try {
    for (const id of compiled.order) {
      if (!needed.has(id)) continue;
      const { decision, logic, name, type } = compiled.decisions.get(id)!;
      tables = [];
      const before = rt.warnings.length;
      const scope = new Map<string, FeelValue>();
      for (const r of decision.requires.inputs) { const n = compiled.inputs.get(r)!.name; scope.set(n, values.get(n) ?? null); }
      for (const r of decision.requires.decisions) { const n = compiled.decisions.get(r)!.name; scope.set(n, values.get(n) ?? null); }
      for (const r of decision.requires.knowledge) scope.set(compiled.knowledge.get(r)!.name, new KnowledgeFunction(compiled.knowledge.get(r)!, compiled, record));
      const raw = evaluateLogic(logic, Scope.of(scope), rt, { record, decision: name });
      const conformed = conform(raw, type, `The decision "${name}"`);
      if (!conformed.ok) throw new DecisionError('result_type', conformed.message, name);
      values.set(name, conformed.value);
      trace.push({ decision: name, id, result: toJson(conformed.value), tables, warnings: rt.warnings.slice(before) });
    }
  } catch (error) {
    if (error instanceof FeelBudgetError || (error instanceof RangeError && /call stack/i.test(error.message))) throw new DecisionError('budget', error instanceof FeelBudgetError ? error.message : 'The evaluation is nested too deeply');
    throw error;
  }
  if (adverse) {
    const name = compiled.decisions.get(adverse.decision)!.name;
    const value = toJson(values.get(name) ?? null);
    const found = adverse.member ? (value as Record<string, unknown> | null)?.[adverse.member] : value;
    if (found !== null && found !== undefined && adverse.values.includes(String(found))) {
      const reasons = toJson(values.get(compiled.decisions.get(adverse.reasons)!.name) ?? null);
      const given = (Array.isArray(reasons) ? reasons : [reasons]).filter((r) => r !== null && String(r).trim() !== '');
      if (!given.length) throw new DecisionError('adverse_without_reasons', `"${name}" is "${String(found)}" but "${compiled.decisions.get(adverse.reasons)!.name}" gives no reason: adverse action needs its principal reasons`, name);
    }
  }
  const results: Record<string, unknown> = {};
  const exact = new FeelContext();
  for (const id of targets) {
    const { name } = compiled.decisions.get(id)!;
    const value = values.get(name) ?? null;
    results[name] = toJson(value);
    exact.set(name, value);
  }
  return { results, trace, warnings: [...rt.warnings], canonicalInputs: canonical(used), canonicalResults: canonical(exact) };
}

interface LogicRun { record: { push(t: TableTrace): void }; decision: string; label?: string }

function evaluateLogic(logic: CompiledLogic, scope: Scope, rt: Runtime, run: LogicRun): FeelValue {
  switch (logic.kind) {
    case 'literal': return logic.ast ? evalFeel(logic.ast, scope, rt) : null;
    case 'table': return evaluateTable(logic, scope, rt, run);
    case 'context': {
      const out = new FeelContext();
      let inner = scope;
      for (const e of logic.entries) {
        const value = evaluateLogic(e.logic, inner, rt, { ...run, label: e.name });
        const conformed = e.type.base === 'Any' || e.logic.kind === 'table' ? { ok: true as const, value } : conform(value, e.type, `"${e.name}" of the decision "${run.decision}"`);
        if (!conformed.ok) throw new DecisionError('result_type', conformed.message, run.decision);
        out.set(e.name, conformed.value);
        inner = inner.child([[e.name, conformed.value]]);
      }
      return logic.result ? evaluateLogic(logic.result, inner, rt, run) : out;
    }
    case 'invocation': {
      const fn = logic.fn ? evalFeel(logic.fn, scope, rt) : null;
      if (!isFunction(fn)) return rt.warn('the invocation does not name a function');
      const args = new Map(logic.bindings.map((b) => [b.name, evaluateLogic(b.logic, scope, rt, { ...run, label: b.name })]));
      const params = fn.params.find((p) => [...args.keys()].every((k) => p.includes(k)));
      if (!params) return rt.warn(`${fn.name}() has no parameters named ${[...args.keys()].join(', ')}`);
      return rt.call(fn, params.map((p) => args.get(p) ?? null));
    }
    case 'list': return logic.items.map((i) => evaluateLogic(i, scope, rt, run));
    default: return logic.rows.map((row) => new FeelContext(logic.columns.map((c, i) => [c, row[i] ? evalFeel(row[i]!, scope, rt) : null] as const)));
  }
}

/** A business knowledge model as a function. */
class KnowledgeFunction implements FeelFunction {
  readonly kind = 'function' as const;
  readonly name: string;
  readonly params: string[][];
  constructor(
    private readonly compiled: CompiledKnowledge,
    private readonly model: CompiledModel, private readonly record: { push(t: TableTrace): void },
  ) {
    this.name = compiled.name;
    this.params = [compiled.params.map((p) => p.name)];
  }
  invoke(args: FeelValue[], runtime: FeelRuntime): FeelValue {
    const rt = runtime as Runtime;
    if (args.length !== this.compiled.params.length) return rt.warn(`${this.name}() takes ${this.compiled.params.length} argument(s), not ${args.length}`);
    const scope = new Map<string, FeelValue>();
    for (const r of this.compiled.knowledge.requires) scope.set(this.model.knowledge.get(r)!.name, new KnowledgeFunction(this.model.knowledge.get(r)!, this.model, this.record));
    for (let i = 0; i < args.length; i++) {
      const p = this.compiled.params[i];
      const conformed = conform(args[i], p.type, `${this.name}(): the argument "${p.name}"`);
      if (!conformed.ok) return rt.warn(conformed.message);
      scope.set(p.name, conformed.value);
    }
    const value = evaluateLogic(this.compiled.logic, Scope.of(scope), rt, { record: this.record, decision: this.name });
    const conformed = conform(value, this.compiled.type, `${this.name}()`);
    return conformed.ok ? conformed.value : rt.warn(conformed.message);
  }
}

type Hit = { rule: CompiledTable['rules'][number]; outputs: FeelValue[] };

function evaluateTable(table: CompiledTable, scope: Scope, rt: Runtime, run: LogicRun): FeelValue {
  const label = run.label ? `${run.decision} → ${run.label}` : run.decision;
  const policy = table.table.hitPolicy;
  const fail = (code: DecisionErrorCode, message: string): never => { throw new DecisionError(code, `${label}: ${message}`, run.decision); };

  const inputs = table.inputs.map((column) => {
    const value = column.ast ? evalFeel(column.ast, scope, rt) : null;
    if (column.allowed && value !== null && !evaluateTests(column.allowed, value, scope, rt)) fail('invalid_input', `"${column.label}" does not allow ${toFeel(value)} (allowed: ${column.allowedSource})`);
    return value;
  });
  const hits: Hit[] = [];
  for (const rule of table.rules) {
    rt.step();
    if (!rule.when.every((tests, i) => tests && evaluateTests(tests, inputs[i], scope, rt))) continue;
    hits.push({
      rule,
      outputs: rule.then.map((ast, i) => {
        const value = ast ? evalFeel(ast, scope, rt) : null;
        const o = table.outputs[i];
        const conformed = conform(value, o.type, `"${o.label}" of rule ${rule.index + 1}`);
        if (!conformed.ok) return fail('result_type', conformed.message);
        if (o.allowed && conformed.value !== null && !o.allowed.some((a) => equals(a, (conformed as { value: FeelValue }).value) === true)) fail('result_type', `${toFeel(conformed.value)} is not one of the values of "${o.label}"`);
        return conformed.value;
      }),
    });
    if (policy === 'F') break;
  }
  const trace: TableTrace = {
    table: label, hitPolicy: policy, defaulted: false,
    inputs: table.inputs.map((c, i) => ({ label: c.label, value: toJson(inputs[i]) })),
    matched: hits.map((h) => ({ rule: h.rule.index + 1, id: h.rule.id, annotation: h.rule.annotation, outputs: Object.fromEntries(table.outputs.map((o, i) => [o.name ?? o.label, toJson(h.outputs[i])])) })),
  };
  run.record.push(trace);

  const single = table.outputs.length === 1;
  const shape = (outputs: FeelValue[]): FeelValue => (single ? outputs[0] : new FeelContext(table.outputs.map((o, i) => [o.name ?? o.id, outputs[i]] as const)));
  const fallback = (): FeelValue | undefined => {
    if (!table.outputs.some((o) => o.fallback)) return undefined;
    trace.defaulted = true;
    return shape(table.outputs.map((o) => (o.fallback ? evalFeel(o.fallback, scope, rt) : null)));
  };
  const rules = (list: Hit[]) => list.map((h) => h.rule.index + 1).join(' and ');

  switch (policy) {
    case 'U':
      if (hits.length > 1) fail('unique_violation', `rules ${rules(hits)} both apply, but only one may`);
      break;
    case 'A': {
      const other = hits.find((h) => h.outputs.some((o, i) => equals(o, hits[0].outputs[i]) !== true));
      if (other) fail('any_violation', `rules ${hits[0].rule.index + 1} and ${other.rule.index + 1} apply with different results`);
      break;
    }
    default: break;
  }
  if (!hits.length) {
    const value = fallback();
    if (value !== undefined) return HIT_LIST.has(policy) ? [value] : value;
    if (HIT_LIST.has(policy)) return [];
    if (policy === 'C+' || policy === 'C#') return num(0);
    return null;
  }
  switch (policy) {
    case 'U': case 'A': case 'F': return shape(hits[0].outputs);
    case 'P': return shape(prioritise(table, hits, fail)[0].outputs);
    case 'O': return prioritise(table, hits, fail).map((h) => shape(h.outputs));
    case 'R': case 'C': return hits.map((h) => shape(h.outputs));
    case 'C#': return num(hits.length);
    default: break;
  }
  const values = hits.map((h) => h.outputs[0]);
  if (policy === 'C+') {
    if (!values.every(isNumber)) return fail('aggregation', `the sum needs numbers, got ${values.map((v) => kindOf(v)).join(', ')}`);
    return values.reduce((a, b) => a.plus(b)).toSignificantDigits(34);
  }
  let best = values[0];
  for (const v of values) {
    const c = compare(v, best);
    if (c === null) return fail('aggregation', 'the results cannot be compared');
    if (policy === 'C<' ? c < 0 : c > 0) best = v;
  }
  return best;
}
const HIT_LIST = new Set(['R', 'O', 'C']);

/** By the order of the output values, first output first; rules in their order when they tie. */
function prioritise(table: CompiledTable, hits: Hit[], fail: (code: DecisionErrorCode, message: string) => never): Hit[] {
  const rank = (h: Hit) => table.outputs.map((o, i) => {
    if (!o.allowed) return 0;
    const index = o.allowed.findIndex((a) => equals(a, h.outputs[i]) === true);
    return index < 0 ? fail('priority_violation', `${toFeel(h.outputs[i])} is not one of the values of "${o.label}"`) : index;
  });
  return hits.map((hit) => ({ hit, rank: rank(hit) })).sort((a, b) => {
    for (let i = 0; i < a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return a.rank[i] - b.rank[i];
    return a.hit.rule.index - b.hit.rule.index;
  }).map((x) => x.hit);
}
export type { ResolvedType };
