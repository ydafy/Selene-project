import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
} from '@tanstack/react-query';
import { supabase } from '@/shared/lib/supabase';
import { ADMIN_ATTENTION_COUNTS_KEY } from '@/shared/lib/admin-attention-key';
import { useAuthStore } from '@/shared/store/use-auth-store';
import { toast } from 'sonner';
import type { ProductStatus } from '@selene/types';
import {
  ProductActionRefusal,
  productActionErrorMessage,
} from '../logic/product-action-errors';

interface AdminProduct {
  id: string;
  name: string;
  price_cents: number;
  status: ProductStatus;
  category: string;
  condition: string;
  created_at: string;
  deleted_at: string | null;
  seller_id: string;
  seller: { username: string | null } | null;
}

export type ProductTab = 'active' | 'history';

export const ACTIVE_STATUSES = ['verified', 'reserved', 'in_dispute'] as const;

export const HISTORY_STATUSES = ['sold', 'rejected', 'hidden'] as const;

const STATUS_GROUPS: Record<ProductTab, readonly ProductStatus[]> = {
  active: ACTIVE_STATUSES,
  history: HISTORY_STATUSES,
};

const PAGE_SIZE = 20;

// Hiding or restoring moves a product between tabs, and a refusal means the
// list was stale, so both tabs and both counts refetch after every attempt.
// The refetches start on settle but are not awaited: the action resolves when
// the RPC completes, even if a refetch stalls.
const ADMIN_PRODUCTS_KEY = ['admin-products'] as const;
const ADMIN_PRODUCT_COUNTS_KEY = ['admin-products-counts'] as const;

/** Escape PostgREST special chars in search input to prevent query errors. */
const sanitizeSearch = (term: string): string =>
  term.replace(/[%_*']/g, '').trim();

export const useAdminProduct = (tab: ProductTab, search: string) => {
  const queryClient = useQueryClient();
  const { user, profile, initialized } = useAuthStore();

  const isAdmin = initialized && !!user && profile?.role === 'admin';

  const query = useInfiniteQuery({
    queryKey: [...ADMIN_PRODUCTS_KEY, tab, search],
    queryFn: async ({ pageParam = 0 }) => {
      const from = pageParam * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      const filterStatuses = STATUS_GROUPS[tab];

      let queryBuilder = supabase
        .from('products')
        .select('*, seller:profiles!products_seller_id_fkey(username)', {
          count: 'exact',
        })
        .in('status', filterStatuses)
        .order('created_at', { ascending: false });

      const safeSearch = sanitizeSearch(search);

      if (safeSearch) {
        queryBuilder = queryBuilder.textSearch('fts', safeSearch, {
          config: 'simple',
          type: 'websearch',
        });
      }

      queryBuilder = queryBuilder.range(from, to);

      const { data, error, count } = await queryBuilder;

      if (error) throw error;

      return {
        data: (data ?? []) as unknown as AdminProduct[],
        nextPage: count && to < count - 1 ? pageParam + 1 : undefined,
        total: count ?? 0,
      };
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextPage,
    enabled: isAdmin,
    staleTime: 1000 * 60 * 2,
    placeholderData: keepPreviousData,
  });

  const products = query.data?.pages.flatMap((p) => p.data) ?? [];
  const total = query.data?.pages[0]?.total ?? 0;

  const refreshBothTabs = () => {
    void queryClient.invalidateQueries({ queryKey: ADMIN_PRODUCTS_KEY });
    void queryClient.invalidateQueries({ queryKey: ADMIN_PRODUCT_COUNTS_KEY });
  };

  // A product in review that is hidden or restored leaves or rejoins the
  // home's Verificación count.
  const refreshAttentionCounts = () => {
    void queryClient.invalidateQueries({
      queryKey: ADMIN_ATTENTION_COUNTS_KEY,
    });
  };

  const showError = (error: unknown) => {
    toast.error(productActionErrorMessage(error));
  };

  const softDeleteMutation = useMutation({
    mutationFn: async ({
      productId,
      reason,
    }: {
      productId: string;
      reason: string;
    }) => {
      const { data, error } = await supabase.rpc(
        'fn_admin_soft_delete_product',
        {
          p_product_id: productId,
          p_reason: reason,
        },
      );

      if (error) throw error;
      if (data === false) {
        throw new ProductActionRefusal('Este producto ya estaba oculto.');
      }
      return data;
    },
    onSuccess: () => {
      refreshAttentionCounts();
      toast.success('Producto ocultado correctamente.');
    },
    onError: showError,
    onSettled: refreshBothTabs,
  });

  const restoreMutation = useMutation({
    mutationFn: async (productId: string) => {
      const { data, error } = await supabase.rpc('fn_admin_restore_product', {
        p_product_id: productId,
      });

      if (error) throw error;
      if (data === false) {
        throw new ProductActionRefusal(
          'No se encontró el producto o ya no estaba oculto.',
        );
      }
      return data;
    },
    onSuccess: () => {
      refreshAttentionCounts();
      toast.success('Producto restaurado correctamente.');
    },
    onError: showError,
    onSettled: refreshBothTabs,
  });

  return {
    products,
    total,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
    fetchNextPage: query.fetchNextPage,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    softDelete: softDeleteMutation.mutateAsync,
    isDeleting: softDeleteMutation.isPending,
    restoreProduct: restoreMutation.mutateAsync,
    isRestoring: restoreMutation.isPending,
  };
};
