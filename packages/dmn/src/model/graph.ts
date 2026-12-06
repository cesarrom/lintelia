import type { DecisionModel } from './schema';

export type GraphNodeKind = 'input' | 'decision' | 'knowledge' | 'source' | 'note';
export interface GraphNode { id: string; kind: GraphNodeKind; name: string; type?: string; detail: string; level: number; x: number; y: number; width: number; height: number }
/** `points`: where the line bends, when both its ends are where the layout put them. */
export interface GraphEdge { id: string; from: string; to: string; kind: 'information' | 'knowledge' | 'authority' | 'association'; points?: Array<{ x: number; y: number }> }
export interface ModelGraph { nodes: GraphNode[]; edges: GraphEdge[] }

/** Sizes of the shapes of the diagram. */
export const NODE_SIZE: Record<GraphNodeKind, { width: number; height: number }> = {
  decision: { width: 180, height: 80 }, input: { width: 150, height: 48 }, knowledge: { width: 160, height: 60 }, source: { width: 150, height: 64 }, note: { width: 170, height: 56 },
};
const GAP_X = 34;
const ROW = 150;

/**
 * The decision requirements diagram as DMN draws it: what is known at the bottom, what the model is for at the top.
 * Positions are kept where the model has them.
 */
export function graphOf(model: DecisionModel): ModelGraph {
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const add = (id: string, kind: GraphNodeKind, name: string, detail: string, type?: string) => nodes.set(id, { id, kind, name, detail, type, level: 0, x: 0, y: 0, ...NODE_SIZE[kind] });
  for (const i of model.inputs) add(i.id, 'input', i.name, i.type, i.type);
  for (const k of model.knowledge) add(k.id, 'knowledge', k.name, `function(${k.parameters.map((p) => p.name).join(', ')})`);
  for (const s of model.sources) add(s.id, 'source', s.name, s.description ?? '');
  for (const d of model.decisions) add(d.id, 'decision', d.name, d.logic.kind === 'table' ? `${d.logic.hitPolicy} · ${d.logic.rules.length} rule${d.logic.rules.length === 1 ? '' : 's'}` : d.logic.kind === 'literal' ? 'expression' : d.logic.kind, d.type);
  for (const a of model.annotations ?? []) add(a.id, 'note', a.text, '');
  const link = (from: string, to: string, kind: GraphEdge['kind']) => { if (nodes.has(from) && nodes.has(to)) edges.push({ id: `${from}->${to}`, from, to, kind }); };
  for (const d of model.decisions) {
    d.requires.inputs.forEach((i) => link(i, d.id, 'information'));
    d.requires.decisions.forEach((i) => link(i, d.id, 'information'));
    d.requires.knowledge.forEach((i) => link(i, d.id, 'knowledge'));
    d.requires.sources.forEach((i) => link(i, d.id, 'authority'));
  }
  for (const k of model.knowledge) k.requires.forEach((r) => link(r, k.id, 'knowledge'));
  for (const a of model.annotations ?? []) if (a.about) link(a.about, a.id, 'association');
  const flow = edges.filter((e) => e.kind !== 'association');

  const level = new Map<string, number>();
  const levelOf = (id: string, path: Set<string>): number => {
    const known = level.get(id);
    if (known !== undefined) return known;
    if (path.has(id)) return 0;
    path.add(id);
    const below = flow.filter((e) => e.to === id && nodes.get(e.from)!.kind !== 'source').map((e) => levelOf(e.from, path) + 1);
    path.delete(id);
    const value = Math.max(0, ...below);
    level.set(id, value);
    return value;
  };
  for (const id of nodes.keys()) nodes.get(id)!.level = levelOf(id, new Set());
  // Knowledge and sources sit beside what uses them.
  for (const n of nodes.values()) {
    if (n.kind !== 'knowledge' && n.kind !== 'source') continue;
    const users = flow.filter((e) => e.from === n.id).map((e) => nodes.get(e.to)!.level);
    if (users.length) n.level = Math.max(n.level, Math.max(0, Math.min(...users) - (n.kind === 'source' ? 0 : 1)));
  }
  // Inputs come as late as they can: next to what first uses them.
  for (const n of nodes.values()) {
    if (n.kind !== 'input') continue;
    const users = flow.filter((e) => e.from === n.id).map((e) => nodes.get(e.to)!.level);
    if (users.length) n.level = Math.max(0, Math.min(...users) - 1);
  }
  for (const e of edges) if (e.kind === 'association') nodes.get(e.to)!.level = nodes.get(e.from)!.level;

  arrange([...nodes.values()], edges);
  const auto = new Map([...nodes.values()].map((n) => [n.id, { x: n.x, y: n.y }]));
  for (const n of nodes.values()) { const at = model.layout?.[n.id]; if (at) { n.x = at.x; n.y = at.y; } }
  const moved = (id: string) => { const n = nodes.get(id)!; const at = auto.get(id)!; return Math.abs(n.x - at.x) > 2 || Math.abs(n.y - at.y) > 2; };
  for (const e of edges) if (e.points && (moved(e.from) || moved(e.to))) delete e.points;
  return { nodes: [...nodes.values()], edges };
}

/** A place in a row: a shape, or where a long line passes. */
interface Slot { id: string; width: number; node: GraphNode | null; up: Slot[]; down: Slot[]; x: number }

