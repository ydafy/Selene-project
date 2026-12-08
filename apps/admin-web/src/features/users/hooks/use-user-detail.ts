import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/shared/lib/supabase';
import { reportQueryError } from '@/shared/lib/query-error-reporting';
import { captureError } from '@/shared/lib/sentry';
import type { Section } from '../logic/section';

/**
 * Wrap a non-critical query so one failure doesn't crash the whole hook.
 * Only the order and dispute reads still use it, until PR 2 of #870.
 */
async function safeQuery<T>(
  promise: PromiseLike<{
    data: T;
    error: { message: string } | null;
    count?: number | null;
  }>,
  fallback?: unknown,
): Promise<{
  data: T;
  error: { message: string } | null;
  count?: number | null;
}> {
  try {
    const res = await promise;
    if (res.error) {
      console.warn('[useUserDetail] Query error:', res.error.message);
      return { data: (fallback ?? null) as T, error: null, count: null };
    }
    return res;
  } catch (err) {
    console.warn('[useUserDetail] Query threw:', err);
    return { data: (fallback ?? null) as T, error: null, count: null };
  }
}

/**
 * Runs one section read. A failure stays visible as `{ ok: false }` instead
 * of an empty list or a zero, and reaches Sentry the way a failed query does
 * (`reportQueryError`): the section never throws, so the QueryCache handler
 * would not see it.
 */
async function sectionQuery<T, R>(
  section: string,
  promise: PromiseLike<{
    data: T;
    error: unknown;
    count?: number | null;
  }>,
  shape: (data: T, count: number | null) => R,
): Promise<Section<R>> {
  try {
    const res = await promise;
    if (res.error) {
      reportQueryError(res.error, [`user-detail-${section}`], captureError);
      return { ok: false };
    }
    return { ok: true, data: shape(res.data, res.count ?? null) };
  } catch (err) {
    reportQueryError(err, [`user-detail-${section}`], captureError);
    return { ok: false };
  }
}

/** A list read without error always has rows; `null` only types the error branch. */
const list = <Row>(rows: Row[] | null): Row[] => rows ?? [];

/** Rows plus the total PostgREST counted, which can exceed the rows read. */
const withTotal = <Row>(rows: Row[] | null, count: number | null) => ({
  rows: list(rows),
  total: count ?? list(rows).length,
});

