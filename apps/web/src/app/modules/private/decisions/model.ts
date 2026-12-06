import { parseUnaryTests, toJson, evaluate, Runtime, Scope, type Decision, type DecisionModel, type DecisionTable, type InputData, type KnowledgeModel, type Logic } from '@repo/dmn';

/** Edits of a decision model: each returns a new model. */
const newId = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 9)}`;

export const update = (model: DecisionModel, change: (draft: DecisionModel) => void): DecisionModel => {
  const draft = structuredClone(model);
  change(draft);
  return draft;
};

const freeName = (model: DecisionModel, base: string) => {
  const taken = new Set([...model.inputs, ...model.decisions, ...model.knowledge, ...model.sources].map((e) => e.name));
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
  return name;
};

export const emptyTable = (expression = ''): DecisionTable => ({
  kind: 'table', hitPolicy: 'U', inputs: [{ id: newId('i'), expression }], outputs: [{ id: newId('o'), type: 'string' }], rules: [{ id: newId('r'), when: ['-'], then: ['""'] }],
});

export type ElementKind = 'decision' | 'input' | 'knowledge' | 'source' | 'note';

export function addElement(model: DecisionModel, kind: ElementKind, at?: { x: number; y: number }): { model: DecisionModel; id: string } {
  const id = newId({ decision: 'de', input: 'in', knowledge: 'kn', source: 'so', note: 'no' }[kind]);
  const next = update(model, (m) => {
    if (kind === 'input') m.inputs.push({ id, name: freeName(m, 'New input'), type: 'string' });
    if (kind === 'source') m.sources.push({ id, name: freeName(m, 'New source') });
    if (kind === 'knowledge') m.knowledge.push({ id, name: freeName(m, 'New function'), parameters: [{ name: 'value', type: 'number' }], requires: [], logic: { kind: 'literal', text: 'value' } });
    if (kind === 'note') m.annotations = [...(m.annotations ?? []), { id, text: 'Note' }];
    if (kind === 'decision') m.decisions.push({ id, name: freeName(m, 'New decision'), requires: { inputs: [], decisions: [], knowledge: [], sources: [] }, logic: emptyTable() });
    if (at) m.layout = { ...m.layout, [id]: at };
  });
  return { model: next, id };
}

export function removeElement(model: DecisionModel, id: string): DecisionModel {
  return update(model, (m) => {
    m.inputs = m.inputs.filter((e) => e.id !== id);
    m.decisions = m.decisions.filter((e) => e.id !== id);
    m.knowledge = m.knowledge.filter((e) => e.id !== id);
    m.sources = m.sources.filter((e) => e.id !== id);
    for (const d of m.decisions) for (const list of ['inputs', 'decisions', 'knowledge', 'sources'] as const) d.requires[list] = d.requires[list].filter((r) => r !== id);
    for (const k of m.knowledge) k.requires = k.requires.filter((r) => r !== id);
    if (m.annotations) m.annotations = m.annotations.filter((a) => a.id !== id).map((a) => (a.about === id ? { ...a, about: undefined } : a));
    if (m.layout) delete m.layout[id];
  });
}

export const listOf = (model: DecisionModel, id: string): 'inputs' | 'decisions' | 'knowledge' | 'sources' | null =>
  (model.inputs.some((e) => e.id === id) ? 'inputs' : model.decisions.some((e) => e.id === id) ? 'decisions' : model.knowledge.some((e) => e.id === id) ? 'knowledge' : model.sources.some((e) => e.id === id) ? 'sources' : null);

/** Would `to` requiring `from` make a circle? */
function reaches(model: DecisionModel, from: string, to: string): boolean {
  if (from === to) return true;
  const d = model.decisions.find((x) => x.id === from);
  const k = model.knowledge.find((x) => x.id === from);
  return [...(d?.requires.decisions ?? []), ...(k?.requires ?? [])].some((r) => reaches(model, r, to));
}

/** `to` requires `from` (a diagram edge); `null` when that makes no sense. */
export function connect(model: DecisionModel, from: string, to: string): DecisionModel | null {
  // A note is about one element, whichever end the line was drawn from.
  const note = model.annotations?.find((a) => a.id === to || a.id === from);
  if (note) {
    const other = note.id === to ? from : to;
    return listOf(model, other) ? update(model, (m) => { m.annotations!.find((a) => a.id === note.id)!.about = other; }) : null;
  }
  const kind = listOf(model, from);
  const target = listOf(model, to);
  if (!kind || from === to || reaches(model, from, to)) return null;
  if (target === 'knowledge') return kind === 'knowledge' ? update(model, (m) => { const k = m.knowledge.find((x) => x.id === to)!; k.requires = [...new Set([...k.requires, from])]; }) : null;
  if (target !== 'decisions') return null;
  return update(model, (m) => { const d = m.decisions.find((x) => x.id === to)!; d.requires[kind] = [...new Set([...d.requires[kind], from])]; });
}
/** Copies of elements of the diagram, with what they require among themselves and what they required before. */
export function duplicateElements(model: DecisionModel, ids: string[], by = { x: 40, y: 40 }): { model: DecisionModel; ids: string[] } {
  const map = new Map(ids.map((id) => [id, newId(id.split('_')[0] || 'el')]));
  const next = update(model, (m) => {
    const moved = (id: string) => map.get(id) ?? id;
    for (const id of ids) {
      const copyId = map.get(id)!;
      const at = m.layout?.[id];
      if (at) m.layout = { ...m.layout, [copyId]: { x: at.x + by.x, y: at.y + by.y } };
      const input = m.inputs.find((e) => e.id === id);
      if (input) m.inputs.push({ ...structuredClone(input), id: copyId, name: freeName(m, input.name) });
      const source = m.sources.find((e) => e.id === id);
      if (source) m.sources.push({ ...structuredClone(source), id: copyId, name: freeName(m, source.name) });
      const knowledge = m.knowledge.find((e) => e.id === id);
      if (knowledge) m.knowledge.push({ ...structuredClone(knowledge), id: copyId, name: freeName(m, knowledge.name), requires: knowledge.requires.map(moved) });
      const decision = m.decisions.find((e) => e.id === id);
      if (decision) m.decisions.push({ ...structuredClone(decision), id: copyId, name: freeName(m, decision.name), requires: { inputs: decision.requires.inputs.map(moved), decisions: decision.requires.decisions.map(moved), knowledge: decision.requires.knowledge.map(moved), sources: decision.requires.sources.map(moved) } });
      const note = m.annotations?.find((e) => e.id === id);
      if (note) m.annotations!.push({ ...note, id: copyId, about: note.about && moved(note.about) });
    }
  });
  return { model: next, ids: [...map.values()] };
}

export const disconnect = (model: DecisionModel, from: string, to: string) => update(model, (m) => {
  const note = m.annotations?.find((a) => a.id === to);
  if (note) note.about = undefined;
  const d = m.decisions.find((x) => x.id === to);
  if (d) for (const list of ['inputs', 'decisions', 'knowledge', 'sources'] as const) d.requires[list] = d.requires[list].filter((r) => r !== from);
  const k = m.knowledge.find((x) => x.id === to);
  if (k) k.requires = k.requires.filter((r) => r !== from);
});

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Rename an element everywhere expressions mention it. */
export function rename(model: DecisionModel, id: string, name: string): DecisionModel {
  if (model.annotations?.some((a) => a.id === id)) return update(model, (m) => { m.annotations!.find((a) => a.id === id)!.text = name; });
  const element = [...model.inputs, ...model.decisions, ...model.knowledge, ...model.sources].find((e) => e.id === id);
  if (!element || !name.trim()) return model;
  const old = element.name;
  const isSource = model.sources.some((s) => s.id === id);
  return update(model, (m) => {
    [...m.inputs, ...m.decisions, ...m.knowledge, ...m.sources].find((e) => e.id === id)!.name = name;
    if (isSource || old === name) return;
    // Whole names only, and not inside texts.
    const pattern = new RegExp(`("(?:[^"\\\\]|\\\\.)*")|(?<![\\p{L}\\p{N}_.])${escape(old)}(?![\\p{L}\\p{N}_])`, 'gu');
    const fix = (s: string) => s.replace(pattern, (all, quoted) => (quoted ? all : name));
    const logic = (l: Logic): void => {
      if (l.kind === 'literal') l.text = fix(l.text);
      if (l.kind === 'table') { l.inputs.forEach((c) => { c.expression = fix(c.expression); }); l.outputs.forEach((o) => { if (o.default) o.default = fix(o.default); }); l.rules.forEach((r) => { r.when = r.when.map(fix); r.then = r.then.map(fix); }); }
      if (l.kind === 'context') { l.entries.forEach((e) => logic(e.logic)); if (l.result) logic(l.result); }
      if (l.kind === 'invocation') { l.function = fix(l.function); l.bindings.forEach((b) => logic(b.logic)); }
      if (l.kind === 'list') l.items.forEach(logic);
      if (l.kind === 'relation') l.rows = l.rows.map((r) => r.map(fix));
    };
    m.decisions.forEach((d) => logic(d.logic));
    m.knowledge.forEach((k) => logic(k.logic));
    const adverse = m.conduct?.adverse;
    if (adverse?.decision === old) adverse.decision = name;
    else if (adverse?.decision.startsWith(`${old}.`)) adverse.decision = `${name}${adverse.decision.slice(old.length)}`;
    if (adverse?.reasons === old) adverse.reasons = name;
    m.tests.forEach((t) => {
      for (const map of [t.inputs, t.expected]) if (old in map) { map[name] = map[old]; delete map[old]; }
    });
  });
}

