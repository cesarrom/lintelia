import { PageContainer, PageHeader } from '@/components/app/page';
import LogsTable from './components/logs-table';
import LogsFilter from './components/logs-filter';
import LogsDashboard from './components/logs-dashboard';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useSearchParams } from 'react-router';
import { useLogsGetLogs } from '@/lib/services/logs.hooks';
import type { LogCategory, LogLevel, LogsFilterRequest } from '@repo/lintelia/schemas';


export default function LogsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const level = searchParams.get('level');
  const category = searchParams.get('category');
  const acknowledged = searchParams.get('acknowledged');
  const filter: LogsFilterRequest = {
    startDate: searchParams.get('startDate') ? new Date(searchParams.get('startDate')!) : undefined,
    endDate: searchParams.get('endDate') ? new Date(searchParams.get('endDate')!) : undefined,
    level: level ? level as LogLevel : undefined,
    category: category ? category as LogCategory : undefined,
    source: searchParams.get('source') ?? undefined,
    userId: searchParams.get('userId') ?? undefined,
    acknowledged: acknowledged ? acknowledged === 'true' : undefined,
    search: searchParams.get('search') ?? undefined,
  };

  const { data: logs = [] } = useLogsGetLogs({ filter });
  const activeView = searchParams.get('view') || 'analytics';

  return (
    <PageContainer>
      <PageHeader title="System Logs" description="View and manage system logs and events" />

      <Tabs defaultValue={activeView} className="space-y-4">
        <div className="flex justify-between items-center">
          <TabsList>
            <TabsTrigger value="analytics" asChild>
              <a onClick={() => setSearchParams(params => {
                const newParams = new URLSearchParams(params);
                newParams.set('view', 'analytics');
                return newParams;
              })}>Analytics Dashboard
              </a>
            </TabsTrigger>
            <TabsTrigger value="logs" asChild>
              <a onClick={() => setSearchParams(params => {
                const newParams = new URLSearchParams(params);
                newParams.set('view', 'logs');
                return newParams;
              })}>Logs Table
              </a>
            </TabsTrigger>
          </TabsList>
        </div>

        <LogsFilter />

        <TabsContent value="analytics" className="space-y-4">
          <LogsDashboard initialFilter={filter} />
        </TabsContent>

        <TabsContent value="logs" className="space-y-4">
          <LogsTable logs={logs} />
        </TabsContent>
      </Tabs>
    </PageContainer>
  );
}
