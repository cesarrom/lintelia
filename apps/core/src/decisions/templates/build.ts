import type { DecisionModel, DecisionTable, HitPolicy, Logic } from '@repo/dmn';

/** Shorthands to write decision models in code: ids are derived from positions, names resolved to ids. */
type Column = string | { label?: string; expression: string; type?: string; allowedValues?: string };
type Output = string | { name: string; type?: string; allowedValues?: string; default?: string };

export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

export function table(hitPolicy: HitPolicy, inputs: Column[], outputs: Output[], rows: Array<[...cells: string[]]>, extra: Partial<DecisionTable> = {}): DecisionTable {
  return {
    kind: 'table', hitPolicy,
    inputs: inputs.map((c, i) => (typeof c === 'string' ? { id: `i${i + 1}`, expression: c } : { id: `i${i + 1}`, ...c })),
    outputs: outputs.map((o, i) => (typeof o === 'string' ? { id: `o${i + 1}`, name: o } : { id: `o${i + 1}`, ...o })),
    // A cell after the conditions and the results is the rule's annotation.
    rules: rows.map((cells, r) => ({
      id: `r${r + 1}`, when: cells.slice(0, inputs.length), then: cells.slice(inputs.length, inputs.length + outputs.length),
      ...(cells[inputs.length + outputs.length] ? { annotation: cells[inputs.length + outputs.length] } : {}),
    })),
    ...extra,
  };
}
export const feel = (text: string): Logic => ({ kind: 'literal', text });
export const context = (entries: Record<string, Logic | string>, result?: string): Logic => ({
  kind: 'context', entries: Object.entries(entries).map(([name, l]) => ({ name, logic: typeof l === 'string' ? feel(l) : l })), ...(result ? { result: feel(result) } : {}),
});

interface ModelSpec {
  name: string;
  description: string;
  types?: DecisionModel['types'];
  inputs: Array<{ name: string; type: string; description?: string; allowedValues?: string; optional?: boolean; classification?: 'public' | 'internal' | 'npi'; justification?: string }>;
  conduct: NonNullable<DecisionModel['conduct']>;
  sources?: Array<{ name: string; description?: string; url?: string }>;
  knowledge?: Array<{ name: string; description?: string; parameters: Array<[name: string, type: string]>; type?: string; logic: Logic }>;
  decisions: Array<{ name: string; question?: string; description?: string; type?: string; needs: string[]; logic: Logic }>;
  tests?: Array<{ name: string; inputs: Record<string, unknown>; expected: Record<string, unknown> }>;
}

/** A model from names: what a decision `needs` may be an input, a decision, a knowledge model or a source. */
export function model(spec: ModelSpec): DecisionModel {
  const kinds = new Map<string, { id: string; kind: 'inputs' | 'decisions' | 'knowledge' | 'sources' }>();
  for (const i of spec.inputs) kinds.set(i.name, { id: `in_${slug(i.name)}`, kind: 'inputs' });
  for (const k of spec.knowledge ?? []) kinds.set(k.name, { id: `kn_${slug(k.name)}`, kind: 'knowledge' });
  for (const s of spec.sources ?? []) kinds.set(s.name, { id: `so_${slug(s.name)}`, kind: 'sources' });
  for (const d of spec.decisions) kinds.set(d.name, { id: `de_${slug(d.name)}`, kind: 'decisions' });
  return {
    schemaVersion: '1', name: spec.name, description: spec.description, conduct: spec.conduct, types: spec.types ?? [],
    inputs: spec.inputs.map((i) => ({ id: kinds.get(i.name)!.id, ...i })),
    sources: (spec.sources ?? []).map((s) => ({ id: kinds.get(s.name)!.id, ...s })),
    knowledge: (spec.knowledge ?? []).map((k) => ({ id: kinds.get(k.name)!.id, name: k.name, description: k.description, type: k.type, requires: [], parameters: k.parameters.map(([name, type]) => ({ name, type })), logic: k.logic })),
    decisions: spec.decisions.map((d) => {
      const requires = { inputs: [] as string[], decisions: [] as string[], knowledge: [] as string[], sources: [] as string[] };
      for (const need of d.needs) {
        const found = kinds.get(need);
        if (!found) throw new Error(`${d.name} needs "${need}", which the model does not have`);
        requires[found.kind].push(found.id);
      }
      return { id: kinds.get(d.name)!.id, name: d.name, question: d.question, description: d.description, type: d.type, requires, logic: d.logic };
    }),
    tests: (spec.tests ?? []).map((t, i) => ({ id: `t${i + 1}`, ...t })),
  };
}
