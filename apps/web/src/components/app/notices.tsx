import { useState } from 'react';
import { MailWarning, Printer } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDate } from './page';

export interface Notice { id: string; title: string; body: string; issuedAt: string; dueAt?: string | null; delivery?: 'email' | 'post' }

const print = (n: Notice) => {
  const w = window.open('', '_blank', 'width=800,height=900');
  if (!w) return;
  w.document.title = n.title;
  const pre = w.document.createElement('pre');
  pre.textContent = n.body;
  pre.style.cssText = 'white-space:pre-wrap;font:14px/1.5 Georgia,serif;max-width:42rem;margin:2rem auto';
  w.document.body.append(pre);
  w.print();
};

/** Legal notices of a case: what the client was told, as it was told. `staff`: with its deadline and how it reached them. */
export function Notices({ notices, staff = false }: { notices: Notice[]; staff?: boolean }) {
  const [open, setOpen] = useState<string | null>(staff ? null : notices[0]?.id ?? null);
  if (!notices.length) return null;
  return (
    <Card data-testid="notices">
      <CardHeader><CardTitle className="flex items-center gap-2 text-base"><MailWarning className="h-4 w-4" />Notices</CardTitle>{staff && <CardDescription>What the law asks the institution to tell the client, as it was told</CardDescription>}</CardHeader>
      <CardContent className="space-y-3">
        {notices.map((n) => (
          <div key={n.id} className="rounded-lg border p-3" data-testid="notice">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="text-left text-sm font-medium hover:underline" onClick={() => setOpen(open === n.id ? null : n.id)} aria-expanded={open === n.id}>{n.title}</button>
              <span className="text-xs text-muted-foreground">{formatDate(n.issuedAt)}</span>
              {staff && n.dueAt && <span className="text-xs text-muted-foreground">due {formatDate(n.dueAt)}</span>}
              {staff && new Date(n.issuedAt) > new Date(n.dueAt ?? n.issuedAt) && <Badge variant="destructive">Late</Badge>}
              {staff && n.delivery === 'post' && <Badge variant="outline">To be posted</Badge>}
              <Button size="sm" variant="ghost" className="ml-auto h-7" onClick={() => print(n)}><Printer className="mr-1.5 h-3.5 w-3.5" />Print</Button>
            </div>
            {open === n.id && <pre className="mt-3 whitespace-pre-wrap break-words font-sans text-[13.5px] leading-6">{n.body}</pre>}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
