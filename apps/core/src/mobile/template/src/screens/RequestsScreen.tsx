import { useQuery } from '@tanstack/react-query';
import { ScrollView } from 'react-native';
import { api } from '../api/client';
import type { JourneyState } from '../runtime/types';
import { useTheme } from '../theme';
import { Empty, Loading, Text } from '../ui/kit';
import { NotificationOffer } from '../runtime/Notifications';
import { RequestCard } from './RequestCard';

/** Everything the institution is waiting for. */
export function RequestsScreen() {
  const t = useTheme();
  const { data, isLoading } = useQuery({ queryKey: ['requests'], queryFn: () => api.get<Array<JourneyState['requests'][number] & { case: { id: string; title: string; reference: string } | null }>>('/me/requests'), refetchInterval: 15_000 });
  const open = (data ?? []).filter((r) => r.status === 'open');
  return (
    <ScrollView style={{ backgroundColor: t.canvas }} contentContainerStyle={{ padding: 16, gap: 14 }}>
      <Text variant="title">Waiting for you</Text>
      <NotificationOffer />
      {isLoading ? <Loading /> : !open.length ? <Empty>Nothing is waiting for you.</Empty> : open.map((r) => <RequestCard key={r.id} request={r} respondPath={`/me/requests/${r.id}/respond`} />)}
    </ScrollView>
  );
}
