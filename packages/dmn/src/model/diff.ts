import type { DecisionModel, DecisionTable, Logic } from './schema';

/** A difference between two versions of a model, as a reviewer reads it. */
export interface ModelChange {
  kind: 'added' | 'removed' | 'changed';
  /** What it is about: `Decision "Outcome"`, `Input "Amount"`. */
  element: string;
  id: string;
  /** Where in it: `rule 3`, `column "Amount"`, `type`… (absent when the whole element came or went). */
  where?: string;
  before?: string;
  after?: string;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const show = (value: unknown): string | undefined => (value === undefined || value === null || value === '' ? undefined : typeof value === 'string' ? value : JSON.stringify(value));

/** What changed between two models. Positions and examples' order do not count. */
export function diffModels(before: DecisionModel | null, after: DecisionModel): ModelChange[] {
  const out: ModelChange[] = [];
  const old: Partial<DecisionModel> = before ?? {};
  const field = (element: string, id: string, where: string, a: unknown, b: unknown) => { if (!same(a, b)) out.push({ kind: 'changed', element, id, where, before: show(a), after: show(b) }); };

  const list = <T extends { id: string }>(label: (t: T) => string, a: T[] | undefined, b: T[] | undefined, compare: (x: T, y: T) => void) => {
    for (const x of a ?? []) if (!b?.some((y) => y.id === x.id)) out.push({ kind: 'removed', element: label(x), id: x.id });
    for (const y of b ?? []) {
      const x = a?.find((z) => z.id === y.id);
      if (!x) out.push({ kind: 'added', element: label(y), id: y.id });
      else compare(x, y);
    }
  };
  if (before) {
    field('Model', 'model', 'name', old.name, after.name);
    field('Model', 'model', 'description', old.description, after.description);
    field('Model', 'model', 'use and adverse action', old.conduct, after.conduct);
    field('Model', 'model', 'types', old.types, after.types);
  }
  list((i) => `Input "${i.name}"`, old.inputs, after.inputs, (x, y) => {
    for (const key of ['name', 'type', 'allowedValues', 'optional', 'classification', 'justification', 'description'] as const) field(`Input "${y.name}"`, y.id, INPUT_FIELDS[key], x[key], y[key]);
  });
  list((s) => `Source "${s.name}"`, old.sources, after.sources, (x, y) => { for (const key of ['name', 'description', 'url'] as const) field(`Source "${y.name}"`, y.id, key, x[key], y[key]); });
  const nameOf = (m: Partial<DecisionModel>, id: string) => [...(m.inputs ?? []), ...(m.decisions ?? []), ...(m.knowledge ?? []), ...(m.sources ?? [])].find((e) => e.id === id)?.name ?? id;
  list((d) => `Decision "${d.name}"`, old.decisions, after.decisions, (x, y) => {
    const element = `Decision "${y.name}"`;
    for (const key of ['name', 'question', 'type', 'description'] as const) field(element, y.id, key, x[key], y[key]);
    const needs = (m: Partial<DecisionModel>, r: typeof x.requires) => [...r.inputs, ...r.decisions, ...r.knowledge, ...r.sources].map((id) => nameOf(m, id)).sort().join(', ');
    field(element, y.id, 'needs', needs(old, x.requires), needs(after, y.requires));
    logic(out, element, y.id, '', x.logic, y.logic);
  });
  list((k) => `Knowledge "${k.name}"`, old.knowledge, after.knowledge, (x, y) => {
    const element = `Knowledge "${y.name}"`;
    for (const key of ['name', 'type', 'description', 'parameters'] as const) field(element, y.id, key, x[key], y[key]);
    logic(out, element, y.id, '', x.logic, y.logic);
  });
  list((t) => `Example "${t.name}"`, old.tests, after.tests, (x, y) => { field(`Example "${y.name}"`, y.id, 'inputs', x.inputs, y.inputs); field(`Example "${y.name}"`, y.id, 'expected', x.expected, y.expected); });
  return out;
}
const INPUT_FIELDS = { name: 'name', type: 'type', allowedValues: 'allowed values', optional: 'optional', classification: 'classification', justification: 'permitted use', description: 'description' } as const;

const ruleText = (r: DecisionTable['rules'][number]) => `${r.when.map((w) => w.trim() || '-').join(' | ')} → ${r.then.join(' | ')}${r.annotation ? ` (${r.annotation})` : ''}`;

function logic(out: ModelChange[], element: string, id: string, path: string, a: Logic, b: Logic) {
  const at = (where: string) => (path ? `${path}, ${where}` : where);
  const push = (kind: ModelChange['kind'], where: string, before?: unknown, after?: unknown) => out.push({ kind, element, id, where: at(where), before: show(before), after: show(after) });
  if (same(a, b)) return;
  if (a.kind !== b.kind) { push('changed', 'kind of logic', a.kind, b.kind); return; }
  if (a.kind === 'table' && b.kind === 'table') {
    if (a.hitPolicy !== b.hitPolicy) push('changed', 'hit policy', a.hitPolicy, b.hitPolicy);
    if (!same(a.acceptGaps, b.acceptGaps)) push('changed', 'accepted gaps', a.acceptGaps?.reason, b.acceptGaps?.reason);
    const columns = (t: DecisionTable) => [...t.inputs.map((c) => ({ ...c, title: `column "${c.label || c.expression}"` })), ...t.outputs.map((c) => ({ ...c, title: `result "${c.name ?? c.label ?? ''}"` }))];
    const before = columns(a);
    const after = columns(b);
    for (const x of before) if (!after.some((y) => y.id === x.id)) push('removed', x.title);
    for (const y of after) {
      const x = before.find((z) => z.id === y.id);
      if (!x) push('added', y.title); else if (!same(x, y)) push('changed', y.title, { ...x, title: undefined, id: undefined }, { ...y, title: undefined, id: undefined });
    }
    a.rules.forEach((r, i) => { if (!b.rules.some((s) => s.id === r.id)) push('removed', `rule ${i + 1}`, ruleText(r)); });
    b.rules.forEach((s, i) => {
      const r = a.rules.find((x) => x.id === s.id);
      if (!r) push('added', `rule ${i + 1}`, undefined, ruleText(s));
      else if (!same({ w: r.when, t: r.then, n: r.annotation }, { w: s.when, t: s.then, n: s.annotation })) push('changed', `rule ${i + 1}`, ruleText(r), ruleText(s));
    });
    // The order of rules decides for First, Rule order and Output order.
    const order = (t: DecisionTable, other: DecisionTable) => t.rules.map((r) => r.id).filter((rid) => other.rules.some((x) => x.id === rid)).join();
    if (order(a, b) !== order(b, a)) push('changed', 'order of the rules');
    return;
  }
  if (a.kind === 'context' && b.kind === 'context') {
    for (const e of a.entries) if (!b.entries.some((x) => x.name === e.name)) push('removed', `entry "${e.name}"`);
    for (const e of b.entries) {
      const x = a.entries.find((y) => y.name === e.name);
      if (!x) push('added', `entry "${e.name}"`);
      else { if (x.type !== e.type) push('changed', `type of "${e.name}"`, x.type, e.type); logic(out, element, id, at(`entry "${e.name}"`), x.logic, e.logic); }
    }
    if (!same(a.result, b.result)) { if (a.result && b.result) logic(out, element, id, at('result'), a.result, b.result); else push(a.result ? 'removed' : 'added', 'result'); }
    return;
  }
  if (a.kind === 'literal' && b.kind === 'literal') { push('changed', 'expression', a.text, b.text); return; }
  push('changed', 'logic', a, b);
}
