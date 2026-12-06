import { useState } from 'react';
import { toast } from 'sonner';
import { CheckCircle2, Clock, Loader2, ShieldCheck, Undo2, XCircle } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { formatDate } from '@/components/app/page';
import { apiErrorDetails, apiErrorMessage, useApiMutation, useApiQuery } from '@/lib/services/api';
import type { PendingReview, Review } from '../types';
import { USE_LABEL } from './Properties';

/** What waits for a second person: what changed, what it would have changed, and the decision about it. */
export function ReviewPanel({ modelKey, onSelect, onDecided }: { modelKey: string; onSelect: (id: string) => void; onDecided: () => void }) {
  const { data, isLoading } = useApiQuery<PendingReview>(['decisions', 'review', modelKey], `/decisions/${modelKey}/review`);
  const { data: history = [] } = useApiQuery<Review[]>(['decisions', 'reviews', modelKey], `/decisions/${modelKey}/reviews`);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string[]>([]);
  const approve = useApiMutation<{ checksum: string; reason: string }, { version: number }>(({ axios, url }, b) => axios.post(url(`/decisions/${modelKey}/review/approve`), b), [['decisions']]);
  const reject = useApiMutation<string>(({ axios, url }, r) => axios.post(url(`/decisions/${modelKey}/review/reject`), { reason: r }), [['decisions']]);
  const withdraw = useApiMutation<void>(({ axios, url }) => axios.post(url(`/decisions/${modelKey}/review/withdraw`)), [['decisions']]);
  const act = async (run: () => Promise<unknown>, message: string) => {
    setError([]);
    try { await run(); toast.success(message); setReason(''); onDecided(); } catch (e) { setError([apiErrorMessage(e), ...apiErrorDetails(e)]); }
  };
  if (isLoading) return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />;
  const review = data?.review;
  const past = history.filter((h) => h.status !== 'pending');
  return (
    <div className="space-y-5" data-testid="review-panel">
      {!review ? <p className="text-xs leading-5 text-muted-foreground">Nothing waits for approval. A decision is published by two people: one submits the draft, another, who did not edit it, approves exactly that.</p> : (
        <>
          <section className="space-y-1.5">
            <p className="flex items-center gap-2 text-[13px] font-semibold"><Clock className="h-4 w-4 text-warning" />Waiting for approval</p>
            <p className="text-xs text-muted-foreground">{review.submittedBy}, {formatDate(review.createdAt)}{review.baseVersion ? `, replaces version ${review.baseVersion}` : ', the first version'}</p>
            {review.note && <p className="text-[13px]">“{review.note}”</p>}
          </section>
          <section>
            <h4 className="mb-1.5 text-[13px] font-semibold">What changes <span className="font-normal text-muted-foreground">· {data!.changes.length}</span></h4>
            <ul className="max-h-72 space-y-1.5 overflow-y-auto" data-testid="review-changes">
              {data!.changes.map((c, i) => (
                <li key={i} className="rounded-md border bg-card p-2 text-xs" data-testid="review-change">
                  <button type="button" className="text-left font-medium hover:underline" onClick={() => onSelect(c.id)}>{c.element}</button>
                  <span className="text-muted-foreground">{c.where ? `, ${c.where}` : ''}{c.kind === 'changed' ? '' : ` ${c.kind}`}</span>
                  {c.before !== undefined && <p className="mt-1 break-words rounded bg-destructive/10 px-1.5 py-0.5 font-mono text-[11px] line-through decoration-destructive/40">{c.before}</p>}
                  {c.after !== undefined && <p className="mt-1 break-words rounded bg-success/10 px-1.5 py-0.5 font-mono text-[11px]">{c.after}</p>}
                </li>
              ))}
            </ul>
          </section>
          <section className="rounded-lg border bg-muted/30 p-3 text-xs" data-testid="review-impact">
            <h4 className="mb-1 text-[13px] font-semibold">What it would have changed</h4>
            {data!.impact.sample === 0 ? <p className="text-muted-foreground">No decisions recorded yet.</p> : (
              <>
                <p><b className="tabular-nums">{data!.impact.different}</b> of the last {data!.impact.sample} decisions would have come out differently{data!.impact.failing ? <>, <b className="tabular-nums">{data!.impact.failing}</b> could not have been taken</> : null}.</p>
                {Object.entries(data!.impact.byDecision).map(([name, n]) => <p key={name} className="text-muted-foreground">{name}: {n}</p>)}
              </>
            )}
          </section>
          <section className="space-y-1 text-xs">
            <h4 className="text-[13px] font-semibold">Checks</h4>
            <p>{review.report.use ? USE_LABEL[review.report.use as keyof typeof USE_LABEL] : 'No use declared'} · {review.report.tests ?? 0} examples passed</p>
            {review.report.permittedUses?.map((p) => <p key={p} className="flex gap-1.5 text-warning"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />{p}</p>)}
            {review.report.acceptedGaps?.map((g) => <p key={g.table} className="text-muted-foreground">Accepted gap in {g.table}: {g.reason}</p>)}
          </section>
          {error.length > 0 && <Alert variant="destructive" data-testid="review-error"><AlertDescription>{error.map((e) => <p key={e}>{e}</p>)}</AlertDescription></Alert>}
          {review.canApprove ? (
            <section className="space-y-2">
              <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason" placeholder="Reason (needed to reject)" />
              <div className="flex gap-2">
                <Button size="sm" disabled={approve.isPending} data-testid="approve-decision" onClick={() => void act(() => approve.mutateAsync({ checksum: review.checksum, reason }), 'Published')}>{approve.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />}Approve and publish</Button>
                <Button size="sm" variant="outline" disabled={!reason.trim() || reject.isPending} data-testid="reject-decision" onClick={() => void act(() => reject.mutateAsync(reason), 'Rejected')}><XCircle className="mr-1.5 h-3.5 w-3.5" />Reject</Button>
              </div>
            </section>
          ) : <p className="text-xs text-muted-foreground" data-testid="review-obstacle">{review.obstacle}</p>}
          {review.canWithdraw && <Button size="sm" variant="outline" data-testid="withdraw-decision" onClick={() => void act(() => withdraw.mutateAsync(), 'Withdrawn')}><Undo2 className="mr-1.5 h-3.5 w-3.5" />Withdraw</Button>}
        </>
      )}
      {past.length > 0 && (
        <section>
          <h4 className="mb-1.5 text-[13px] font-semibold">Before</h4>
          <ul className="space-y-1.5">{past.slice(0, 10).map((h) => <li key={h.id} className="text-xs"><Badge variant={h.status === 'approved' ? 'default' : 'secondary'}>{h.status}</Badge> <span className="text-muted-foreground">{h.submittedBy}{h.decidedBy && h.status !== 'withdrawn' ? ` → ${h.decidedBy}` : ''}, {formatDate(h.decidedAt ?? h.createdAt)}</span>{h.decisionReason && <span className="block text-muted-foreground">“{h.decisionReason}”</span>}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
