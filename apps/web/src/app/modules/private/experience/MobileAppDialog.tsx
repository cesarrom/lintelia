import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Download, FileCode2, Loader2, Smartphone } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiErrorDetails, apiErrorMessage } from '@/lib/services/api';
import { useAxios } from '@/lib/services/axios';

const API_BASE_URL = import.meta.env.VITE_FILES_API_BASE_URL as string;

export interface MobileSettings { appName?: string; iosBundleId?: string; androidPackage?: string; scheme?: string; expoProjectId?: string }
interface Preview { version: number; settings: Required<MobileSettings>; pages: number; files: string[]; warnings: string[]; name: string; apiUrl: string }

const FIELDS: Array<{ key: keyof MobileSettings; label: string; hint: string }> = [
  { key: 'appName', label: 'Name under the icon', hint: 'up to 30 characters' },
  { key: 'scheme', label: 'Link scheme', hint: 'mybank://' },
  { key: 'expoProjectId', label: 'Expo project', hint: 'id on expo.dev, for notifications' },
  { key: 'iosBundleId', label: 'iOS bundle identifier', hint: 'com.mybank.app' },
  { key: 'androidPackage', label: 'Android package', hint: 'com.mybank.app' },
];

/** The published client app as a React Native project: what the stores know it by, and the zip to compile. */
export function MobileAppDialog({ open, onOpenChange, settings, onSettings, activeVersion, canManage, canPublish }: {
  open: boolean; onOpenChange: (open: boolean) => void; settings: MobileSettings; onSettings: (settings: MobileSettings) => void; activeVersion: number | null; canManage: boolean; canPublish: boolean;
}) {
  const { axios } = useAxios();
  const [values, setValues] = useState<MobileSettings>(settings);
  const [apiUrl, setApiUrl] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify([values, apiUrl]);
  const body = () => ({ mobile: Object.fromEntries(Object.entries(values).filter(([, v]) => v)), ...(apiUrl.trim() ? { apiUrl: apiUrl.trim() } : {}) });

  useEffect(() => { if (open) setValues(settings); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !activeVersion) return undefined;
    const timer = setTimeout(() => {
      axios.post(`${API_BASE_URL}/client-apps/current/mobile/preview`, body()).then(({ data }) => { setPreview(data); setError(null); }).catch((e) => setError([apiErrorMessage(e), ...apiErrorDetails(e)].join(': ')));
    }, 350);
    return () => clearTimeout(timer);
  }, [open, key, activeVersion]); // eslint-disable-line react-hooks/exhaustive-deps

  const download = async () => {
    setBusy(true);
    try {
      if (canManage) onSettings(body().mobile as MobileSettings);
      const { data, headers } = await axios.post(`${API_BASE_URL}/client-apps/current/mobile/export`, body(), { responseType: 'blob' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(data);
      link.download = /filename="([^"]+)"/.exec(String(headers['content-disposition'] ?? ''))?.[1] ?? preview?.name ?? 'mobile-app.zip';
      link.click();
      toast.success('Project downloaded', { description: 'README.md inside says how to compile and publish it.' });
    } catch (e) { toast.error(apiErrorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto" data-testid="mobile-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Smartphone className="h-5 w-5 text-primary" />Mobile app</DialogTitle>
          <DialogDescription>Your published client app as a React Native project: native screens, ready to compile for iOS and Android and publish in the stores under your name.</DialogDescription>
        </DialogHeader>
        {!activeVersion ? <Alert><AlertDescription>Publish the client app first: the mobile app is made from the published version.</AlertDescription></Alert> : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              {FIELDS.map((f) => (
                <div key={f.key} className="space-y-1">
                  <Label htmlFor={`mobile-${f.key}`}>{f.label}</Label>
                  <Input id={`mobile-${f.key}`} value={values[f.key] ?? ''} placeholder={preview?.settings[f.key] ?? f.hint} disabled={!canManage} onChange={(e) => setValues({ ...values, [f.key]: e.target.value || undefined })} />
                </div>
              ))}
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="mobile-api">API address</Label>
                <Input id="mobile-api" value={apiUrl} placeholder={preview?.apiUrl ?? 'https://api.…'} onChange={(e) => setApiUrl(e.target.value)} />
                <p className="text-xs text-muted-foreground">Where phones reach the platform. Identifiers cannot change once the app is in a store.</p>
              </div>
            </div>
            {error && <Alert variant="destructive"><AlertDescription data-testid="mobile-error">{error}</AlertDescription></Alert>}
            {preview && !error && (
              <div className="rounded-xl border bg-muted/30 p-3.5 text-sm" data-testid="mobile-preview">
                <p className="flex items-center gap-2 font-medium"><FileCode2 className="h-4 w-4 text-primary" />Version {preview.version}: {preview.pages} page{preview.pages === 1 ? '' : 's'}, {preview.files.length} files</p>
                {preview.warnings.length > 0
                  ? <ul className="mt-2 space-y-1 text-xs">{preview.warnings.map((w) => <li key={w} className="flex gap-1.5"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-warning" />{w}</li>)}</ul>
                  : <p className="mt-1 text-xs text-muted-foreground">Every widget of the app has a native counterpart. Pages you publish later appear in the installed app by themselves.</p>}
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button disabled={!activeVersion || !!error || busy || !canPublish} onClick={() => void download()} data-testid="mobile-download">{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}Download project (zip)</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
