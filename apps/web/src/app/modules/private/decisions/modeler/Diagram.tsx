import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent } from 'react';
import ReactFlow, {
  Background, BackgroundVariant, EdgeLabelRenderer, Handle, MiniMap, NodeToolbar, Position, ReactFlowProvider, SelectionMode, useNodesState, useReactFlow, useStore,
  type Edge, type EdgeProps, type Node, type NodeProps,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { AlertTriangle, Cable, FunctionSquare, LayoutGrid, Maximize, Minus, MousePointer2, Pencil, Plus, Search, Sigma, Square, SquareDashedMousePointer, Table2, Trash2, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { graphOf, NODE_SIZE, type DecisionModel, type GraphEdge, type GraphNode, type GraphNodeKind, type Problem } from '@repo/dmn';
import { cn } from '@/lib/utils';
import { addElement, connect, disconnect, duplicateElements, removeElement, rename, update, type ElementKind } from '../model';
import { show, type Selection } from '../types';
import { KIND_LABEL, ShapeIcon, ShapeOutline } from './shapes';

type Tool = { type: 'select' | 'lasso' | 'connect' } | { type: 'create'; kind: ElementKind };

interface NodeInfo { node: GraphNode; problems: number; result?: string; logic?: string }
interface DiagramActions {
  readOnly: boolean;
  editing: string | null;
  connecting: string | null;
  setEditing(id: string | null): void;
  open(id: string): void;
  rename(id: string, name: string): void;
  append(id: string, kind: ElementKind, direction: 'up' | 'down'): void;
  startConnect(id: string): void;
  remove(ids: string[]): void;
  removeEdge(from: string, to: string): void;
}
const Actions = createContext<DiagramActions>(null as never);

const hidden = '!pointer-events-none !h-1 !w-1 !min-w-0 !border-0 !bg-transparent';

/** The name of an element, edited where it stands. */
function Label({ id, name, className }: { id: string; name: string; className?: string }) {
  const { editing, setEditing, rename: onRename } = useContext(Actions);
  const [text, setText] = useState(name);
  useEffect(() => setText(name), [name, editing]);
  if (editing !== id) return <span className={cn('line-clamp-3 text-center text-[12.5px] leading-[1.25]', className)} title={name}>{name}</span>;
  const done = (keep: boolean) => { setEditing(null); if (keep && text.trim() && text.trim() !== name) onRename(id, text.trim()); };
  return (
    <textarea autoFocus aria-label="Name" value={text} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} onBlur={() => done(true)}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(true); } if (e.key === 'Escape') done(false); }}
      className="nodrag h-full w-full resize-none bg-background/95 p-1 text-center text-[12.5px] leading-[1.25] outline-none ring-2 ring-primary" />
  );
}

