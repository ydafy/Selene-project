import { CarrierReviewsBucket } from './carrier-reviews-bucket';
import { useUserContacts } from '@/shared/hooks/use-user-contacts';
import {
  useCarrierReviews,
  useResolveCarrierReview,
} from '../hooks/use-carrier-reviews';

/** Wires the carrier reviews query and resolution into their bucket. */
export const CarrierReviewsPanel = () => {
  const reviews = useCarrierReviews();
  const resolver = useResolveCarrierReview();
  const contactFor = useUserContacts(
    reviews.reviews.map((review) => review.sellerId),
  );
  return (
    <CarrierReviewsBucket
      reviews={reviews.reviews}
      isLoading={reviews.isLoading}
      isError={reviews.isError}
      isResolving={resolver.isPending}
      contactFor={contactFor}
      onRetry={() => void reviews.refetch()}
      onResolve={resolver.resolve}
    />
  );
};