export const useUserDetail = (userId: string) => {
  return useQuery({
    queryKey: ['user-detail', userId],
    queryFn: async () => {
      const results = await Promise.all([
        /* profile */ supabase
          .from('admin_user_directory_view')
          .select(
            'id, username, email, avatar_url, status, is_verified_seller, created_at',
          )
          .eq('id', userId)
          .single(),

        /* addresses */ sectionQuery(
          'addresses',
          supabase
            .from('addresses')
            .select(
              'id, label, is_default, street_line1, street_line2, district, city, state, country, zip_code, phone',
            )
            .eq('user_id', userId)
            .order('is_default', { ascending: false }),
          list,
        ),
        /* purchases */ safeQuery(
          supabase
            .from('orders')
            .select('id', { count: 'exact', head: true })
            .eq('buyer_id', userId)
            .neq('status', 'cancelled')
            .neq('status', 'refunded'),
          [],
        ),
        /* products */ sectionQuery(
          'products',
          supabase
            .from('products')
            .select('id, name, images, price_cents, status, created_at', {
              count: 'exact',
            })
            .eq('seller_id', userId)
            .order('created_at', { ascending: false })
            .limit(20),
          withTotal,
        ),
        /* notes */ sectionQuery(
          'notes',
          supabase
            .from('admin_user_notes')
            .select(
              'id, content, created_at, admin:profiles!admin_id(username)',
            )
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(20),
          list,
        ),
        /* auditLogs */ sectionQuery(
          'audit-logs',
          supabase
            .from('admin_audit_logs')
            .select('id, action_type, created_at, admin:profiles(username)')
            .eq('target_id', userId)
            .order('created_at', { ascending: false })
            .limit(20),
          list,
        ),
        /* reports */ sectionQuery(
          'reports',
          supabase
            .from('reports')
            .select(
              'id, created_at, reason, details, status, outcome, resolved_at, reporter:profiles!reporter_id(username)',
              { count: 'exact' },
            )
            .eq('target_user_id', userId)
            .order('created_at', { ascending: false })
            .limit(20),
          withTotal,
        ),
        /* reviews */ sectionQuery(
          'reviews',
          supabase
            .from('reviews')
            .select(
              'id, rating, comment, created_at, reviewer:profiles!reviews_reviewer_id_fkey(username)',
              { count: 'exact' },
            )
            .eq('seller_id', userId)
            .order('created_at', { ascending: false })
            .limit(20),
          withTotal,
        ),
        /* cancelledSales */ safeQuery(
          supabase
            .from('order_items')
            .select('id, orders!inner(status)', {
              count: 'exact',
              head: true,
            })
            .eq('seller_id', userId)
            .eq('orders.status', 'cancelled'),
          [],
        ),
        /* cancelledPurchases */ safeQuery(
          supabase
            .from('orders')
            .select('id', { count: 'exact', head: true })
            .eq('buyer_id', userId)
            .eq('status', 'cancelled'),
          [],
        ),
        /* purchasedItems */ safeQuery(
          supabase
            .from('order_items')
            .select(
              '*, product:products(name, images, price_cents), orders!inner(status, buyer_id, created_at)',
            )
            .eq('orders.buyer_id', userId)
            .order('created_at', { ascending: false })
            .limit(20),
          [],
        ),
        /* volume */ safeQuery(
          supabase
            .from('order_items')
            .select('price_at_purchase_cents, orders!inner(status)')
            .eq('seller_id', userId)
            .eq('orders.status', 'completed'),
          [],
        ),
        /* disputeDetails */ safeQuery(
          supabase
            .from('disputes')
            .select(
              `
        id,
        status,
        reason,
        resolution_type,
        created_at,
        order_id,
        seller_id,
        buyer_id
    `,
            )
            .or(`seller_id.eq.${userId},buyer_id.eq.${userId}`)
            .order('created_at', { ascending: false })
            .limit(10),
          [],
        ),
        /* profilesPrivate */ sectionQuery(
          'account',
          supabase
            .from('profiles_private')
            .select(
              'stripe_account_id, stripe_onboarding_status, phone_number, last_sign_in_at',
            )
            .eq('id', userId)
            .maybeSingle(),
          // The account id only says whether the seller started onboarding;
          // the screen never gets the id itself (S5).
          (row) => ({
            hasStripeAccount: !!row?.stripe_account_id,
            stripeOnboardingStatus: row?.stripe_onboarding_status ?? null,
            phoneNumber: row?.phone_number ?? null,
            lastSignInAt: row?.last_sign_in_at ?? null,
          }),
        ),
        /* sellerTrustStats */ sectionQuery(
          'trust-stats',
          supabase
            .from('seller_trust_stats')
            .select('processed_count, verified_count')
            .eq('seller_id', userId)
            .maybeSingle(),
          (row) => row,
        ),
        /* avgRating: fn_refresh_seller_stats keeps it on every review change */
        sectionQuery(
          'rating',
          supabase
            .from('profiles')
            .select('average_rating')
            .eq('id', userId)
            .maybeSingle(),
          (row) => Number(row?.average_rating ?? 0),
        ),
      ]);

      const profileRes = results[0];
      const addressRes = results[1];
      const purchasesRes = results[2];
      const productsRes = results[3];
      const notesRes = results[4];
      const logsRes = results[5];
      const reportsRes = results[6];
      const reviewsRes = results[7];
      const cancelledSalesRes = results[8];
      const cancelledPurchasesRes = results[9];
      const purchasedItemsRes = results[10];
      const volumeRes = results[11];
      const disputeDetailsRes = results[12];
      const profilesPrivateRes = results[13];
      const sellerTrustStatsRes = results[14];
      const avgRatingRes = results[15];

      if (profileRes.error) throw profileRes.error;

      // --- LÓGICA DE CÁLCULO ---
      const disputes = disputeDetailsRes.data || [];
      const disputeStats = disputes.reduce(
        (acc: { won: number; lost: number; pending: number }, d) => {
          if (!d.resolution_type) {
            acc.pending++;
          } else {
            // Si el usuario es el vendedor y ganó el vendedor O es el comprador y ganó el comprador -> GANA
            const userWon =
              (d.seller_id === userId && d.resolution_type === 'seller') ||
              (d.buyer_id === userId && d.resolution_type === 'buyer');
            if (userWon) acc.won++;
            else acc.lost++;
          }
          return acc;
        },
        { won: 0, lost: 0, pending: 0 },
      );

      const totalVolumeCents =
        volumeRes.data?.reduce(
          (acc: number, item) => acc + item.price_at_purchase_cents,
          0,
        ) || 0;

      return {
        profile: profileRes.data,
        addresses: addressRes,
        products: productsRes,
        purchasedItems: purchasedItemsRes.data || [],
        internalNotes: notesRes,
        auditLogs: logsRes,
        reports: reportsRes,
        disputes: disputeDetailsRes.data || [],
        account: profilesPrivateRes,
        sellerTrustStats: sellerTrustStatsRes,
        reviews: reviewsRes,
        avgRating: avgRatingRes,
        metrics: {
          sales: volumeRes.data?.length || 0,
          purchases: purchasesRes.count || 0,
          cancelledSales: cancelledSalesRes.count || 0,
          cancelledPurchases: cancelledPurchasesRes.count || 0,
          totalCancellations:
            (cancelledSalesRes.count || 0) + (cancelledPurchasesRes.count || 0),
          totalVolumeCents,
          totalDisputes: disputes.length,
          wonDisputes: disputeStats.won,
          lostDisputes: disputeStats.lost,
          pendingDisputes: disputeStats.pending,
        },
      };
    },
    enabled: !!userId,
  });
};