function DmnNode({ id, data, selected }: NodeProps<NodeInfo>) {
  const { node } = data;
  const actions = useContext(Actions);
  const opens = node.kind === 'decision' || node.kind === 'knowledge';
  const Icon = data.logic === 'table' ? Table2 : data.logic === 'literal' ? Sigma : data.logic ? LayoutGrid : FunctionSquare;
  return (
    <div style={{ width: node.width, height: node.height }} className={cn('relative', actions.connecting && actions.connecting !== id && 'cursor-crosshair')} data-testid="drd-node" data-kind={node.kind} data-name={node.name} data-id={id}
      onDoubleClick={(e) => { e.stopPropagation(); if (!actions.readOnly) actions.setEditing(id); else if (opens) actions.open(id); }}>
      <Handle type="target" position={Position.Bottom} className={hidden} isConnectable={false} />
      <Handle type="source" position={Position.Top} className={hidden} isConnectable={false} />
      <ShapeOutline kind={node.kind} width={node.width} height={node.height} selected={selected || actions.connecting === id} className={data.problems ? 'stroke-destructive' : undefined} />
      <div className={cn('absolute inset-0 flex items-center justify-center px-4 py-2', node.kind === 'note' && 'justify-start pl-4 pr-1', node.kind === 'source' && 'pb-5', opens && 'pt-4', data.result !== undefined && 'pb-5 pt-3')}>
        <Label id={id} name={node.name} className={node.kind === 'note' ? 'text-left text-[11.5px] text-muted-foreground' : undefined} />
      </div>
      {opens && (
        <button type="button" title={data.logic === 'table' ? 'Open the decision table' : 'Open the logic'} data-testid="drill-down" aria-label={`Open ${node.name}`} onClick={(e) => { e.stopPropagation(); actions.open(id); }}
          className="nodrag absolute left-0 top-0 flex h-[22px] w-[22px] items-center justify-center bg-primary text-primary-foreground transition hover:brightness-110"
          style={node.kind === 'knowledge' ? { left: 18 } : undefined}>
          <Icon className="h-3.5 w-3.5" />
        </button>
      )}
      {data.problems > 0 && <span className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-destructive-foreground" title={`${data.problems} to fix`}><AlertTriangle className="h-3 w-3" /></span>}
      {data.result !== undefined && (
        <p className="absolute inset-x-[1.5px] bottom-[1.5px] truncate border-t border-success/40 bg-success/15 px-1.5 text-center font-mono text-[10.5px] leading-[17px]" title={data.result} data-testid="drd-result">{data.result}</p>
      )}
      <ContextPad id={id} kind={node.kind} visible={!!selected && !actions.readOnly && !actions.connecting && actions.editing !== id} />
    </div>
  );
}

/** What can be done next, beside the element that is selected. */
function ContextPad({ id, kind, visible }: { id: string; kind: GraphNodeKind; visible: boolean }) {
  const a = useContext(Actions);
  const several = useStore((s) => [...s.nodeInternals.values()].filter((n) => n.selected).length > 1);
  if (!visible || several) return null;
  const Item = ({ label, icon: Icon, shape, onClick }: { label: string; icon?: LucideIcon; shape?: GraphNodeKind; onClick: () => void }) => (
    <button type="button" title={label} aria-label={label} data-testid="context-pad" onClick={(e) => { e.stopPropagation(); onClick(); }} className="flex h-7 w-7 items-center justify-center rounded text-foreground/80 hover:bg-muted hover:text-foreground">
      {Icon ? <Icon className="h-4 w-4" /> : <ShapeIcon kind={shape!} className="h-[18px] w-[18px]" />}
    </button>
  );
  return (
    <NodeToolbar isVisible position={Position.Right} align="start" offset={10} className="grid grid-cols-3 gap-0.5 rounded-md border bg-popover p-0.5 shadow-raised">
      {(kind === 'decision' || kind === 'knowledge') && <Item label="Edit the logic" icon={kind === 'decision' ? Table2 : Sigma} onClick={() => a.open(id)} />}
      {kind !== 'note' && <Item label="Append a decision that requires it" shape="decision" onClick={() => a.append(id, 'decision', 'up')} />}
      {kind === 'decision' && <Item label="Add an input it requires" shape="input" onClick={() => a.append(id, 'input', 'down')} />}
      {(kind === 'decision' || kind === 'knowledge') && <Item label="Add a business knowledge model it requires" shape="knowledge" onClick={() => a.append(id, 'knowledge', 'down')} />}
      {kind === 'decision' && <Item label="Add a knowledge source" shape="source" onClick={() => a.append(id, 'source', 'down')} />}
      {kind !== 'note' && <Item label="Annotate" shape="note" onClick={() => a.append(id, 'note', 'up')} />}
      <Item label="Connect to…" icon={Cable} onClick={() => a.startConnect(id)} />
      <Item label="Rename" icon={Pencil} onClick={() => a.setEditing(id)} />
      <Item label="Delete" icon={Trash2} onClick={() => a.remove([id])} />
    </NodeToolbar>
  );
}

type Box = { x: number; y: number; width: number; height: number };
const center = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
/** Where the line from the middle of a box to a point leaves the box. */
function border(b: Box, to: { x: number; y: number }) {
  const c = center(b);
  const [dx, dy] = [to.x - c.x, to.y - c.y];
  if (!dx && !dy) return c;
  const t = Math.min(dx ? b.width / 2 / Math.abs(dx) : Infinity, dy ? b.height / 2 / Math.abs(dy) : Infinity);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

function RequirementEdge({ source, target, data, selected }: EdgeProps<{ kind: GraphEdge['kind']; points?: GraphEdge['points'] }>) {
  const a = useContext(Actions);
  const from = useStore((s) => s.nodeInternals.get(source));
  const to = useStore((s) => s.nodeInternals.get(target));
  if (!from || !to) return null;
  const boxOf = (n: Node) => ({ x: (n as { positionAbsolute?: { x: number } }).positionAbsolute?.x ?? n.position.x, y: (n as { positionAbsolute?: { y: number } }).positionAbsolute?.y ?? n.position.y, width: n.width ?? NODE_SIZE.decision.width, height: n.height ?? NODE_SIZE.decision.height });
  const [s, t] = [boxOf(from), boxOf(to)];
  const points = data?.points ?? [];
  const [p, q] = [border(s, points[0] ?? center(t)), border(t, points.at(-1) ?? center(s))];
  const last = points.at(-1) ?? p;
  const kind = data?.kind ?? 'information';
  const angle = Math.atan2(q.y - last.y, q.x - last.x);
  const at = (along: number, across: number) => ({ x: q.x - along * Math.cos(angle) - across * Math.sin(angle), y: q.y - along * Math.sin(angle) + across * Math.cos(angle) });
  const [l, r] = [at(kind === 'information' ? 11 : 10, 5), at(kind === 'information' ? 11 : 10, -5)];
  const end = kind === 'authority' ? at(8, 0) : q;
  const stroke = cn(selected ? 'stroke-primary' : 'stroke-foreground/60');
  const d = `M${p.x} ${p.y}${points.map((x) => `L${x.x} ${x.y}`).join('')}L${end.x} ${end.y}`;
  const middle = points.length ? points[Math.floor(points.length / 2)] : { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  return (
    <>
      <path d={d} className="fill-none stroke-transparent" strokeWidth={14} />
      <path d={d} className={cn('fill-none', stroke)} strokeLinejoin="round" strokeWidth={selected ? 2 : 1.5} strokeDasharray={kind === 'knowledge' ? '7 5' : kind === 'authority' ? '7 5' : kind === 'association' ? '1.5 4' : undefined} data-testid="drd-edge" data-from={source} data-to={target} data-kind={kind} />
      {kind === 'information' && <path d={`M${q.x} ${q.y}L${l.x} ${l.y}L${r.x} ${r.y}Z`} className={selected ? 'fill-primary' : 'fill-foreground/70'} />}
      {kind === 'knowledge' && <path d={`M${l.x} ${l.y}L${q.x} ${q.y}L${r.x} ${r.y}`} className={cn('fill-none', stroke)} strokeWidth={1.5} />}
      {kind === 'authority' && <circle cx={at(4, 0).x} cy={at(4, 0).y} r={4} className={selected ? 'fill-primary' : 'fill-foreground/70'} />}
      {selected && !a.readOnly && (
        <EdgeLabelRenderer>
          <button type="button" aria-label="Remove the requirement" title="Remove the requirement" onClick={() => a.removeEdge(source, target)} style={{ transform: `translate(-50%, -50%) translate(${middle.x}px, ${middle.y}px)` }}
            className="nodrag pointer-events-auto absolute flex h-6 w-6 items-center justify-center rounded-full border bg-popover shadow-raised hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
const nodeTypes = { dmn: DmnNode };
const edgeTypes = { requirement: RequirementEdge };

export interface DiagramProps {
  model: DecisionModel;
  selection: Selection;
  problems: Problem[];
  /** Results of what is being tried, by decision. */
  results: Record<string, unknown> | null;
  onSelect: (selection: Selection) => void;
  onOpen: (id: string) => void;
  onChange: (model: DecisionModel, key?: string) => void;
  readOnly: boolean;
  /** The diagram is what is on screen: keys are for it. */
  active: boolean;
}

const kindOf = (model: DecisionModel, id: string): Selection['kind'] =>
  (model.inputs.some((e) => e.id === id) ? 'input' : model.decisions.some((e) => e.id === id) ? 'decision' : model.knowledge.some((e) => e.id === id) ? 'knowledge' : model.sources.some((e) => e.id === id) ? 'source' : model.annotations?.some((e) => e.id === id) ? 'note' : 'model');

function Canvas({ model, selection, problems, results, onSelect, onOpen, onChange, readOnly, active }: DiagramProps) {
  const flow = useReactFlow();
  const box = useRef<HTMLDivElement>(null);
  const graph = useMemo(() => graphOf(model), [model]);
  const [tool, setTool] = useState<Tool>({ type: 'select' });
  const [editing, setEditing] = useState<string | null>(null);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [mouse, setMouse] = useState<{ x: number; y: number } | null>(null);
  const [edge, setEdge] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const selected = useRef<string[]>([]);
  const clipboard = useRef<string[]>([]);

  const wanted = useMemo<Node<NodeInfo>[]>(() => graph.nodes.map((n) => ({
    id: n.id, type: 'dmn', position: { x: n.x, y: n.y }, width: n.width, height: n.height, selected: selected.current.length > 1 ? selected.current.includes(n.id) : selection.id === n.id,
    data: {
      node: n, problems: problems.filter((p) => p.element === n.id && p.severity === 'error').length,
      result: results && n.kind === 'decision' && n.name in results ? show(results[n.name]) : undefined, logic: (model.decisions.find((d) => d.id === n.id) ?? model.knowledge.find((k) => k.id === n.id))?.logic.kind,
    },
  })), [graph, selection.id, problems, results, model]);
  // Dragging moves the shapes here; where they are dropped is saved in the model.
  const [nodes, setNodes, onNodesChange] = useNodesState<NodeInfo>(wanted);
  useEffect(() => setNodes(wanted), [wanted, setNodes]);
  const edges = useMemo<Edge[]>(() => graph.edges.map((e) => ({ id: e.id, source: e.from, target: e.to, type: 'requirement', data: { kind: e.kind, points: e.points }, selected: edge === e.id, zIndex: -1 })), [graph, edge]);

  /** Every shape where it is now: moving one does not make the others jump. */
  const place = useCallback((m: DecisionModel) => { m.layout = { ...Object.fromEntries(graph.nodes.map((g) => [g.id, { x: g.x, y: g.y }])), ...m.layout }; }, [graph]);
  const select = useCallback((id: string) => { selected.current = id ? [id] : []; setEdge(null); onSelect({ kind: id ? kindOf(model, id) : 'model', id }); }, [model, onSelect]);

  const create = useCallback((kind: ElementKind, at: { x: number; y: number }, after?: (m: DecisionModel, id: string) => DecisionModel | null) => {
    const size = NODE_SIZE[kind];
    const placed = update(model, place);
    const { model: next, id } = addElement(placed, kind, { x: Math.round((at.x - size.width / 2) / 10) * 10, y: Math.round((at.y - size.height / 2) / 10) * 10 });
    onChange(after?.(next, id) ?? next);
    selected.current = [id];
    onSelect({ kind, id });
    setEditing(id);
    // What is made is in sight.
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const { x, y, zoom } = flow.getViewport();
    const [sx, sy] = [at.x * zoom + x, at.y * zoom + y];
    const [dx, dy] = [Math.max(0, 160 - sx) - Math.max(0, sx - (r.width - 230)), Math.max(0, 70 - sy) - Math.max(0, sy - (r.height - 130))];
    if (dx || dy) flow.setViewport({ x: x + dx, y: y + dy, zoom }, { duration: 150 });
  }, [model, place, onChange, onSelect, flow]);

  const actions = useMemo<DiagramActions>(() => ({
    readOnly, editing, connecting, setEditing: (id) => { if (!readOnly || id === null) setEditing(id); }, open: onOpen,
    rename: (id, name) => onChange(rename(model, id, name)),
    append: (id, kind, direction) => {
      const n = graph.nodes.find((g) => g.id === id);
      if (!n) return;
      const siblings = graph.edges.filter((e) => (direction === 'up' ? e.from === id : e.to === id)).length;
      const x = n.x + n.width / 2 + (kind === 'note' ? n.width / 2 + 160 : direction === 'up' ? siblings * 40 : (siblings ? n.width / 2 + 60 + siblings * 20 : 0));
      const y = n.y + n.height / 2 + (kind === 'note' ? -70 : direction === 'up' ? -150 : 150);
      create(kind, { x, y }, (m, made) => (direction === 'up' ? connect(m, id, made) : connect(m, made, id)));
    },
    startConnect: (id) => { setConnecting(id); setTool({ type: 'connect' }); },
    remove: (ids) => { onChange(ids.reduce((m, id) => removeElement(m, id), model)); select(''); },
    removeEdge: (from, to) => { onChange(disconnect(model, from, to)); setEdge(null); },
  }), [readOnly, editing, connecting, onOpen, onChange, model, graph, create, select]);

  const connectTo = useCallback((id: string) => {
    if (!connecting || connecting === id) return;
    // Either way round: a line drawn from a decision to what it needs means the same.
    const next = connect(model, connecting, id) ?? connect(model, id, connecting);
    if (next) onChange(next); else toast.error('These two cannot be connected: it would make a circle, or means nothing in DMN');
    setConnecting(null);
    setTool({ type: 'select' });
  }, [connecting, model, onChange]);

  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); setFinding(true); return; }
      if (typing || readOnly) return;
      const ids = nodes.filter((n) => n.selected).map((n) => n.id);
      if (e.key === 'Escape') { setConnecting(null); setTool({ type: 'select' }); return; }
      if ((e.key === 'Delete' || e.key === 'Backspace') && (ids.length || edge)) {
        e.preventDefault();
        const line = edge && graph.edges.find((x) => x.id === edge);
        if (line) actions.removeEdge(line.from, line.to); else actions.remove(ids);
      } else if ((e.key === 'F2' || e.key.toLowerCase() === 'e') && ids.length === 1 && !mod) { e.preventDefault(); setEditing(ids[0]); }
      else if (e.key === 'Enter' && ids.length === 1 && ['decision', 'knowledge'].includes(kindOf(model, ids[0]))) { e.preventDefault(); onOpen(ids[0]); }
      else if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); selected.current = nodes.map((n) => n.id); setNodes((all) => all.map((n) => ({ ...n, selected: true }))); }
      else if (mod && e.key.toLowerCase() === 'c' && ids.length) clipboard.current = ids;
      else if (mod && e.key.toLowerCase() === 'v' && clipboard.current.length) { e.preventDefault(); const copy = duplicateElements(update(model, place), clipboard.current); selected.current = copy.ids; clipboard.current = copy.ids; onChange(copy.model); }
      else if (e.key === 'h' && !mod) setTool({ type: 'select' });
      else if (e.key === 'l' && !mod) setTool({ type: 'lasso' });
      else if (e.key === 'c' && !mod) setTool({ type: 'connect' });
      else if (e.key.startsWith('Arrow') && ids.length) {
        e.preventDefault();
        const by = e.shiftKey ? 50 : 10;
        const d = { ArrowUp: [0, -by], ArrowDown: [0, by], ArrowLeft: [-by, 0], ArrowRight: [by, 0] }[e.key]!;
        onChange(update(model, (m) => { place(m); for (const id of ids) { const at = m.layout![id]; m.layout![id] = { x: at.x + d[0], y: at.y + d[1] }; } }), 'nudge');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, readOnly, nodes, edge, graph, actions, model, onOpen, onChange, place, setNodes]);

  const onDrop = (e: DragEvent) => {
    const kind = e.dataTransfer.getData('application/x-dmn') as ElementKind;
    if (!kind || readOnly) return;
    e.preventDefault();
    setTool({ type: 'select' });
    create(kind, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
  };
  const onPaneClick = (e: ReactMouseEvent) => {
    if (tool.type === 'create') { create(tool.kind, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY })); setTool({ type: 'select' }); return; }
    setConnecting(null);
    select('');
  };
  const moveMouse = (e: ReactMouseEvent) => { if (connecting || tool.type === 'create') { const r = box.current!.getBoundingClientRect(); setMouse({ x: e.clientX - r.left, y: e.clientY - r.top }); } };
  const [tx, ty, zoom] = useStore((s) => s.transform);
  const origin = connecting ? graph.nodes.find((n) => n.id === connecting) : null;
  const start = origin && { x: center(origin).x * zoom + tx, y: center(origin).y * zoom + ty };

  return (
    <Actions.Provider value={actions}>
      <div ref={box} className={cn('relative h-full w-full', tool.type === 'create' && 'dmn-create', tool.type === 'connect' && 'cursor-crosshair')} onMouseMove={moveMouse} data-testid="drd" data-tool={tool.type}
        onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-dmn')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }} onDrop={onDrop}>
        <ReactFlow
          nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={onNodesChange} fitView fitViewOptions={{ padding: 0.16, maxZoom: 1 }} minZoom={0.15} maxZoom={3} proOptions={{ hideAttribution: true }}
          nodesConnectable={false} nodesDraggable={!readOnly && tool.type !== 'connect' && !editing} deleteKeyCode={null} multiSelectionKeyCode="Shift" zoomOnDoubleClick={false} snapToGrid snapGrid={[10, 10]}
          selectionOnDrag={tool.type === 'lasso'} selectionMode={SelectionMode.Partial} panOnDrag={tool.type === 'lasso' ? [1, 2] : true} panActivationKeyCode="Space" selectionKeyCode="Shift"
          onNodeClick={(e, n) => { if (tool.type === 'connect') { if (connecting) connectTo(n.id); else setConnecting(n.id); return; } if (!e.shiftKey) select(n.id); }}
          onEdgeClick={(_, x) => { selected.current = []; setEdge(x.id); onSelect({ kind: 'model', id: '' }); }}
          onSelectionChange={({ nodes: picked }) => { if (picked.length > 1) selected.current = picked.map((n) => n.id); }}
          onPaneClick={onPaneClick}
          onNodeDragStop={(_, n, dragged) => {
            const moved = (dragged.length ? dragged : [n]).filter((x) => { const was = graph.nodes.find((g) => g.id === x.id); return was && Math.hypot(was.x - x.position.x, was.y - x.position.y) > 3; });
            // A click is not a move.
            if (readOnly || !moved.length) return;
            onChange(update(model, (m) => { place(m); for (const x of moved) m.layout![x.id] = { x: Math.round(x.position.x), y: Math.round(x.position.y) }; }));
          }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1} className="!bg-background" />
          <MiniMap pannable zoomable className="!bottom-2 !right-2 !h-24 !w-36 !rounded-md !border !bg-card" maskColor="hsl(var(--muted) / 0.6)" nodeColor="hsl(var(--muted-foreground) / 0.5)" />
        </ReactFlow>
        {start && mouse && <svg className="pointer-events-none absolute inset-0 h-full w-full"><line x1={start.x} y1={start.y} x2={mouse.x} y2={mouse.y} className="stroke-primary" strokeWidth={1.5} strokeDasharray="5 4" /></svg>}
        {tool.type === 'create' && mouse && <div className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-primary opacity-80" style={{ left: mouse.x, top: mouse.y }}><ShapeIcon kind={tool.kind} className="h-10 w-10" /></div>}

        {!readOnly && <Palette tool={tool} onTool={(t) => { setConnecting(null); setTool(t); }} />}
        <div className="absolute bottom-2 left-2 flex flex-col overflow-hidden rounded-md border bg-popover shadow-card">
          {([['Zoom in', Plus, () => flow.zoomIn()], ['Zoom out', Minus, () => flow.zoomOut()], ['Fit the diagram', Maximize, () => flow.fitView({ padding: 0.12, maxZoom: 1, duration: 200 })], ['Find an element (Ctrl+F)', Search, () => setFinding(true)]] as Array<[string, LucideIcon, () => void]>).map(([label, Icon, run]) => (
            <button key={label} type="button" title={label} aria-label={label} onClick={run} className="flex h-8 w-8 items-center justify-center hover:bg-muted"><Icon className="h-4 w-4" /></button>
          ))}
          {!readOnly && <button type="button" title="Lay out again" aria-label="Lay out again" onClick={() => { onChange(update(model, (m) => { m.layout = undefined; })); setTimeout(() => flow.fitView({ padding: 0.12, maxZoom: 1, duration: 200 }), 60); }} className="flex h-8 w-8 items-center justify-center border-t hover:bg-muted"><LayoutGrid className="h-4 w-4" /></button>}
        </div>
        {finding && <Find nodes={graph.nodes} onClose={() => setFinding(false)} onPick={(n) => { setFinding(false); select(n.id); flow.setCenter(n.x + n.width / 2, n.y + n.height / 2, { zoom: 1, duration: 250 }); }} />}
        {connecting && <p className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-foreground px-3 py-1 text-xs text-background">Click the element to connect it to, or press Esc</p>}
        {tool.type === 'create' && <p className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-foreground px-3 py-1 text-xs text-background">Click where it goes, or press Esc</p>}
      </div>
    </Actions.Provider>
  );
}

/** The tools and shapes of the notation: drag a shape in, or click it and then the canvas. */
function Palette({ tool, onTool }: { tool: Tool; onTool: (t: Tool) => void }) {
  const item = (on: boolean) => cn('flex h-9 w-9 items-center justify-center rounded hover:bg-muted', on && 'bg-primary/10 text-primary');
  return (
    <div className="absolute left-2 top-2 flex flex-col gap-0.5 rounded-md border bg-popover p-1 shadow-card" role="toolbar" aria-label="Palette" aria-orientation="vertical" data-testid="palette">
      {([['select', 'Select and move (H)', MousePointer2], ['lasso', 'Select an area (L)', SquareDashedMousePointer], ['connect', 'Connect (C)', Cable]] as const).map(([type, label, Icon]) => (
        <button key={type} type="button" title={label} aria-label={label} aria-pressed={tool.type === type} className={item(tool.type === type)} onClick={() => onTool({ type })}><Icon className="h-[18px] w-[18px]" /></button>
      ))}
      <hr className="my-0.5" />
      {(['decision', 'input', 'knowledge', 'source', 'note'] as const).map((kind) => (
        <button key={kind} type="button" draggable title={`Create ${KIND_LABEL[kind].toLowerCase()}`} aria-label={`Create ${KIND_LABEL[kind].toLowerCase()}`} data-testid={`create-${kind}`} aria-pressed={tool.type === 'create' && tool.kind === kind}
          className={cn(item(tool.type === 'create' && tool.kind === kind), 'cursor-grab')} onClick={() => onTool({ type: 'create', kind })}
          onDragStart={(e) => { e.dataTransfer.setData('application/x-dmn', kind); e.dataTransfer.effectAllowed = 'copy'; }}>
          <ShapeIcon kind={kind} className="h-6 w-6" />
        </button>
      ))}
    </div>
  );
}

function Find({ nodes, onPick, onClose }: { nodes: GraphNode[]; onPick: (n: GraphNode) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const found = nodes.filter((n) => n.name.toLowerCase().includes(text.toLowerCase())).slice(0, 8);
  return (
    <div className="absolute right-3 top-3 w-72 overflow-hidden rounded-lg border bg-popover shadow-raised">
      <input autoFocus value={text} placeholder="Find an element" aria-label="Find an element" className="h-9 w-full border-b bg-transparent px-3 text-sm outline-none" onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') onClose(); if (e.key === 'Enter' && found[0]) onPick(found[0]); }} onBlur={() => setTimeout(onClose, 150)} />
      {found.map((n) => <button key={n.id} type="button" onMouseDown={(e) => { e.preventDefault(); onPick(n); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-muted"><ShapeIcon kind={n.kind} className="h-4 w-4" /><span className="truncate">{n.name}</span></button>)}
      {!found.length && <p className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground"><Square className="h-3 w-3" />Nothing by that name</p>}
    </div>
  );
}

/** The decision requirements diagram, as DMN draws it. */
export const Diagram = memo(function Diagram(props: DiagramProps) {
  return <ReactFlowProvider><Canvas {...props} /></ReactFlowProvider>;
});
