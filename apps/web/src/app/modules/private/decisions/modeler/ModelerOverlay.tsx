import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiErrorMessage, useApiQuery } from '@/lib/services/api';
import type { DecisionDetail } from '../types';
import { Modeler } from './Modeler';

/** The modeler over the workflow editor: the decision a step takes, edited without leaving the workflow. */
export function ModelerOverlay({ modelKey, onClose }: { modelKey: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data, error } = useApiQuery<DecisionDetail>(['decisions', 'detail', modelKey], `/decisions/${modelKey}`, { refetchOnWindowFocus: false });
  useEffect(() => {
    // Keys here are for the modeler: the workflow underneath must not delete its selected step.
    const keep = (e: KeyboardEvent) => { if (['Delete', 'Backspace'].includes(e.key) && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) e.stopPropagation(); };
    document.body.addEventListener('keydown', keep);
    return () => document.body.removeEventListener('keydown', keep);
  }, []);
  const close = () => { void queryClient.invalidateQueries({ queryKey: ['decisions'] }); onClose(); };
  return <>{createPortal(
    // Radix dialogs underneath keep the focus to themselves: this layer is pointer-enabled on its own.
    <div className="pointer-events-auto fixed inset-0 z-[45] bg-background" data-testid="modeler-overlay" role="dialog" aria-label="Decision modeler" onPointerDown={(e) => e.stopPropagation()}>
      {data ? <Modeler key={modelKey} detail={data} onClose={close} /> : error ? <div className="space-y-3 p-8 text-sm"><p>{apiErrorMessage(error)}</p><Button variant="outline" onClick={onClose}>Back to the workflow</Button></div> : <Loader2 className="m-8 h-5 w-5 animate-spin text-muted-foreground" />}
    </div>,
    document.body,
  )}</>;
}
