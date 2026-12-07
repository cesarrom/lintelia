import { Link, Navigate, useParams } from 'react-router';
import ReviewDetail from './components/review-detail';
import { Button } from '@/components/ui/button';
import { ArrowLeft } from 'lucide-react';
import { useReviewsGetReviewQuery } from '@/lib/services/reviews.hook';

export default function ReviewDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { data: review, isLoading } = useReviewsGetReviewQuery({ id });

  if (isLoading) {
    return <div className="container mx-auto py-10">Loading...</div>;
  }

  if (!review) {
    return <Navigate to="/not-found" replace />;
  }

  return (
    <div className="container mx-auto py-10">
      <div className="mb-8">
        <Link to="/app/reviews">
          <Button variant="ghost" size="sm" className="mb-4">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Reviews
          </Button>
        </Link>
        <h1 className="text-3xl font-bold tracking-tight">{review.title}</h1>
        {review.description && (
          <p className="text-muted-foreground mt-2">
            {review.description}
          </p>
        )}
      </div>

      <ReviewDetail review={review} />
    </div>
  );
}