/** Names an element's expressions may use. */
export function scopeOf(model: DecisionModel, element: Decision | KnowledgeModel): string[] {
  if ('parameters' in element) return [...element.parameters.map((p) => p.name), ...element.requires.map((r) => model.knowledge.find((k) => k.id === r)?.name).filter((n): n is string => !!n)];
  const ids = [...element.requires.inputs, ...element.requires.decisions, ...element.requires.knowledge];
  return [...model.inputs, ...model.decisions, ...model.knowledge].filter((e) => ids.includes(e.id)).map((e) => e.name);
}

/** Values of a list of constants (`"a", "b"`), or `null` when the text is something else. */
export function enumValues(allowed: string | undefined): string[] | null {
  if (!allowed?.trim()) return null;
  try {
    const { ast } = parseUnaryTests(allowed);
    const values = ast.tests.map((t) => (t.type === 'expr' && t.expr.type === 'string' ? String(toJson(evaluate(t.expr, Scope.of({}), new Runtime()))) : null));
    return values.length && values.every((v) => v !== null) ? (values as string[]) : null;
  } catch { return null; }
}

export const inputAllowed = (model: DecisionModel, input: InputData): string[] | null =>
  enumValues(input.allowedValues) ?? enumValues(model.types.find((t) => t.name === input.type)?.allowedValues);

