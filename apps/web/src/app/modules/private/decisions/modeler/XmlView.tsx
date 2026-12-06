import { useMemo, useState } from 'react';
import { Check, Copy, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { exportDmn, importDmn, type DecisionModel } from '@repo/dmn';
import { Button } from '@/components/ui/button';

/** The model as a DMN file: what other tools read, and what can be pasted from them. */
export function XmlView({ model, onChange, readOnly }: { model: DecisionModel; onChange: (model: DecisionModel) => void; readOnly: boolean }) {
  const xml = useMemo(() => exportDmn(model), [model]);
  const [edited, setEdited] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const apply = () => {
    try {
      const { model: next, warnings } = importDmn(edited!);
      onChange(next);
      setEdited(null);
      setProblem(null);
      if (warnings.length) toast.warning('Imported with warnings', { description: warnings.join('\n') }); else toast.success('The model is what the file says');
    } catch (e) { setProblem((e as Error).message); }
  };
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-4" data-testid="xml-view">
      <div className="flex items-center gap-2">
        <p className="text-xs text-muted-foreground">DMN 1.3. What other tools have no word for (examples, accepted gaps, conduct rules) is in extension elements.</p>
        <Button size="sm" variant="outline" className="ml-auto h-7" onClick={() => void navigator.clipboard?.writeText(edited ?? xml).then(() => toast.success('Copied'))}><Copy className="mr-1.5 h-3.5 w-3.5" />Copy</Button>
        {!readOnly && edited !== null && <>
          <Button size="sm" variant="outline" className="h-7" onClick={() => { setEdited(null); setProblem(null); }}><RotateCcw className="mr-1.5 h-3.5 w-3.5" />Discard</Button>
          <Button size="sm" className="h-7" onClick={apply} data-testid="apply-xml"><Check className="mr-1.5 h-3.5 w-3.5" />Apply</Button>
        </>}
      </div>
      {problem && <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive" data-testid="xml-error">{problem}</p>}
      <textarea aria-label="DMN XML" spellCheck={false} readOnly={readOnly} value={edited ?? xml} onChange={(e) => setEdited(e.target.value)} className="min-h-0 flex-1 resize-none rounded-md border bg-card p-3 font-mono text-xs leading-5 outline-none focus:ring-2 focus:ring-primary" />
    </div>
  );
}
