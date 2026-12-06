import { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { messageOf, publicApi, type Session } from '../api/client';
import { useSession } from '../api/session';
import { definition, institution } from '../generated/definition';
import { useTheme } from '../theme';
import { Button, Checkbox, Input, Notice, Text } from '../ui/kit';

type Mode = 'code' | 'password' | 'register';
type SignedIn = Session & { mfaRequired?: boolean; mfaToken?: string; mfaEnrollmentRequired?: boolean };

/** Sign in with a code sent by e-mail or a password; sign up when the institution lets clients register. */
export function SignInScreen() {
  const t = useTheme();
  const { signIn } = useSession();
  const registration = definition.registration ?? {};
  const methods = registration.methods ?? ['email_code', 'password'];
  const [mode, setMode] = useState<Mode>('code');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [profile, setProfile] = useState<Record<string, string>>({});
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const [mfa, setMfa] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const consents = registration.consents ?? [];
  const fields = (definition.profile?.fields ?? []).filter((f) => (registration.fields ?? []).includes(f.key));

  const run = async (action: () => Promise<void>) => { setBusy(true); setError(null); try { await action(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } };
  const enter = (session: SignedIn) => {
    if (session.mfaRequired && session.mfaToken) { setMfa(session.mfaToken); setCode(''); return; }
    if (!session.token) throw new Error('Please finish setting up your account on the web first');
    if (session.user.kind !== 'client') throw new Error('This app is for clients');
    signIn(session);
  };
  const given = () => consents.filter((c) => accepted[c.key]).map((c) => ({ key: c.key, version: c.version }));
  const address = email.trim().toLowerCase();
  const go = () => run(async () => {
    if (mfa) return enter(await publicApi.post<SignedIn>('/auth/mfa/verify', { mfaToken: mfa, code: code.trim() }));
    if (mode === 'code' && !sent) { await publicApi.post('/auth/otp/start', { email: address }); setSent(true); return undefined; }
    if (mode === 'code') return enter(await publicApi.post<SignedIn>('/auth/otp/verify', { email: address, code: code.trim() }));
    if (mode === 'password') return enter(await publicApi.post<SignedIn>('/auth/login', { email: address, password }));
    return enter(await publicApi.post<SignedIn>('/auth/register', { email: address, password, name: name.trim(), profile, consents: given() }));
  });
  const ready = mfa ? code.length > 5 : /.+@.+\..+/.test(address) && (mode === 'code' ? !sent || code.trim().length >= 4 : password.length > 0)
    && (mode !== 'register' || (name.trim().length > 1 && password.length >= 10 && consents.every((c) => c.required === false || accepted[c.key])));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.canvas }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 24, gap: 22, width: '100%', maxWidth: 460, alignSelf: 'center' }}>
          <View style={{ gap: 12 }}>
            <Image source={require('../../assets/icon.png')} style={{ width: 64, height: 64, borderRadius: 16 }} accessibilityIgnoresInvertColors />
            <Text variant="title">{mode === 'register' ? 'Create your account' : `Welcome to ${institution.name}`}</Text>
            <Text muted>{mfa ? 'Enter the code of your authenticator app.' : mode === 'code' ? (sent ? `We sent a code to ${address}.` : 'We will e-mail you a code to sign in.') : mode === 'password' ? 'Sign in with your password.' : 'It takes a minute.'}</Text>
          </View>
          <View style={{ gap: 14 }}>
            {mfa ? <Input label="Code" keyboardType="number-pad" autoComplete="one-time-code" value={code} onChangeText={setCode} testID="sign-in-code" /> : (
              <>
                {mode === 'register' && <Input label="Full name" autoComplete="name" value={name} onChangeText={setName} testID="sign-up-name" />}
                <Input label="E-mail" keyboardType="email-address" autoCapitalize="none" autoComplete="email" editable={!sent} value={email} onChangeText={setEmail} testID="sign-in-email" />
                {mode === 'code' && sent && <Input label="Code" keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" value={code} onChangeText={setCode} testID="sign-in-code" />}
                {mode !== 'code' && <Input label={mode === 'register' ? 'Password (10 characters or more)' : 'Password'} secureTextEntry autoComplete={mode === 'register' ? 'new-password' : 'current-password'} value={password} onChangeText={setPassword} testID="sign-in-password" />}
                {mode === 'register' && fields.map((f) => <Input key={f.key} label={f.label} required={!!f.required} keyboardType={f.type === 'phone' ? 'phone-pad' : f.type === 'number' ? 'decimal-pad' : 'default'} value={profile[f.key] ?? ''} onChangeText={(v) => setProfile({ ...profile, [f.key]: v })} />)}
                {mode === 'register' && consents.map((c) => <Checkbox key={c.key} testID={`consent-${c.key}`} label={`I accept the ${c.label}`} checked={!!accepted[c.key]} onChange={(v) => setAccepted({ ...accepted, [c.key]: v })} />)}
              </>
            )}
            {!!error && <Notice tone="danger">{error}</Notice>}
            <Button label={mfa ? 'Confirm' : mode === 'register' ? 'Create account' : mode === 'code' && !sent ? 'Send me a code' : 'Sign in'} busy={busy} disabled={!ready} onPress={() => void go()} testID="sign-in-submit" />
          </View>
          {!mfa && (
            <View style={{ gap: 4 }}>
              {sent && <Button variant="ghost" size="md" label="Use another e-mail" onPress={() => { setSent(false); setCode(''); }} />}
              {!sent && mode !== 'register' && <Button variant="ghost" size="md" testID="sign-in-switch" label={mode === 'code' ? 'Use my password' : 'E-mail me a code'} onPress={() => { setMode(mode === 'code' ? 'password' : 'code'); setError(null); }} />}
              {registration.enabled !== false && methods.includes('password') && <Button variant="ghost" size="md" testID="sign-up-switch" label={mode === 'register' ? 'I have an account' : 'Create an account'} onPress={() => { setMode(mode === 'register' ? 'code' : 'register'); setSent(false); setError(null); }} />}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
