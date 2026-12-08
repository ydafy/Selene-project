import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ADMIN_ATTENTION_COUNTS_KEY } from '@/shared/lib/admin-attention-key';
import type { ReviewResolution } from '../logic/carrier-reviews';
import {
  fetchCarrierReviews,
  resolveCarrierReview,
} from '../lib/carrier-reviews-api';

export const CARRIER_REVIEWS_KEY = ['carrier-reviews'] as const;

/** Carrier cancellations waiting for an admin; `count` is null until the list is known. */
export function useCarrierReviews() {
  const query = useQuery({
    queryKey: CARRIER_REVIEWS_KEY,
    queryFn: fetchCarrierReviews,
    refetchInterval: 30000,
  });
  return {
    reviews: query.data ?? [],
    count: query.data ? query.data.length : null,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}

export function useResolveCarrierReview() {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: ({
      shipmentId,
      resolution,
      note,
    }: {
      shipmentId: string;
      resolution: ReviewResolution;
      note: string;
    }) => resolveCarrierReview(shipmentId, resolution, note),
    onSuccess: async (result) => {
      if (result.resolution === 'refund_approved') {
        toast.success(
          'Reembolso aprobado. El próximo ciclo automático lo ejecutará.',
        );
      } else {
        toast.success('Cancelación cerrada sin reembolso');
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: CARRIER_REVIEWS_KEY }),
        queryClient.invalidateQueries({ queryKey: ADMIN_ATTENTION_COUNTS_KEY }),
      ]);
    },
  });
  return {
    resolve: (shipmentId: string, resolution: ReviewResolution, note: string) =>
      mutation.mutateAsync({ shipmentId, resolution, note }),
    isPending: mutation.isPending,
  };
}