/**
 * Layered layout: rows by level, what belongs together near each other (barycenters, both ways), long lines with a
 * place of their own in the rows they cross, each shape as close as it can be to the middle of its neighbours.
 */
function arrange(nodes: GraphNode[], edges: GraphEdge[]) {
  const top = Math.max(0, ...nodes.map((n) => n.level));
  const slots = new Map(nodes.map((n) => [n.id, { id: n.id, width: n.width, node: n, up: [], down: [], x: 0 } as Slot]));
  const rows: Slot[][] = Array.from({ length: top + 1 }, () => []);
  for (const n of nodes) rows[n.level].push(slots.get(n.id)!);
  const chains = new Map<GraphEdge, Slot[]>();
  const link = (lower: Slot, upper: Slot) => { lower.up.push(upper); upper.down.push(lower); };
  for (const e of edges) {
    const [a, b] = [slots.get(e.from)!, slots.get(e.to)!];
    const [low, high] = [a.node!.level, b.node!.level];
    if (high <= low) continue;
    const chain: Slot[] = [];
    let previous = a;
    for (let l = low + 1; l < high; l++) {
      const passing: Slot = { id: `${e.id}@${l}`, width: 14, node: null, up: [], down: [], x: 0 };
      rows[l].push(passing);
      chain.push(passing);
      link(previous, passing);
      previous = passing;
    }
    link(previous, b);
    if (chain.length) chains.set(e, chain);
  }
  // Beside what they are about: sources and notes of the same row.
  const beside = new Map<string, Slot>();
  for (const e of edges) { const [a, b] = [slots.get(e.from)!, slots.get(e.to)!]; if (a.node!.level === b.node!.level) { beside.set(a.id, b); if (e.kind === 'association') beside.set(b.id, a); } }

  const index = (row: Slot[]) => new Map(row.map((s, i) => [s, i]));
  const sweep = (row: Slot[], neighbours: (s: Slot) => Slot[], order: Map<Slot, number>) => {
    const own = index(row);
    const weight = (s: Slot): number => { const list = neighbours(s); return list.length ? list.reduce((t, x) => t + (order.get(x) ?? 0), 0) / list.length : -1; };
    const weights = new Map(row.map((s) => [s, weight(s)]));
    for (const s of row) if (weights.get(s) === -1) { const friend = beside.get(s.id); weights.set(s, friend && weights.get(friend) !== undefined && weights.get(friend) !== -1 ? weights.get(friend)! + 0.01 : own.get(s)!); }
    row.sort((a, b) => weights.get(a)! - weights.get(b)! || own.get(a)! - own.get(b)!);
  };
  for (let round = 0; round < 6; round++) {
    for (let l = top - 1; l >= 0; l--) sweep(rows[l], (s) => s.up, index(rows[l + 1]));
    for (let l = 1; l <= top; l++) sweep(rows[l], (s) => s.down, index(rows[l - 1]));
  }
  for (let l = top - 1; l >= 0; l--) sweep(rows[l], (s) => s.up, index(rows[l + 1]));

  for (const row of rows) { let x = 0; for (const s of row) { s.x = x + s.width / 2; x += s.width + GAP_X; } }
  const settle = (row: Slot[], neighbours: (s: Slot) => Slot[]) => {
    const wanted = row.map((s) => { const list = neighbours(s); if (list.length) return list.reduce((t, n) => t + n.x, 0) / list.length; const friend = beside.get(s.id); return friend ? friend.x + (friend.width + s.width) / 2 + GAP_X : s.x; });
    // Least squares, keeping the order and the gaps (pool adjacent violators).
    const offset: number[] = [];
    row.forEach((s, i) => { offset[i] = i === 0 ? 0 : offset[i - 1] + (row[i - 1].width + s.width) / 2 + GAP_X; });
    const blocks: Array<{ sum: number; n: number }> = [];
    row.forEach((_, i) => {
      blocks.push({ sum: wanted[i] - offset[i], n: 1 });
      while (blocks.length > 1 && blocks.at(-2)!.sum / blocks.at(-2)!.n > blocks.at(-1)!.sum / blocks.at(-1)!.n) { const last = blocks.pop()!; const before = blocks.at(-1)!; before.sum += last.sum; before.n += last.n; }
    });
    let i = 0;
    for (const block of blocks) for (let k = 0; k < block.n; k++, i++) row[i].x = block.sum / block.n + offset[i];
  };
  for (let round = 0; round < 8; round++) {
    for (let l = top - 1; l >= 0; l--) settle(rows[l], (s) => s.up);
    for (let l = 1; l <= top; l++) settle(rows[l], (s) => s.down);
  }
  const left = Math.min(...rows.flat().map((s) => s.x - s.width / 2));
  for (const n of nodes) {
    const s = slots.get(n.id)!;
    n.x = Math.round((s.x - left - n.width / 2) / 10) * 10;
    n.y = (top - n.level) * ROW + Math.round((NODE_SIZE.decision.height - n.height) / 20) * 10;
  }
  for (const [e, chain] of chains) {
    const level = slots.get(e.from)!.node!.level;
    e.points = chain.map((s, i) => ({ x: Math.round(s.x - left), y: (top - level - 1 - i) * ROW + NODE_SIZE.decision.height / 2 }));
  }
}
