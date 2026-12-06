import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { api, messageOf } from '../api/client';
import { config } from '../config';
import { FileField } from '../fields/FileField';
import { FormRequest } from './FormRequest';
import { formatAs } from '../lib/format';
import type { JourneyState } from '../runtime/types';
import { Badge, Button, Card, Input, Notice, Text } from '../ui/kit';

type Request = JourneyState['requests'][number] & { case?: { id: string; title: string; reference: string } | null };

/** What the institution asks for: an answer, a file, or a step on a provider's page (identity, signature). */
export function RequestCard({ request, respondPath }: { request: Request; respondPath: string }) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = request.status === 'open';
  const form = request.items.length === 1 && (request.items[0].type as string) === 'form';
  const web = !form && (request.items.some((i) => !['text', 'file'].includes(i.type)) || request.kind === 'confirmation' || request.kind === 'parties');
  const missing = request.items.some((i) => { const v = values[i.key]; return Array.isArray(v) ? !v.length : !String(v ?? '').trim(); });
  const send = async () => {
    setBusy(true); setError(null);
    try { await api.post(respondPath, { response: values }); await queryClient.invalidateQueries(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return (
    <Card style={{ padding: 16, gap: 12 }} testID="client-request">
      <View style={{ gap: 6 }}><Text variant="heading">{request.title}</Text>{request.case && <Text variant="small" muted>{`About ${request.case.title} (${request.case.reference})`}</Text>}<Badge label={open ? 'Waiting for you' : 'Answered'} tone={open ? 'warning' : 'success'} /></View>
      {!!request.description && <Text>{request.description}</Text>}
      {open && !!request.dueAt && <Text variant="small" muted>{`Please answer by ${formatAs(request.dueAt, 'date')}`}</Text>}
      {open && request.action && <Button label={request.action.title ?? 'Continue'} icon="external-link" onPress={() => void Linking.openURL(request.action!.url)} />}
      {open && !request.action && web && <Button label="Continue on the web" icon="external-link" onPress={() => void Linking.openURL(`${config.portalUrl}/requests`)} />}
      {open && !request.action && form && <FormRequest taskId={request.id} respondPath={respondPath} onSent={() => queryClient.invalidateQueries()} />}
      {open && !request.action && !web && !form && (
        <>
          {request.items.map((i) => (i.type === 'file'
            ? <FileField key={i.key} label={i.label} taskId={request.id} fieldKey={i.key} onChange={(ids) => setValues((v) => ({ ...v, [i.key]: ids }))} />
            : <Input key={i.key} label={request.items.length === 1 ? 'Your answer' : i.label} multiline value={String(values[i.key] ?? '')} onChangeText={(t) => setValues((v) => ({ ...v, [i.key]: t }))} />))}
          {!!error && <Notice tone="danger">{error}</Notice>}
          <Button label="Send" busy={busy} disabled={missing} onPress={() => void send()} />
        </>
      )}
    </Card>
  );
}
