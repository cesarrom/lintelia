import { useNavigate, useParams } from 'react-router';
import { useLiveInvalidate, usePollInterval } from '@/lib/live';
import { SlotActions, SlotTabs } from '@/back-office/pages';
import { PendingScreens } from '@/back-office/runtime';
import { DetailLoader } from '@/components/app/loading';
import { toast } from 'sonner';
import { ArrowLeft, Calculator, Download, Flag as FlagIcon, Gavel, Plug } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { KeyValues, PageContainer, StatusBadge, formatDate, formatRelative, humanize } from '@/components/app/page';
import { Avatar } from '@/components/brand/Monogram';
import { Timeline, type AuditEntry } from '@/components/app/timeline';
import { useAuth } from '@/lib/auth/AuthContext';
import { useAxios } from '@/lib/services/axios';
import { apiErrorMessage, useApiQuery } from '@/lib/services/api';
import type { CaseDetail } from './types';
import { FileList } from '@/components/app/files';
import { Notices } from '@/components/app/notices';
import { CaseDecisions } from './CaseDecisions';
import { SignalsCard, StageBar } from './CaseStages';

const FINAL = ['approved', 'rejected', 'completed', 'closed', 'withdrawn', 'failed', 'expired'];

const API_BASE_URL = import.meta.env.VITE_FILES_API_BASE_URL as string;

