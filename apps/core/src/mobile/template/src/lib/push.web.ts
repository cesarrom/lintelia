/**
 * Notifications in the web build: there is no lock screen, so they come from an emulator of the push service when one is
 * given (`EXPO_PUBLIC_PUSH_EMULATOR`, for development and tests) and are shown over the app. Without it: none.
 */
export interface PushSubject { kind: 'message' | 'request'; id: string }
export type Permission = 'granted' | 'denied' | 'undetermined' | 'unavailable';
export const platform = 'web' as const;

const EMULATOR = (process.env.EXPO_PUBLIC_PUSH_EMULATOR ?? '').replace(/\/+$/, '');
const KEY = 'lintelia.push';
const stored = () => globalThis.localStorage?.getItem(KEY) ?? null;

export async function permission(): Promise<Permission> { return !EMULATOR ? 'unavailable' : stored() ? 'granted' : 'undetermined'; }
export async function enable(): Promise<string | null> {
  if (!EMULATOR) return null;
  if (!stored()) {
    const { token: made } = await (await fetch(`${EMULATOR}/__emulator/devices`, { method: 'POST' })).json() as { token: string };
    globalThis.localStorage?.setItem(KEY, made);
    globalThis.dispatchEvent?.(new Event('lintelia.push'));
  }
  return stored();
}
export async function token(): Promise<string | null> { return EMULATOR ? stored() : null; }
export function listen(_handlers: { received(subject: PushSubject): void; opened(subject: PushSubject): void }): () => void { return () => undefined; }

export const banner: null | ((show: (n: { title: string; body: string; subject: PushSubject }) => void) => () => void) = EMULATOR
  ? (show) => {
    let source: EventSource | null = null;
    const connect = () => {
      const current = stored();
      if (!current || source) return;
      source = new EventSource(`${EMULATOR}/__emulator/devices/${encodeURIComponent(current)}/stream`);
      source.addEventListener('notification', (e) => { const n = JSON.parse((e as MessageEvent<string>).data) as { title?: string; body?: string; data?: PushSubject }; if (n.data) show({ title: n.title ?? '', body: n.body ?? '', subject: n.data }); });
    };
    connect();
    globalThis.addEventListener?.('lintelia.push', connect);
    return () => { globalThis.removeEventListener?.('lintelia.push', connect); source?.close(); };
  }
  : null;