// --- tables ---

export const tableOps = {
  addRule: (t: DecisionTable, at = t.rules.length, cells?: { when?: string[]; then?: string[] }): DecisionTable => {
    const rules = [...t.rules];
    rules.splice(at, 0, { id: newId('r'), when: cells?.when ?? t.inputs.map(() => '-'), then: cells?.then ?? t.outputs.map(() => '') });
    return { ...t, rules };
  },
  duplicateRule: (t: DecisionTable, i: number): DecisionTable => { const rules = [...t.rules]; rules.splice(i + 1, 0, { ...structuredClone(t.rules[i]), id: newId('r') }); return { ...t, rules }; },
  removeRule: (t: DecisionTable, i: number): DecisionTable => ({ ...t, rules: t.rules.filter((_, j) => j !== i) }),
  moveRuleTo: (t: DecisionTable, from: number, to: number): DecisionTable => { const rules = [...t.rules]; const [rule] = rules.splice(from, 1); rules.splice(to, 0, rule); return { ...t, rules }; },
  clearRule: (t: DecisionTable, i: number): DecisionTable => ({ ...t, rules: t.rules.map((r, j) => (j === i ? { ...r, when: r.when.map(() => '-'), then: r.then.map(() => ''), annotation: undefined } : r)) }),
  moveRule: (t: DecisionTable, i: number, by: -1 | 1): DecisionTable => { const rules = [...t.rules]; const j = i + by; if (j < 0 || j >= rules.length) return t; [rules[i], rules[j]] = [rules[j], rules[i]]; return { ...t, rules }; },
  setCell: (t: DecisionTable, row: number, part: 'when' | 'then' | 'annotation', col: number, value: string): DecisionTable => ({
    ...t, rules: t.rules.map((r, i) => (i !== row ? r : part === 'annotation' ? { ...r, annotation: value || undefined } : { ...r, [part]: r[part].map((c, j) => (j === col ? value : c)) })),
  }),
  addInput: (t: DecisionTable, expression = '', at = t.inputs.length): DecisionTable => {
    const put = <T,>(list: T[], value: T) => { const c = [...list]; c.splice(at, 0, value); return c; };
    return { ...t, inputs: put(t.inputs, { id: newId('i'), expression }), rules: t.rules.map((r) => ({ ...r, when: put(r.when, '-') })) };
  },
  moveOutput: (t: DecisionTable, i: number, to: number): DecisionTable => {
    if (to < 0 || to >= t.outputs.length) return t;
    const move = <T,>(list: T[]) => { const c = [...list]; const [x] = c.splice(i, 1); c.splice(to, 0, x); return c; };
    return { ...t, outputs: move(t.outputs), rules: t.rules.map((r) => ({ ...r, then: move(r.then) })) };
  },
  moveInputTo: (t: DecisionTable, i: number, to: number): DecisionTable => {
    if (to < 0 || to >= t.inputs.length) return t;
    const move = <T,>(list: T[]) => { const c = [...list]; const [x] = c.splice(i, 1); c.splice(to, 0, x); return c; };
    return { ...t, inputs: move(t.inputs), rules: t.rules.map((r) => ({ ...r, when: move(r.when) })) };
  },
  /** Cells pasted from a spreadsheet, from one cell on; rules are added as needed. */
  paste: (t: DecisionTable, row: number, column: number, cells: string[][]): DecisionTable => {
    const width = t.inputs.length + t.outputs.length + 1;
    let next = t;
    while (next.rules.length < row + cells.length) next = tableOps.addRule(next);
    return {
      ...next, rules: next.rules.map((r, i) => {
        const line = cells[i - row];
        if (!line || i < row) return r;
        const flat = [...r.when, ...r.then, r.annotation ?? ''];
        line.forEach((value, j) => { if (column + j < width) flat[column + j] = value.trim() || (column + j < t.inputs.length ? '-' : ''); });
        return { ...r, when: flat.slice(0, t.inputs.length), then: flat.slice(t.inputs.length, -1), annotation: flat.at(-1) || undefined };
      }),
    };
  },
  addOutput: (t: DecisionTable): DecisionTable => {
    const outputs = t.outputs.map((o, i) => (o.name ? o : { ...o, name: `result ${i + 1}` }));
    return { ...t, outputs: [...outputs, { id: newId('o'), name: `result ${outputs.length + 1}`, type: 'string' }], rules: t.rules.map((r) => ({ ...r, then: [...r.then, ''] })) };
  },
  setInput: (t: DecisionTable, i: number, change: Partial<DecisionTable['inputs'][number]>): DecisionTable => ({ ...t, inputs: t.inputs.map((c, j) => (j === i ? { ...clean({ ...c, ...change }), expression: change.expression ?? c.expression } : c)) }),
  setOutput: (t: DecisionTable, i: number, change: Partial<DecisionTable['outputs'][number]>): DecisionTable => ({ ...t, outputs: t.outputs.map((c, j) => (j === i ? clean({ ...c, ...change }) : c)) }),
  removeInput: (t: DecisionTable, i: number): DecisionTable => (t.inputs.length < 2 ? t : { ...t, inputs: t.inputs.filter((_, j) => j !== i), rules: t.rules.map((r) => ({ ...r, when: r.when.filter((_, j) => j !== i) })) }),
  removeOutput: (t: DecisionTable, i: number): DecisionTable => (t.outputs.length < 2 ? t : { ...t, outputs: t.outputs.filter((_, j) => j !== i), rules: t.rules.map((r) => ({ ...r, then: r.then.filter((_, j) => j !== i) })) }),
  moveInput: (t: DecisionTable, i: number, by: -1 | 1): DecisionTable => {
    const j = i + by;
    if (j < 0 || j >= t.inputs.length) return t;
    const swap = <T,>(list: T[]) => { const c = [...list]; [c[i], c[j]] = [c[j], c[i]]; return c; };
    return { ...t, inputs: swap(t.inputs), rules: t.rules.map((r) => ({ ...r, when: swap(r.when) })) };
  },
};
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as T;
export { newId };