/** A case: what was submitted, computed values, tasks and decisions, and its audit timeline. */
export default function CasePage() {
  const { caseId } = useParams();
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const { axios } = useAxios();
  const poll = usePollInterval(4000);
  const { data: kase, error, isLoading } = useApiQuery<CaseDetail>(['cases', 'detail', caseId], `/cases/${caseId}`, { refetchInterval: poll });
  const { data: timeline = [] } = useApiQuery<AuditEntry[]>(['cases', 'timeline', caseId], `/cases/${caseId}/timeline`, { refetchInterval: poll });
  // The case moving (steps, tasks, signals, events): fetched again as it happens (docs/plans/17).
  useLiveInvalidate([caseId && `case/${caseId}`], [['cases', 'detail', caseId], ['cases', 'timeline', caseId], ['cases', 'signals', caseId], ['cases', 'rules', caseId], ['backoffice', 'screens']]);

  if (isLoading) return <DetailLoader />;
  if (error || !kase) return <PageContainer><Alert variant="destructive"><AlertDescription>{apiErrorMessage(error) || 'Case not found'}</AlertDescription></Alert></PageContainer>;

  const onExport = async () => {
    try {
      const response = await axios.get(`${API_BASE_URL}/cases/${kase.id}/export`);
      const blob = new Blob([JSON.stringify(response.data, null, 2)], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `case-${kase.reference}.json`;
      link.click();
      toast.success('Evidence pack exported');
    } catch (e) {
      toast.error(apiErrorMessage(e));
    }
  };

  const source = humanize(kase.source.split(':')[0]);
  return (
    <PageContainer>
      <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" onClick={() => navigate('/app/cases')}><ArrowLeft className="h-4 w-4" />Back to cases</Button>

      <div className="overflow-hidden rounded-2xl border bg-card shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-4 p-6">
          <div className="flex min-w-0 items-start gap-4">
            <Avatar name={kase.applicant?.name} email={kase.applicant?.email ?? kase.title} size="lg" className="hidden sm:inline-flex" />
            <div className="min-w-0">
              <p className="font-mono text-xs tracking-wide text-muted-foreground" data-testid="case-reference">{kase.reference}</p>
              <h1 className="mt-1 text-[24px] font-semibold leading-tight tracking-[-0.02em]" data-testid="case-title">{kase.title}</h1>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
                <span data-testid="case-status"><StatusBadge status={kase.status} /></span>
                {kase.outcome && <Badge variant="secondary" data-testid="case-outcome">{humanize(kase.outcome)}</Badge>}
                {kase.riskLevel && <span className="inline-flex items-center gap-1.5 text-muted-foreground">Risk <StatusBadge status={kase.riskLevel} /></span>}
                {kase.flags.map((f) => <Badge key={f} variant="outline" data-testid="case-flag"><FlagIcon className="h-3 w-3 text-warning" />{humanize(f)}</Badge>)}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {/* Buttons the institution added to this page (its back office, docs/plans/16). */}
            <PendingScreens caseId={kase.id} />
            <SlotActions scope="case" context={{ case: kase.id }} />
            {hasPermission('cases:export') && <Button variant="outline" onClick={onExport}><Download className="h-4 w-4" />Export evidence</Button>}
          </div>
        </div>
        <StageBar stages={kase.stages ?? []} current={kase.stage} final={FINAL.includes(kase.status)} />
        <dl className="grid grid-cols-2 gap-px border-t bg-border/60 text-[13px] md:grid-cols-4">
          {[
            ['Workflow', <>{kase.workflow.name} <span className="text-muted-foreground">v{kase.workflow.version}</span></>],
            ['Opened', <span title={formatDate(kase.createdAt)}>{formatRelative(kase.createdAt)} · {source}</span>],
            ['Applicant', kase.applicant ? (kase.applicant.name || kase.applicant.email) : '—'],
            ['Initiated by', kase.initiatedBy.email ?? humanize(kase.initiatedBy.type)],
          ].map(([label, value], i) => (
            <div key={i} className="min-w-0 bg-card px-6 py-3">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 truncate font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <SlotTabs scope="case" context={{ case: kase.id }}>
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
              <CardDescription>
                {kase.workflow.name} v{kase.workflow.version} · opened {formatDate(kase.createdAt)} via {source}
                {kase.initiatedBy.email && <> by {kase.initiatedBy.email}</>}
                {kase.applicant && <> · applicant {kase.applicant.name || kase.applicant.email}</>}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <KeyValues data={kase.data} />
              {kase.calculations.filter((calc) => !calc.decision).map((calc) => (
                <div key={calc.step} className="rounded-xl border border-primary/15 bg-primary-soft/50 p-4">
                  <h3 className="mb-3 flex items-center gap-2 text-[13px] font-semibold"><Calculator className="h-3.5 w-3.5 text-primary" />{calc.name}</h3>
                  <KeyValues data={calc.values} />
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3"><CardTitle>Tasks</CardTitle></CardHeader>
            <CardContent className={kase.tasks.length ? 'px-0 pb-0' : undefined}>
              {kase.tasks.length === 0 ? <p className="text-sm text-muted-foreground">No human tasks (decided automatically).</p> : (
                <Table>
                  <TableHeader>
                    <TableRow><TableHead>Task</TableHead><TableHead>For</TableHead><TableHead>Status</TableHead><TableHead>Decision</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {kase.tasks.map((t) => (
                      <TableRow key={t.id} data-testid="case-task">
                        <TableCell className="font-medium">
                          {t.audience === 'member'
                            ? <button className="text-left decoration-muted-foreground/40 underline-offset-4 hover:text-primary hover:underline" onClick={() => navigate(`/app/tasks/${t.id}`)}>{t.title}</button>
                            : t.title}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{t.audience === 'client' ? 'Client' : t.assignee?.email ?? humanize(t.queue?.role)}</TableCell>
                        <TableCell><StatusBadge status={t.status} /></TableCell>
                        <TableCell className="text-muted-foreground">{t.decision ? `${humanize(t.decision)} (${t.decidedBy})` : '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <CaseDecisions caseId={kase.id} />

          <Notices notices={kase.notices ?? []} staff />

          <SignalsCard caseId={kase.id} active={!FINAL.includes(kase.status)} />

          {(kase.parties?.length ?? 0) > 0 && (
            <Card>
              <CardHeader><CardTitle>Related parties</CardTitle><CardDescription>Co-applicants, guarantors, directors and beneficial owners</CardDescription></CardHeader>
              <CardContent>
                <ul className="divide-y divide-border/60 text-sm" data-testid="case-parties">
                  {kase.parties!.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0" data-testid="case-party" data-status={p.status}>
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={p.name} email={p.email} size="md" />
                        <div className="min-w-0">
                          <p className="font-medium">{p.name ?? p.email} <span className="font-normal text-muted-foreground">· {humanize(p.role)}</span></p>
                          <p className="text-xs text-muted-foreground">{p.email}{p.verification ? ` · identity ${p.verification}` : ''}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={p.status === 'completed' ? 'approved' : p.status === 'declined' ? 'rejected' : 'open'} label={humanize(p.status)} />
                        {p.childCaseId && <Button size="sm" variant="outline" onClick={() => navigate(`/app/cases/${p.childCaseId}`)}>Open</Button>}
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {(kase.files?.length ?? 0) > 0 && (
            <Card>
              <CardHeader><CardTitle>Files</CardTitle><CardDescription>Checked for malware and sanitised before reaching the case</CardDescription></CardHeader>
              <CardContent><FileList files={kase.files!} /></CardContent>
            </Card>
          )}

          {(kase.records?.length ?? 0) > 0 && (
            <Card>
              <CardHeader><CardTitle>Connected systems</CardTitle><CardDescription>Results written by your integrations</CardDescription></CardHeader>
              <CardContent>
                <ul className="divide-y divide-border/60 text-sm" data-testid="case-records">
                  {kase.records!.map((r) => (
                    <li key={r.id} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0" data-testid="case-record" data-type={r.type} data-status={r.status}>
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40 text-muted-foreground"><Plug className="h-4 w-4" /></span>
                        <div className="min-w-0">
                          <p className="font-medium">{humanize(r.type)} <span className="font-normal text-muted-foreground">· {r.connectorId}</span></p>
                          {r.summary && <p className="text-muted-foreground">{r.summary}</p>}
                          <p className="text-xs text-muted-foreground">{formatDate(r.updatedAt)}</p>
                        </div>
                      </div>
                      <StatusBadge status={['sent', 'approved', 'verified', 'completed', 'signed'].includes(r.status) ? 'approved' : ['failed', 'declined', 'rejected'].includes(r.status) ? 'rejected' : 'open'} label={humanize(r.status)} />
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="pb-3"><CardTitle>Decisions</CardTitle></CardHeader>
            <CardContent>
              {kase.decisions.length === 0 ? <p className="text-sm text-muted-foreground">No decisions yet.</p> : (
                <ul className="space-y-2.5 text-sm" data-testid="decisions">
                  {kase.decisions.map((d, i) => (
                    <li key={i} className="flex items-start gap-3 rounded-lg border bg-muted/25 px-3.5 py-2.5">
                      <Gavel className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <p data-testid="decision">
                        <strong className="font-semibold">{humanize(d.decision)}</strong>{d.stage === 'first_approval' && ' (first approval)'} by {d.by} · <span className="text-muted-foreground">{formatDate(d.at)}</span>{d.reason && <> — <span className="text-muted-foreground">“{d.reason}”</span></>}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
        <Card className="lg:sticky lg:top-4">
          <CardHeader className="pb-4"><CardTitle>Timeline</CardTitle><CardDescription>Everything that happened, in order</CardDescription></CardHeader>
          <CardContent><Timeline entries={timeline} /></CardContent>
        </Card>
      </div>
      </SlotTabs>
    </PageContainer>
  );
}
