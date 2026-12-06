import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { FileUp, LayoutTemplate, Plus } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, PageContainer, PageHeader, formatDate } from '@/components/app/page';
import { useAuth } from '@/lib/auth/AuthContext';
import { apiErrorDetails, apiErrorMessage, useApiMutation, useApiQuery } from '@/lib/services/api';
import { DECISION_USES } from '@repo/dmn';
import { USE_LABEL } from './modeler/Properties';
import type { DecisionRow } from './types';

interface Template { id: string; name: string; category: string; description: string; decisions: number; tables: number }

/** Decision models: the rules the institution decides with, edited as tables and published as versions. */
export default function DecisionsPage() {
  const navigate = useNavigate();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('decisions:manage');
  const { data: rows = [], isLoading } = useApiQuery<DecisionRow[]>(['decisions', 'list'], '/decisions');
  const [gallery, setGallery] = useState(false);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [use_, setUse] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const file = useRef<HTMLInputElement>(null);
  const { data: templates = [] } = useApiQuery<Template[]>(['decisions', 'templates'], '/decisions/templates', { enabled: gallery });
  const create = useApiMutation<{ name: string; use?: string }, { key: string }>(({ axios, url }, body) => axios.post(url('/decisions'), body), [['decisions']]);
  const use = useApiMutation<string, { key: string }>(({ axios, url }, id) => axios.post(url(`/decisions/templates/${id}/use`)), [['decisions']]);
  const importing = useApiMutation<string, { key: string; warnings: string[] }>(({ axios, url }, xml) => axios.post(url('/decisions/import'), { xml }), [['decisions']]);
  const open = async (run: () => Promise<{ key: string }>) => { try { const { key } = await run(); navigate(`/app/decisions/${key}`); } catch (e) { toast.error(apiErrorMessage(e)); } };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setImportErrors([]);
    try {
      const result = await importing.mutateAsync(await f.text());
      if (result.warnings.length) toast.warning(`Imported, with ${result.warnings.length} remark(s)`, { description: result.warnings.slice(0, 4).join('\n') });
      navigate(`/app/decisions/${result.key}`);
    } catch (e) { setImportErrors(apiErrorDetails(e).length ? apiErrorDetails(e) : [apiErrorMessage(e)]); }
    if (file.current) file.current.value = '';
  };

  return (
    <PageContainer>
      <PageHeader
        title="Decisions"
        description="The rules you decide with: decision tables (DMN), checked for gaps and conflicts, published as versions that never change"
        actions={canManage && (
          <>
            <input ref={file} type="file" accept=".dmn,.xml,application/xml" className="hidden" data-testid="dmn-file" onChange={(e) => void onFile(e.target.files?.[0])} />
            <Button variant="outline" onClick={() => file.current?.click()}><FileUp className="mr-2 h-4 w-4" />Import DMN</Button>
            <Button variant="outline" onClick={() => setGallery(true)}><LayoutTemplate className="mr-2 h-4 w-4" />New from template</Button>
            <Button onClick={() => { setName(''); setNaming(true); }}><Plus className="mr-2 h-4 w-4" />New decision</Button>
          </>
        )}
      />
      {importErrors.length > 0 && <Alert variant="destructive"><AlertTitle>The file could not be imported</AlertTitle><AlertDescription><ul className="list-disc pl-5">{importErrors.map((e) => <li key={e}>{e}</li>)}</ul></AlertDescription></Alert>}

      {!isLoading && rows.length === 0 ? <EmptyState art="workflows" title="No decisions yet">Start from a template: underwriting, customer risk or card disputes.</EmptyState> : (
        <div className="overflow-hidden rounded-xl border bg-card shadow-card">
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Published</TableHead><TableHead>Used for</TableHead><TableHead>Contents</TableHead><TableHead className="text-right">Decisions taken</TableHead><TableHead>Updated</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.key} className="cursor-pointer" data-testid="decision-row" data-key={r.key} onClick={() => navigate(`/app/decisions/${r.key}`)}>
                  <TableCell>
                    <div className="font-medium">{r.name}</div>
                    <div className="line-clamp-1 max-w-xl text-xs text-muted-foreground">{r.description || r.key}</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">{r.activeVersion ? <Badge>v{r.activeVersion}</Badge> : <Badge variant="secondary">Draft</Badge>}{r.review && <Badge variant="outline" className="border-warning/50 bg-warning/10" data-testid="row-review" title={`Submitted by ${r.review.submittedBy}`}>Waiting for approval</Badge>}{r.activeVersion && r.changed && !r.review ? <span className="text-xs text-muted-foreground">draft has changes</span> : null}</div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{r.use ? USE_LABEL[r.use as keyof typeof USE_LABEL]?.replace(/ \(.*/, '') : <span className="text-muted-foreground">not said</span>}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{r.decisions} decision{r.decisions === 1 ? '' : 's'} · {r.inputs} input{r.inputs === 1 ? '' : 's'} · {r.tests} example{r.tests === 1 ? '' : 's'}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.evaluations}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{formatDate(r.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={gallery} onOpenChange={setGallery}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>Start from a template</DialogTitle><DialogDescription>Created as drafts: adapt the tables, then submit them for approval.</DialogDescription></DialogHeader>
          <div className="grid gap-4 md:grid-cols-3">
            {templates.map((t) => (
              <Card key={t.id} className="flex flex-col" data-testid="decision-template" data-template={t.id}>
                <CardHeader className="pb-2"><Badge variant="secondary" className="w-fit">{t.category}</Badge><CardTitle className="text-base">{t.name}</CardTitle></CardHeader>
                <CardContent className="flex flex-1 flex-col justify-between gap-4">
                  <p className="text-sm text-muted-foreground">{t.description} <span className="whitespace-nowrap">{t.decisions} decisions, {t.tables} tables.</span></p>
                  <Button size="sm" disabled={use.isPending} onClick={() => void open(() => use.mutateAsync(t.id))}>Use template</Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={naming} onOpenChange={setNaming}>
        <DialogContent>
          <DialogHeader><DialogTitle>New decision</DialogTitle><DialogDescription>What will it decide? For example “Fee waiver” or “Overdraft limit”.</DialogDescription></DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) void open(() => create.mutateAsync({ name, use: use_ || undefined })); }} className="space-y-4">
            <Input autoFocus value={name} aria-label="Name" onChange={(e) => setName(e.target.value)} />
            <select value={use_} aria-label="Used for" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" onChange={(e) => setUse(e.target.value)}><option value="">What is it used for? (the law it follows depends on it)</option>{DECISION_USES.map((u) => <option key={u} value={u}>{USE_LABEL[u]}</option>)}</select>
            <DialogFooter><Button type="submit" disabled={!name.trim() || create.isPending}>Create</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
