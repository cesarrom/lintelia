import { Download, Eye, MoreVertical, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { formatDate } from '@/components/app/page';
import { useAxios } from '@/lib/services/axios';
import { apiErrorMessage } from '@/lib/services/api';
import type { VersionRow } from '../types';

const API_BASE_URL = import.meta.env.VITE_FILES_API_BASE_URL as string;

export function useDmnDownload() {
  const { axios } = useAxios();
  return async (key: string, version?: number) => {
    try {
      const { data } = await axios.get(`${API_BASE_URL}/decisions/${key}/dmn${version ? `?version=${version}` : ''}`, { responseType: 'text' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([data], { type: 'application/xml' }));
      link.download = `${key}${version ? `-v${version}` : ''}.dmn`;
      link.click();
    } catch (e) { toast.error(apiErrorMessage(e)); }
  };
}

/** Published versions: never changed, and still used by the cases pinned to them. */
export function VersionsPanel({ modelKey, versions, viewing, onView, onRestore, canManage }: {
  modelKey: string; versions: VersionRow[]; viewing: number | null; onView: (version: number | null) => void; onRestore: (version: number) => void; canManage: boolean;
}) {
  const download = useDmnDownload();
  if (!versions.length) return <p className="text-xs leading-5 text-muted-foreground">Not published yet. A second person approves what is submitted; it becomes version 1, and cases that start then keep it, whatever is published later.</p>;
  return (
    <ul className="space-y-2" data-testid="versions">
      {versions.map((v) => (
        <li key={v.version} className={`rounded-xl border p-3 ${viewing === v.version ? 'border-primary bg-primary/5' : 'bg-card'}`} data-testid="version" data-version={v.version}>
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-semibold">Version {v.version}</span>
            {v.status === 'active' ? <Badge>New cases</Badge> : <Badge variant="secondary">Retired</Badge>}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="ml-auto h-7 w-7" aria-label={`Version ${v.version} actions`}><MoreVertical className="h-3.5 w-3.5" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => onView(viewing === v.version ? null : v.version)}><Eye className="mr-2 h-3.5 w-3.5" />{viewing === v.version ? 'Back to the draft' : 'View'}</DropdownMenuItem>
                {canManage && <DropdownMenuItem onClick={() => onRestore(v.version)}><RotateCcw className="mr-2 h-3.5 w-3.5" />Copy to the draft</DropdownMenuItem>}
                <DropdownMenuItem onClick={() => void download(modelKey, v.version)}><Download className="mr-2 h-3.5 w-3.5" />Download DMN</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <p className="text-xs text-muted-foreground">{formatDate(v.publishedAt)} by {v.publishedBy}{v.approvedBy && <>, approved by {v.approvedBy}</>}</p>
          {v.note && <p className="mt-1 text-xs">“{v.note}”</p>}
          <p className="mt-1.5 flex flex-wrap gap-x-3 text-[11.5px] text-muted-foreground">
            <span><b className="tabular-nums text-foreground">{v.openCases}</b> open case{v.openCases === 1 ? '' : 's'}</span>
            <span><b className="tabular-nums text-foreground">{v.evaluations}</b> decision{v.evaluations === 1 ? '' : 's'}</span>
            {!!v.report.tests && <span>{v.report.tests} example{v.report.tests === 1 ? '' : 's'} passed</span>}
          </p>
          <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground/80" title={`SHA-256 ${v.checksum}`}>sha256 {v.checksum.slice(0, 16)}…</p>
        </li>
      ))}
    </ul>
  );
}
