import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Linking, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, messageOf } from '../api/client';
import { useSession } from '../api/session';
import { institution } from '../generated/definition';
import { useAppData, useRuntime } from '../runtime/runtime';
import { useTheme } from '../theme';
import { Button, Checkbox, Loading, Notice, Text } from '../ui/kit';

/** Terms the institution requires, in their current version, before the app. */
export function ConsentGate({ children }: { children: ReactNode }) {
  const t = useTheme();
  const { definition } = useRuntime();
  const { signOut } = useSession();
  const queryClient = useQueryClient();
  const { data, error: loadError, refetch } = useAppData([]);
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!data) return <SafeAreaView style={{ flex: 1, backgroundColor: t.canvas, justifyContent: 'center', padding: 24, gap: 12 }}>{loadError ? <><Notice tone="danger">{messageOf(loadError)}</Notice><Button label="Try again" onPress={() => void refetch()} /><Button variant="ghost" label="Sign out" onPress={signOut} /></> : <Loading />}</SafeAreaView>;
  const missing = (definition.registration?.consents ?? []).filter((c) => c.required !== false && !(data.me.consents ?? []).some((g) => g.key === c.key && g.version === c.version));
  if (!missing.length) return <>{children}</>;
  const accept = async () => {
    setBusy(true); setError(null);
    try { await api.post('/me/app/consents', { consents: missing.map((c) => ({ key: c.key, version: c.version })) }); await queryClient.invalidateQueries({ queryKey: ['data'] }); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.canvas }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 24, gap: 18 }}>
        <Text variant="title">{`Welcome to ${institution.name}`}</Text>
        <Text muted>Before you continue, please read and accept:</Text>
        <View style={{ gap: 10 }}>{missing.map((c) => <Checkbox key={c.key} testID={`consent-${c.key}`} checked={!!accepted[c.key]} onChange={(v) => setAccepted({ ...accepted, [c.key]: v })} label={<Text variant="label">I accept the <Text variant="label" color={t.primary} onPress={c.url ? () => void Linking.openURL(c.url!) : undefined}>{c.label}</Text></Text>} />)}</View>
        {!!error && <Notice tone="danger">{error}</Notice>}
        <Button label="Accept and continue" testID="accept-consents" busy={busy} disabled={missing.some((c) => !accepted[c.key])} onPress={() => void accept()} />
        <Button variant="ghost" label="Sign out" onPress={signOut} />
      </ScrollView>
    </SafeAreaView>
  );
}
