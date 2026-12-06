import { useState } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, CheckCircle2, ChevronRight, Loader2, RotateCcw, Table2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDate, humanize } from '@/components/app/page';
import { useAuth } from '@/lib/auth/AuthContext';
import { apiErrorMessage, useApiMutation, useApiQuery } from '@/lib/services/api';
import { show, type EvaluationRow } from '../decisions/types';

interface CaseDecisionsData { pins: Record<string, { version: number; checksum: string; via: string }>; decisions: EvaluationRow[] }

/** Decisions the case took with decision models: the version, what they were taken on, the rules that applied; take them again to check. */
export function CaseDecisions({ caseId }: { caseId: string }) {
  const { hasPermission } = useAuth();
  const { data } = useApiQuery<CaseDecisionsData>(['cases', 'rules', caseId], `/decision-evaluations/cases/${caseId}`);
  const [open, setOpen] = useState<string | null>(null);
  const [replayed, setReplayed] = useState<{ identical: boolean; count: number } | null>(null);
  const replay = useApiMutation<void, { identical: boolean; replays: unknown[] }>(({ axios, url }) => axios.post(url(`/decision-evaluations/cases/${caseId}/replay`)), [['cases', 'timeline', caseId]]);
  if (!data?.decisions.length) return null;
  const onReplay = async () => {
    try { const r = await replay.mutateAsync(); setReplayed({ identical: r.identical, count: r.replays.length }); } catch (e) { toast.error(apiErrorMessage(e)); }
  };
  return (
    <Card data-testid="case-rules">
      <CardHeader className="flex-row items-start justify-between gap-4 space-y-0 pb-3">
        <div>
          <CardTitle>Decisions by rules</CardTitle>
          <CardDescription>Taken with the version of the rules the case started with</CardDescription>
        </div>
        <Button size="sm" variant="outline" onClick={() => void onReplay()} disabled={replay.isPending} data-testid="replay-decisions">{replay.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="mr-1.5 h-3.5 w-3.5" />}Take again</Button>
      </CardHeader>
      <CardContent className="space-y-2.5">
        {replayed && (
          <p className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${replayed.identical ? 'border-success/40 bg-success/10' : 'border-destructive/40 bg-destructive/10 text-destructive'}`} data-testid="replay-result" data-identical={replayed.identical}>
            {replayed.identical ? <CheckCircle2 className="h-4 w-4 text-success" /> : <AlertTriangle className="h-4 w-4" />}
            {replayed.identical ? `Taken again with the same version: ${replayed.count === 1 ? 'the same result' : `${replayed.count} decisions, the same results`}.` : 'Some decisions gave another result: tell your administrator.'}
          </p>
        )}
        {data.decisions.map((d) => (
          <div key={d.id} className="rounded-xl border" data-testid="rule-decision" data-step={d.step}>
            <button type="button" className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left" onClick={() => setOpen(open === d.id ? null : d.id)} aria-expanded={open === d.id}>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><Table2 className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">{d.model.name} <Badge variant="secondary">v{d.model.version}</Badge><span className="text-xs font-normal text-muted-foreground">{humanize(d.step)} · {formatDate(d.createdAt)}</span></span>
                <span className="line-clamp-1 text-xs text-muted-foreground">{d.error ? d.error.message : Object.entries(d.results ?? {}).map(([k, v]) => `${k}: ${show(v)}`).join(' · ')}</span>
              </span>
              <ChevronRight className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open === d.id ? 'rotate-90' : ''}`} />
            </button>
            {open === d.id && (
              <div className="space-y-4 border-t bg-muted/15 px-4 py-3.5 text-xs">
                {d.error && <p className="flex items-center gap-2 text-destructive"><AlertTriangle className="h-3.5 w-3.5" />{d.error.message}</p>}
                <div className="grid gap-4 md:grid-cols-2">
                  <section>
                    <h4 className="mb-1.5 font-semibold">Taken on</h4>
                    <dl className="space-y-1">{Object.entries(d.inputs).map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-muted-foreground">{k}</dt><dd className="text-right font-mono text-[11.5px]">{show(v)}</dd></div>)}</dl>
                  </section>
                  <section>
                    <h4 className="mb-1.5 font-semibold">Step by step</h4>
                    <ol className="space-y-1.5">
                      {d.trace.map((t) => (
                        <li key={t.id}>
                          <div className="flex justify-between gap-3"><span>{t.decision}</span><span className="text-right font-mono text-[11.5px]">{show(t.result)}</span></div>
                          {t.tables.map((x, i) => <p key={i} className="text-[11px] text-muted-foreground">{x.matched.length ? `rule${x.matched.length === 1 ? '' : 's'} ${x.matched.map((m) => m.rule + (m.annotation ? ` (${m.annotation})` : '')).join(', ')}` : x.defaulted ? 'default result' : 'no rule applied'}</p>)}
                        </li>
                      ))}
                    </ol>
                  </section>
                </div>
                <p className="flex flex-wrap items-center gap-x-3 border-t pt-2.5 text-[10.5px] text-muted-foreground">
                  {hasPermission('decisions:read') && <Link className="underline-offset-2 hover:underline" to={`/app/decisions/${d.model.key}`}>Open the model</Link>}
                  <span className="font-mono" title={d.checksum}>rules sha256 {d.checksum.slice(0, 12)}…</span><span className="font-mono" title={d.resultHash}>result sha256 {d.resultHash.slice(0, 12)}…</span>
                </p>
              </div>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
