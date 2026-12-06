import { randomBytes, randomUUID } from 'node:crypto';
import { cors } from 'hono/cors';
import { streamSSE } from 'hono/streaming';
import { createFakeService, devPort, jsonState } from '@repo/fake-kit';

/**
 * The Expo push service as apps and servers see it: `POST /--/api/v2/push/send` (messages → tickets) and
 * `POST /--/api/v2/push/getReceipts` (tickets → receipts). Instead of Apple and Google there is an emulator of phones:
 * `POST /__emulator/devices` gives the app a push token, `GET /__emulator/devices/:token/stream` is its lock screen
 * (server-sent events). `POST /__control/uninstall { token }`: the app is gone from the phone; `/__control/outage`.
 */
interface Notification { id: string; to: string; title?: string; body?: string; data?: Record<string, unknown>; at: string }
interface State { devices: Record<string, { installed: boolean; createdAt: string }>; receipts: Record<string, { status: 'ok' } | { status: 'error'; message: string; details: { error: string } }> }

const service = createFakeService({ name: 'expo-push', port: devPort('expo-push', 9414), recordPaths: (p) => p.startsWith('/--/') });
const state = jsonState<State>('expo-push', 'state.json', { devices: {}, receipts: {} });
const inbox = new Map<string, Notification[]>();
const listeners = new Map<string, Set<(n: Notification) => void>>();
let outage = false;
service.onReset(() => { outage = false; });
const save = () => state.set(state.get());

service.app.use('/__emulator/*', cors());

service.app.post('/--/api/v2/push/send', async (c) => {
  if (outage) return c.json({ errors: [{ code: 'INTERNAL_SERVER_ERROR', message: 'Unavailable' }] }, 503);
  const body = await c.req.json<Notification | Notification[]>();
  const messages = Array.isArray(body) ? body : [body];
  if (messages.length > 100) return c.json({ errors: [{ code: 'PUSH_TOO_MANY_NOTIFICATIONS', message: 'At most 100' }] }, 400);
  const data = messages.map((m) => {
    const id = randomUUID();
    const device = state.get().devices[m.to];
    if (!device) return { status: 'error', message: `"${m.to}" is not a registered push notification recipient`, details: { error: 'DeviceNotRegistered' } };
    if (!device.installed) { state.get().receipts[id] = { status: 'error', message: 'The device cannot receive push notifications anymore', details: { error: 'DeviceNotRegistered' } }; save(); return { status: 'ok', id }; }
    const notification = { ...m, id, at: new Date().toISOString() };
    inbox.set(m.to, [...(inbox.get(m.to) ?? []), notification].slice(-50));
    state.get().receipts[id] = { status: 'ok' };
    save();
    for (const tell of listeners.get(m.to) ?? []) tell(notification);
    return { status: 'ok', id };
  });
  return c.json({ data });
});
service.app.post('/--/api/v2/push/getReceipts', async (c) => {
  if (outage) return c.json({ errors: [{ code: 'INTERNAL_SERVER_ERROR', message: 'Unavailable' }] }, 503);
  const { ids = [] } = await c.req.json<{ ids?: string[] }>();
  return c.json({ data: Object.fromEntries(ids.filter((id) => state.get().receipts[id]).map((id) => [id, state.get().receipts[id]])) });
});

service.app.post('/__emulator/devices', (c) => {
  const token = `ExponentPushToken[${randomBytes(16).toString('base64url')}]`;
  state.get().devices[token] = { installed: true, createdAt: new Date().toISOString() };
  save();
  return c.json({ token });
});
service.app.get('/__emulator/devices/:token/messages', (c) => c.json(inbox.get(decodeURIComponent(c.req.param('token'))) ?? []));
service.app.get('/__emulator/devices/:token/stream', (c) => streamSSE(c, async (stream) => {
  const token = decodeURIComponent(c.req.param('token'));
  const tell = (n: Notification) => void stream.writeSSE({ event: 'notification', data: JSON.stringify(n) });
  listeners.set(token, (listeners.get(token) ?? new Set()).add(tell));
  stream.onAbort(() => { listeners.get(token)?.delete(tell); });
  await stream.writeSSE({ event: 'ready', data: '{}' });
  while (!stream.aborted) { await stream.sleep(5000); await stream.writeSSE({ event: 'ping', data: '' }); }
}));
service.app.post('/__control/uninstall', async (c) => {
  const { token } = await c.req.json<{ token: string }>();
  const device = state.get().devices[token];
  if (device) { device.installed = false; save(); }
  return c.json({ uninstalled: !!device });
});
service.app.post('/__control/outage', async (c) => { outage = !!(await c.req.json<{ on?: boolean }>()).on; return c.json({ outage }); });
service.app.get('/__control/messages', (c) => c.json([...inbox.values()].flat()));

service.start();
