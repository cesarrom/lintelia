import { useParams } from 'react-router';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { DetailLoader } from '@/components/app/loading';
import { PageContainer } from '@/components/app/page';
import { apiErrorMessage, useApiQuery } from '@/lib/services/api';
import { Modeler } from './modeler/Modeler';
import type { DecisionDetail } from './types';

/** A decision model in its modeler. */
export default function DecisionPage() {
  const { key = '' } = useParams();
  const { data, error, isLoading } = useApiQuery<DecisionDetail>(['decisions', 'detail', key], `/decisions/${key}`, { refetchOnWindowFocus: false });
  if (isLoading) return <DetailLoader />;
  if (error || !data) return <PageContainer><Alert variant="destructive"><AlertDescription>{apiErrorMessage(error) || 'Decision model not found'}</AlertDescription></Alert></PageContainer>;
  return <Modeler key={key} detail={data} />;
}
