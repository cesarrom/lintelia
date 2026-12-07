import { Link, useSearchParams } from 'react-router';
import ReviewsTable from './components/reviews-table';
import ReviewsFilter from './components/reviews-filter';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useReviewsGetReviewsQuery } from '@/lib/services/reviews.hook';

export default function ReviewsPage() {
  const [searchParams] = useSearchParams();

  const { data: reviews = [] } = useReviewsGetReviewsQuery({
    status: searchParams.get('status') ?? undefined,
    assignedTo: searchParams.get('assignedTo') ?? undefined,
    fromDate: searchParams.get('fromDate') ?? undefined,
    toDate: searchParams.get('toDate') ?? undefined,
  });
  const activeView = searchParams.get('view') || 'all';

  // Link to a tab: sets the view (and status), and keeps the other filters.
  const tabHref = (view: string, status?: string) => {
    const params = new URLSearchParams({ view });
    if (status) params.set('status', status);
    searchParams.forEach((value, key) => {
      if (key !== 'view' && key !== 'status') params.set(key, value);
    });
    return `/app/reviews?${params.toString()}`;
  };

  return (
    <div className="container mx-auto py-10">
      <div className="mb-8">
        <h1 className="text-3xl font-bold tracking-tight">Reviews</h1>
        <p className="text-muted-foreground mt-2">
          Manage and process review requests
        </p>
      </div>

      <Tabs value={activeView} className="space-y-4">
        <div className="flex justify-between items-center">
          <TabsList>
            <TabsTrigger value="all" asChild>
              <Link to={tabHref('all')}>All Reviews</Link>
            </TabsTrigger>
            <TabsTrigger value="pending" asChild>
              <Link to={tabHref('pending', 'pending')}>Pending</Link>
            </TabsTrigger>
            <TabsTrigger value="in_progress" asChild>
              <Link to={tabHref('in_progress', 'in_progress')}>In Progress</Link>
            </TabsTrigger>
            <TabsTrigger value="completed" asChild>
              <Link to={tabHref('completed', 'approved,rejected,additional_data_requested')}>Completed</Link>
            </TabsTrigger>
          </TabsList>
        </div>

        <ReviewsFilter />

        <TabsContent value="all" className="space-y-4">
          <ReviewsTable reviews={reviews} />
        </TabsContent>

        <TabsContent value="pending" className="space-y-4">
          <ReviewsTable reviews={reviews.filter(review => review.status === 'pending')} />
        </TabsContent>

        <TabsContent value="in_progress" className="space-y-4">
          <ReviewsTable reviews={reviews.filter(review => review.status === 'in_progress')} />
        </TabsContent>

        <TabsContent value="completed" className="space-y-4">
          <ReviewsTable 
            reviews={reviews.filter(review => 
              ['approved', 'rejected', 'additional_data_requested'].includes(review.status)
            )} 
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
