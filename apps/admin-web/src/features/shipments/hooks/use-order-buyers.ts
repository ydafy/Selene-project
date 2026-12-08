import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/shared/lib/supabase';
import { uniqueIds, type IdState } from '@/shared/lib/user-contacts';

/**
 * The buyer of each order, in one read, for lists that carry only the order id.
 * Admins read every order through the `orders_select_v4` policy.
 */
export function useOrderBuyers(
  orderIds: readonly string[],
): (orderId: string) => IdState {
  const unique = uniqueIds(orderIds);
  const query = useQuery({
    queryKey: ['order-buyers', unique],
    enabled: unique.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('orders')
        .select('id, buyer_id')
        .in('id', unique);
      if (error) throw error;
      return new Map(data.map((row) => [row.id, row.buyer_id]));
    },
  });
  return (orderId) => {
    // Loaded data wins over a later failed refetch.
    if (query.data)
      return { status: 'ready', id: query.data.get(orderId) ?? null };
    if (query.isError) return { status: 'error' };
    return { status: 'loading' };
  };
}
