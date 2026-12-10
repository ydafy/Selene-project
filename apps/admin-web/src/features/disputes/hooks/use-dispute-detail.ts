import { useQuery } from '@tanstack/react-query';
import type { ShippingEvidence } from '@selene/types';
import { supabase } from '@/shared/lib/supabase';

/** Shape of the evidence JSON stored by the buyer dispute flow. */
interface DisputeEvidence {
  images?: string[];
  video_url?: string;
  tech_checklist?: Record<string, unknown>;
}

// `authenticated` cannot select `admin_notes`: name the columns the screen reads and
// fetch the notes through the admin-only RPC.
const fetchDisputeRow = (id: string) =>
  supabase
    .from('disputes')
    .select(
      `
          id,
          status,
          description,
          resolution_type,
          updated_at,
          buyer_evidence,
          buyer:profiles!buyer_id (username, avatar_url, id),
          seller:profiles!seller_id (username, avatar_url, id),
          resolved_admin:profiles!resolved_by (username),
          order:orders!order_id (*, shipping_address),
          shipment:shipments!shipment_id (id, shipping_evidence, origin_address, tracking_number)
        `,
    )
    .eq('id', id)
    .single();

const fetchAdminNotes = (id: string) =>
  supabase.rpc('fn_get_dispute_admin_notes', { p_dispute_id: id });

type DisputeRow = NonNullable<
  Awaited<ReturnType<typeof fetchDisputeRow>>['data']
>;

type DisputeDetail = Omit<
  DisputeRow,
  'status' | 'buyer_evidence' | 'shipment'
> & {
  status: NonNullable<DisputeRow['status']>;
  buyer_evidence: DisputeEvidence | null;
  admin_notes: string | null;
  shipment:
    | (Omit<NonNullable<DisputeRow['shipment']>, 'shipping_evidence'> & {
        shipping_evidence: ShippingEvidence | null;
      })
    | null;
};

export const useDisputeDetail = (id: string) => {
  return useQuery({
    queryKey: ['dispute-detail', id],
    queryFn: async () => {
      const [row, notes] = await Promise.all([
        fetchDisputeRow(id),
        fetchAdminNotes(id),
      ]);

      const error = row.error ?? notes.error;
      if (error) {
        console.error('❌ Error en useDisputeDetail:', error.message);
        throw error;
      }

      // The evidence columns are untyped JSON; their shape is fixed by the writers.
      return {
        ...row.data,
        admin_notes: notes.data ?? null,
      } as unknown as DisputeDetail;
    },
    enabled: !!id,
  });
};
