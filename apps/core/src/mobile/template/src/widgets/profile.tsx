import { useState } from 'react';
import { Linking, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { api, messageOf, publicApi } from '../api/client';
import { useSession } from '../api/session';
import { config } from '../config';
import { formatAs } from '../lib/format';
import { useRuntime } from '../runtime/runtime';
import { Button, Card, Divider, Input, Notice, Text } from '../ui/kit';
import { ChoiceInput } from '../fields/ChoiceInput';
import type { WidgetProps } from './shared';

export function Profile({ title, fields: only, scope }: WidgetProps) {
  const { definition } = useRuntime();
  const queryClient = useQueryClient();
  const me = scope.me;
  const all = definition.profile?.fields ?? [];
  const fields = Array.isArray(only) && only.length ? all.filter((f) => only.includes(f.key)) : all;
  const editable = fields.filter((f) => f.editable);
  const [values, setValues] = useState<Record<string, string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  const save = async () => {
    setBusy(true); setError(null);
    try { await api.patch('/me/app/profile', { fields: values }); await queryClient.invalidateQueries({ queryKey: ['data'] }); setValues(null); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  const rows = [{ key: 'name', label: 'Name', value: me.name, type: 'text' }, { key: 'email', label: 'E-mail', value: me.email, type: 'text' }, ...fields.map((f) => ({ key: f.key, label: f.label, value: me[f.key], type: f.type }))];
  return (
    <Card title={title || 'Personal details'} testID="profile" action={editable.length && !values ? <Button size="sm" variant="outline" icon="pencil" label="Edit" onPress={() => setValues(Object.fromEntries(editable.map((f) => [f.key, me[f.key] === undefined || me[f.key] === null ? '' : String(me[f.key])])))} /> : undefined}>
      {values ? (
        <View style={{ padding: 16, gap: 14 }}>
          {editable.map((f) => (f.type === 'select'
            ? <ChoiceInput key={f.key} label={f.label} options={(f.options ?? []).map((o) => ({ value: o, label: o }))} value={values[f.key]} onChange={(v) => setValues({ ...values, [f.key]: v })} />
            : <Input key={f.key} label={f.label} required={!!f.required} multiline={f.type === 'textarea'} keyboardType={f.type === 'phone' ? 'phone-pad' : f.type === 'number' ? 'decimal-pad' : f.type === 'email' ? 'email-address' : 'default'} value={values[f.key]} onChangeText={(v) => setValues({ ...values, [f.key]: v })} />))}
          {!!error && <Notice tone="danger">{error}</Notice>}
          <View style={{ flexDirection: 'row', gap: 8 }}><Button size="md" label="Save" busy={busy} onPress={() => void save()} /><Button size="md" variant="ghost" label="Cancel" onPress={() => setValues(null)} /></View>
        </View>
      ) : rows.map((r, i) => <View key={r.key}>{i > 0 && <Divider />}<View style={{ paddingHorizontal: 16, paddingVertical: 11, gap: 2 }}><Text variant="small" muted>{r.label}</Text><Text variant="label" muted={!r.value}>{r.value === undefined || r.value === null || r.value === '' ? 'Not provided' : formatAs(r.value, r.type === 'date' ? 'date' : 'text')}</Text></View></View>)}
    </Card>
  );
}

export function Security({ title, scope }: WidgetProps) {
  const { signOut } = useSession();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [message, setMessage] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);
  const change = async () => {
    try { await api.post('/auth/password/change', { currentPassword: current, newPassword: next }); setMessage({ tone: 'success', text: 'Your password was changed' }); setOpen(false); setCurrent(''); setNext(''); } catch (e) { setMessage({ tone: 'danger', text: messageOf(e) }); }
  };
  const link = async () => { try { await publicApi.post('/auth/password/forgot', { email: scope.me?.email }); setMessage({ tone: 'success', text: `We sent a link to ${scope.me?.email}` }); } catch (e) { setMessage({ tone: 'danger', text: messageOf(e) }); } };
  return (
    <Card title={title || 'Sign-in and security'} testID="security">
      <View style={{ padding: 16, gap: 12 }}>
        <Text variant="label" muted>Signed in as {scope.me?.email}</Text>
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
        {open ? <View style={{ gap: 12 }}><Input label="Current password" secureTextEntry autoComplete="current-password" value={current} onChangeText={setCurrent} /><Input label="New password (10 characters or more)" secureTextEntry autoComplete="new-password" value={next} onChangeText={setNext} /><Button size="md" label="Save" disabled={next.length < 10} onPress={() => void change()} /></View>
          : <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}><Button size="sm" variant="outline" icon="key-round" label="Change password" onPress={() => setOpen(true)} /><Button size="sm" variant="ghost" label="Send me a link" onPress={() => void link()} /></View>}
        <Button size="md" variant="outline" icon="log-out" label="Sign out" testID="sign-out" onPress={signOut} />
      </View>
    </Card>
  );
}

export function Privacy({ title, scope }: WidgetProps) {
  const [message, setMessage] = useState<string | null>(null);
  const ask = async (type: 'export' | 'erasure') => { try { await api.post('/me/data-requests', { type }); setMessage('We received your request and will answer by e-mail.'); } catch (e) { setMessage(messageOf(e)); } };
  return (
    <Card title={title || 'Your data'} testID="privacy">
      <View style={{ padding: 16, gap: 12 }}>
        {(scope.me?.consents ?? []).map((c: { key: string; version: string }) => <Text key={c.key} variant="small" muted>{`${c.key} · accepted (${c.version})`}</Text>)}
        {!!message && <Notice>{message}</Notice>}
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}><Button size="sm" variant="outline" icon="download" label="Get a copy" onPress={() => void ask('export')} /><Button size="sm" variant="ghost" label="Ask for erasure" onPress={() => void ask('erasure')} /><Button size="sm" variant="ghost" label="Privacy notice" onPress={() => void Linking.openURL(config.portalUrl)} /></View>
      </View>
    </Card>
  );
}
