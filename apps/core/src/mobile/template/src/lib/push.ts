import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { config } from '../config';

/**
 * Notifications on the phone. They say that there is something, never what: it is read in the app, signed in. The web
 * build has its own (push.web.ts).
 */
export interface PushSubject { kind: 'message' | 'request'; id: string }
export const platform = Platform.OS as 'ios' | 'android';

Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });

export type Permission = 'granted' | 'denied' | 'undetermined' | 'unavailable';
export async function permission(): Promise<Permission> {
  if (!Device.isDevice) return 'unavailable';
  const { status } = await Notifications.getPermissionsAsync();
  return status;
}

/** Ask (once the person wants it), and the token the institution reaches this phone by. */
export async function enable(): Promise<string | null> {
  if (!Device.isDevice) return null;
  if (Platform.OS === 'android') await Notifications.setNotificationChannelAsync('default', { name: 'Messages', importance: Notifications.AndroidImportance.DEFAULT, lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE });
  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted' ? token() : null;
}
export async function token(): Promise<string | null> {
  if (!Device.isDevice || !config.expoProjectId) return null;
  return (await Notifications.getExpoPushTokenAsync({ projectId: config.expoProjectId })).data;
}

const subjectOf = (data: unknown): PushSubject | null => {
  const d = (data ?? {}) as Partial<PushSubject>;
  return (d.kind === 'message' || d.kind === 'request') && typeof d.id === 'string' ? { kind: d.kind, id: d.id } : null;
};

/** Arrived while the app is open (`received`), and pressed (`opened`, also when it started the app). */
export function listen(handlers: { received(subject: PushSubject): void; opened(subject: PushSubject): void }): () => void {
  const a = Notifications.addNotificationReceivedListener((n) => { const s = subjectOf(n.request.content.data); if (s) handlers.received(s); });
  const b = Notifications.addNotificationResponseReceivedListener((r) => { const s = subjectOf(r.notification.request.content.data); if (s) handlers.opened(s); });
  void Notifications.getLastNotificationResponseAsync().then((r) => { const s = r && subjectOf(r.notification.request.content.data); if (s) handlers.opened(s); });
  return () => { a.remove(); b.remove(); };
}
/** Only where there is no lock screen to show them (push.web.ts). */
export const banner: null | ((show: (n: { title: string; body: string; subject: PushSubject }) => void) => () => void) = null;
