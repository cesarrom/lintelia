import { useState } from 'react';
import { toast } from 'sonner';
import { KeyRound, RefreshCw } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { apiErrorMessage, useApiMutation, useApiQuery } from '@/lib/services/api';

interface Encryption {
  algorithm: string; keyManagement: string; region: string; wrappingKey: { arn: string; state: string }; activeVersion: number;
  versions: Array<{ version: number; status: 'active' | 'retired'; createdAt: string; createdBy: string | null }>;
  sealed: Array<{ table: string; columns: string[] }>;
}
const humanize = (s: string) => s.replace(/^sys_/, '').replace(/_/g, ' ');

/** How the institution's data is encrypted, and a new key when its policy asks for one (security:manage). */
export function EncryptionCard() {
  const { data } = useApiQuery<Encryption>(['security', 'encryption'], '/security/encryption');
  const rotate = useApiMutation<void>(({ axios, url }) => axios.post(url('/security/encryption/rotate')), [['security', 'encryption']]);
  const [details, setDetails] = useState(false);
  const confirm = () => rotate.mutateAsync().then(() => toast.success('New key in use'), (e) => toast.error(apiErrorMessage(e)));
  return (
    <Card data-testid="encryption-settings">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><KeyRound className="h-5 w-5" />Encryption</CardTitle>
        <CardDescription>Cases, decisions, documents and forms are encrypted with a key only your institution has, before they are stored. Nobody with access to the database, a backup or the workflow engine's log can read them without it.</CardDescription>
      </CardHeader>
      {data && (
        <CardContent className="space-y-4 text-sm">
          <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted-foreground">Algorithm</dt><dd>{data.algorithm}</dd>
            <dt className="text-muted-foreground">Your key</dt><dd className="break-all font-mono text-xs" data-testid="wrapping-key">{data.wrappingKey.arn} <Badge variant={data.wrappingKey.state === 'Enabled' ? 'secondary' : 'destructive'}>{data.wrappingKey.state}</Badge></dd>
            <dt className="text-muted-foreground">Version in use</dt><dd data-testid="key-version">{data.activeVersion}, since {new Date(data.versions.find((v) => v.version === data.activeVersion)!.createdAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}</dd>
            <dt className="text-muted-foreground">Encrypted</dt><dd>{data.sealed.reduce((n, t) => n + t.columns.length, 0)} kinds of data in {data.sealed.length} tables, every file, and the log of running workflows <button type="button" className="underline" onClick={() => setDetails(!details)}>{details ? 'Hide' : 'Which'}</button></dd>
          </dl>
          {details && <ul className="grid gap-1 rounded-md border p-3 text-xs sm:grid-cols-2">{data.sealed.map((t) => <li key={t.table}><span className="font-medium">{humanize(t.table)}</span>: {t.columns.map(humanize).join(', ')}</li>)}</ul>}
          <AlertDialog>
            <AlertDialogTrigger asChild><Button variant="outline" disabled={rotate.isPending}><RefreshCw className="mr-2 h-4 w-4" />Rotate the key</Button></AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Use a new key?</AlertDialogTitle>
                <AlertDialogDescription>What is written from now on is encrypted with it. What was written before keeps opening with its own version, until it is encrypted again.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={confirm}>Rotate the key</AlertDialogAction></AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
      )}
    </Card>
  );
}
