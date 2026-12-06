import { compileModel, decisionModelSchema, evaluate, evaluateModel, parseExpression, Runtime, Scope, fromJson, type DecisionModel, type FeelValue, type HitPolicy } from '../src';

export function feel(source: string, vars: Record<string, unknown> = {}): FeelValue {
  const scope = Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, fromJson(v)]));
  return evaluate(parseExpression(source, { names: Object.keys(vars), members: Object.keys(flatten(vars)) }).ast, Scope.of(scope), new Runtime());
}
function flatten(v: unknown, out: Record<string, true> = {}): Record<string, true> {
  if (Array.isArray(v)) v.forEach((x) => flatten(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out[k] = true; flatten(x, out); }
  return out;
}

/** A model of one table: `inputs` as `Name:type`, rows of cells. */
export function tableModel(policy: HitPolicy, inputs: string[], outputs: Array<string | { name: string; type?: string; allowedValues?: string; default?: string }>, rows: string[][], extra: Record<string, unknown> = {}): DecisionModel {
  const parsed = inputs.map((s) => { const [name, type = 'Any', allowedValues] = s.split(':'); return { name, type, allowedValues }; });
  return decisionModelSchema.parse({
    name: 'Test', inputs: parsed.map((p, i) => ({ id: `in${i}`, ...p })),
    decisions: [{
      id: 'd', name: 'Result', requires: { inputs: parsed.map((_, i) => `in${i}`) },
      logic: {
        kind: 'table', hitPolicy: policy, inputs: parsed.map((p, i) => ({ id: `c${i}`, expression: p.name })), outputs: outputs.map((o, i) => (typeof o === 'string' ? { id: `o${i}`, name: o } : { id: `o${i}`, ...o })),
        rules: rows.map((cells, r) => ({ id: `r${r}`, when: cells.slice(0, parsed.length), then: cells.slice(parsed.length) })), ...extra,
      },
    }],
  });
}
export const run = (model: DecisionModel, inputs: Record<string, unknown>) => evaluateModel(compileModel(model), inputs).results.Result;
