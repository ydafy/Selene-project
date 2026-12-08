import { useQuery } from '@tanstack/react-query';
import { fetchAttentionCounts } from '../lib/attention-counts-api';
import { ADMIN_ATTENTION_COUNTS_KEY } from '@/shared/lib/admin-attention-key';

/**
 * The home inbox counts. They refresh every 30 s, as the queue screens they
 * link to do, so a count and its screen agree; polling stops while the tab is
 * hidden (TanStack Query default).
 */
export function useAttentionCounts() {
  const query = useQuery({
    queryKey: ADMIN_ATTENTION_COUNTS_KEY,
    queryFn: fetchAttentionCounts,
    refetchInterval: 30_000,
  });
  return {
    queues: query.data ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    isFetching: query.isFetching,
    updatedAt: query.dataUpdatedAt || null,
    failedAt: query.errorUpdatedAt || null,
    refetch: query.refetch,
  };
}
