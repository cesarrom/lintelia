import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError, messageOf } from '../api/client';
import type { Routes } from '../runtime/runtime';
import type { JourneyState } from '../runtime/types';
import { useTheme } from '../theme';
import { Icon } from '../ui/Icon';
import { Button, Card, IconTile, Loading, Notice, RichText, Text } from '../ui/kit';
import { RequestCard } from './RequestCard';
import { ScreenForm } from './ScreenForm';

/** A journey: the workflow decides what comes next, this shows it. */
export function JourneyScreen({ caseId, dismissible = true }: { caseId: string; dismissible?: boolean }) {
  const t = useTheme();
  const navigation = useNavigation<NavigationProp<Routes>>();
  const queryClient = useQueryClient();
  const scroll = useRef<ScrollView>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { data: state, error: loadError } = useQuery({
    queryKey: ['journey', caseId], queryFn: () => api.get<JourneyState>(`/me/app/cases/${caseId}/journey`),
    refetchInterval: (query) => (query.state.data?.state === 'working' ? 1500 : query.state.data?.state === 'waiting' || query.state.data?.state === 'request' ? 6000 : false),
  });
  const leave = () => { void queryClient.invalidateQueries({ queryKey: ['data'] }); if (navigation.canGoBack()) navigation.goBack(); else navigation.navigate('Tabs'); };
  const submit = async (event: string, values: Record<string, unknown>) => {
    if (!state?.screen) return;
    setBusy(event); setError(null); setErrors({});
    try {
      const next = await api.post<JourneyState>(`/me/app/cases/${caseId}/screens/${state.screen.taskId}`, { event, values });
      queryClient.setQueryData(['journey', caseId], next);
      if (next.state === 'done') void queryClient.invalidateQueries({ queryKey: ['data'] });
      scroll.current?.scrollTo({ y: 0, animated: true });
    } catch (e) {
      if (e instanceof ApiError && e.errors) setErrors(Object.fromEntries(e.errors.filter((x) => x.field).map((x) => [x.field, x.message.replace(/^[^:]+:\s*/, '')])));
      setError(messageOf(e));
      if (e instanceof ApiError && e.status === 409) await queryClient.invalidateQueries({ queryKey: ['journey', caseId] });
    } finally { setBusy(null); }
  };
  const finish = () => { const page = state?.journey?.donePage; leave(); if (page) navigation.navigate('Page', { page }); };
  const done = state?.state === 'done';
  const good = !!state && ['approved', 'completed'].includes(state.case.status);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.canvas }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 18, gap: 18, paddingBottom: 48, width: '100%', maxWidth: 640, alignSelf: 'center' }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 36 }}>
            {dismissible || done ? <Button size="sm" variant="ghost" icon="x" label={done ? 'Close' : 'Leave for now'} onPress={leave} testID="journey-leave" /> : <View />}
            {!!state && <Text variant="small" muted>{state.case.reference}</Text>}
          </View>
          {!state ? (loadError ? <Notice tone="danger">{messageOf(loadError)}</Notice> : <Loading />) : (
            <>
              <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}><IconTile name={state.journey?.icon || 'sparkles'} size={46} /><Text variant="title" style={{ flex: 1, fontSize: 23, lineHeight: 29 }} testID="journey-title">{state.journey?.title ?? state.case.title}</Text></View>
              {state.stages.length > 1 && <Stages stages={state.stages} />}
              {state.state === 'screen' && state.screen && <Card style={{ padding: 18 }}><ScreenForm screen={state.screen} onSubmit={(e, v) => void submit(e, v)} busy={busy} errors={errors} error={error} /></Card>}
              {state.state === 'request' && <View style={{ gap: 12 }}><Text muted>We need something from you to continue.</Text>{state.requests.map((r) => <RequestCard key={r.id} request={r} respondPath={`/me/cases/${caseId}/requests/${r.id}/respond`} />)}</View>}
              {state.state === 'working' && <Card style={{ padding: 32, alignItems: 'center', gap: 12 }} testID="journey-working"><ActivityIndicator color={t.primary} size="large" /><Text variant="label">One moment…</Text></Card>}
              {state.state === 'waiting' && <Card style={{ padding: 26, alignItems: 'center', gap: 10 }} testID="journey-waiting"><IconTile name="clock-3" size={56} /><Text variant="heading">Thanks — we are on it</Text><Text muted style={{ textAlign: 'center' }}>Our team is checking your details. We will let you know here and by e-mail; you can close the app in the meantime.</Text><Button variant="outline" label="Back to home" onPress={leave} /></Card>}
              {(state.notices ?? []).map((n) => <Card key={n.id} style={{ padding: 18, gap: 10 }} testID="notice"><Text variant="heading">{n.title}</Text><Text>{n.body}</Text></Card>)}
              {done && (
                <Card style={{ padding: 28, alignItems: 'center', gap: 12 }} testID="journey-done">
                  <IconTile name={good ? 'circle-check' : 'circle-x'} size={64} tone={good ? 'success' : 'muted'} />
                  <Text variant="heading" style={{ fontSize: 20 }} testID="journey-done-title">{state.message?.title ?? (good ? 'All done' : state.case.statusLabel)}</Text>
                  {!!state.message?.body && <RichText text={state.message.body} muted style={{ textAlign: 'center' }} />}
                  <View style={{ alignSelf: 'stretch', marginTop: 6 }}><Button label="Done" onPress={finish} testID="journey-finish" /></View>
                </Card>
              )}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Stages({ stages }: { stages: JourneyState['stages'] }) {
  const t = useTheme();
  const all = stages.every((s) => s.status === 'done');
  const current = all ? stages.length - 1 : Math.max(0, stages.findIndex((s) => s.status === 'current'));
  return (
    <View style={{ gap: 8 }} testID="journey-stages">
      <View style={{ flexDirection: 'row', gap: 5 }}>{stages.map((s) => <View key={s.key} style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: s.status === 'done' ? t.primary : s.status === 'current' ? t.accent : t.border }} />)}</View>
      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>{all && <Icon name="check" size={15} color={t.success} />}<Text variant="small" muted>{`Step ${all ? stages.length : current + 1} of ${stages.length} · ${stages[current]?.label ?? ''}`}</Text></View>
    </View>
  );
}
