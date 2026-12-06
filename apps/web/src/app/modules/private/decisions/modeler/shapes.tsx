import type { GraphNodeKind } from '@repo/dmn';
import { cn } from '@/lib/utils';

/** The shapes of the DMN notation, drawn to the size of their box. */
export function ShapeOutline({ kind, width: w, height: h, selected, className }: { kind: GraphNodeKind; width: number; height: number; selected?: boolean; className?: string }) {
  const common = { className: cn('fill-card stroke-foreground/70', selected && 'stroke-primary', className), strokeWidth: selected ? 2 : 1.5, vectorEffect: 'non-scaling-stroke' as const };
  return (
    <svg width={w} height={h} className="absolute inset-0 overflow-visible" aria-hidden>
      {kind === 'decision' && <rect x={0.75} y={0.75} width={w - 1.5} height={h - 1.5} {...common} />}
      {kind === 'input' && <rect x={0.75} y={0.75} width={w - 1.5} height={h - 1.5} rx={h / 2} {...common} />}
      {kind === 'knowledge' && <path d={`M14 .75H${w - 0.75}V${h - 14}L${w - 14} ${h - 0.75}H.75V14Z`} {...common} />}
      {kind === 'source' && <path d={`M.75 .75H${w - 0.75}V${h - 9}C${w * 0.75} ${h - 22} ${w * 0.6} ${h - 22} ${w / 2} ${h - 9}S${w * 0.2} ${h + 3} .75 ${h - 9}Z`} {...common} />}
      {kind === 'note' && <><rect x={0} y={0} width={w} height={h} className="fill-transparent stroke-none" /><path d={`M18 .75H.75V${h - 0.75}H18`} {...common} className={cn('fill-none stroke-foreground/70', selected && 'stroke-primary')} /></>}
    </svg>
  );
}

/** The same shapes, small: for the palette and lists. */
export function ShapeIcon({ kind, className }: { kind: GraphNodeKind; className?: string }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  return (
    <svg viewBox="0 0 24 24" className={cn('h-5 w-5', className)} aria-hidden>
      {kind === 'decision' && <rect x="2.5" y="5" width="19" height="14" {...p} />}
      {kind === 'input' && <rect x="2.5" y="6.5" width="19" height="11" rx="5.5" {...p} />}
      {kind === 'knowledge' && <path d="M6 5.5h15.5v9.5l-3.5 3.5H2.5V9z" {...p} />}
      {kind === 'source' && <path d="M2.5 5.5h19v11c-5-4-5.5-3-9.5-.8s-6 3-9.5.8z" {...p} />}
      {kind === 'note' && <path d="M9 4.5H4v15h5M9 9.500h9M9 14.500h6" {...p} />}
    </svg>
  );
}

export const KIND_LABEL: Record<GraphNodeKind, string> = { decision: 'Decision', input: 'Input data', knowledge: 'Business knowledge model', source: 'Knowledge source', note: 'Text annotation' };
