import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import { config } from '../config';
import { banner, enable, listen, permission, platform, token, type Permission, type PushSubject } from '../lib/push';
import { useTheme } from '../theme';
import { Icon } from '../ui/Icon';
import { Button, Card, Text } from '../ui/kit';
import type { Routes } from './runtime';

const register = (value: string) => api.post('/me/app/devices', { token: value, platform, appVersion: config.version });
/** Before signing out: this phone is not told about this person any more. */
export async function forgetDevice() {
  const value = await token().catch(() => null);
  if (value) await api.remove('/me/app/devices', { token: value }).catch(() => undefined);
}

/** Keeps the phone registered for whoever is signed in, and opens what a notification is about. */
export function NotificationListener() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NavigationProp<Routes>>();
  const queryClient = useQueryClient();
  const [shown, setShown] = useState<{ title: string; body: string; subject: PushSubject } | null>(null);

  const open = useCallback((subject: PushSubject) => {
    setShown(null);
    void queryClient.invalidateQueries();
    if (subject.kind === 'request') { navigation.navigate('Requests'); return; }
    // What the message opens is asked for now, from the institution: nothing came with the notification.
    void api.post<{ notifications?: Array<{ id: string; link?: { page?: string; params?: Record<string, string>; caseId?: string } | null }> }>('/me/app/data', { sources: ['notifications'] }).then((data) => {
      const link = data.notifications?.find((n) => n.id === subject.id)?.link;
      if (link?.page) navigation.navigate('Page', { page: link.page, params: link.params });
      else if (link?.caseId) navigation.navigate('Journey', { caseId: link.caseId });
      else navigation.navigate('Tabs');
    }).catch(() => navigation.navigate('Tabs'));
  }, [navigation, queryClient]);

  useEffect(() => {
    let live = true;
    void permission().then(async (p) => { const value = p === 'granted' ? await token() : null; if (value && live) await register(value); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  useEffect(() => listen({ received: () => void queryClient.invalidateQueries(), opened: open }), [open, queryClient]);
  useEffect(() => banner?.((n) => { void queryClient.invalidateQueries(); setShown(n); }), [queryClient]);

  if (!shown) return null;
  return (
    <View style={{ position: 'absolute', left: 12, right: 12, top: insets.top + 8, zIndex: 50 }} pointerEvents="box-none">
      <Pressable testID="push-banner" accessibilityRole="button" onPress={() => open(shown.subject)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16, backgroundColor: t.card, borderWidth: 1, borderColor: t.border, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 12, elevation: 6 }}>
        <Icon name="bell-ring" size={20} color={t.primary} />
        <View style={{ flex: 1 }}><Text variant="label">{shown.title}</Text><Text variant="small" muted>{shown.body}</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={() => setShown(null)}><Icon name="x" size={18} color={t.muted} /></Pressable>
      </Pressable>
    </View>
  );
}

/** Asked once, where the person is, with what it is for; never by a system prompt out of nowhere. */
export function NotificationOffer() {
  const [state, setState] = useState<Permission | 'later' | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void permission().then(setState).catch(() => setState('unavailable')); }, []);
  if (state !== 'undetermined') return null;
  const accept = async () => {
    setBusy(true);
    try { const value = await enable(); if (value) await register(value); setState(value ? 'granted' : 'denied'); } catch { setState('denied'); } finally { setBusy(false); }
  };
  return (
    <Card style={{ padding: 16, gap: 10 }} testID="push-offer">
      <Text variant="heading">Know when there is something for you</Text>
      <Text muted>A notification when we need something from you or have news. It never shows your details: you read them here.</Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button size="sm" label="Turn on" testID="push-enable" busy={busy} onPress={() => void accept()} />
        <Button size="sm" variant="ghost" label="Not now" onPress={() => setState('later')} />
      </View>
    </Card>
  );
}
