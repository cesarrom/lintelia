import { env } from '../constants';

/** The Expo push service (what apps made with Expo receive notifications through): send, then ask for receipts. */
export interface PushMessage { to: string; title: string; body: string; data: Record<string, string>; sound?: 'default'; channelId?: string }
export type PushTicket = { status: 'ok'; id: string } | { status: 'error'; message: string; details?: { error?: string } };
export type PushReceipt = { status: 'ok' } | { status: 'error'; message: string; details?: { error?: string } };

async function call<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(new URL(path, env.PUSH_URL), {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(env.PUSH_ACCESS_TOKEN ? { Authorization: `Bearer ${env.PUSH_ACCESS_TOKEN}` } : {}) }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  // Nothing of what was sent is in the error: it ends in logs.
  if (!response.ok) throw new Error(`The push service answered ${response.status}`);
  return (await response.json() as { data: T }).data;
}

export const expoPush = {
  send: (messages: PushMessage[]) => call<PushTicket[]>('/--/api/v2/push/send', messages),
  receipts: (ids: string[]) => call<Record<string, PushReceipt>>('/--/api/v2/push/getReceipts', { ids }),
};
export const isExpoToken = (token: unknown): token is string => typeof token === 'string' && /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$/.test(token);
