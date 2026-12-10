import type { Tables } from '@selene/types';

/**
 * The `disputes` columns the buyer and seller can read: every column except
 * `admin_notes`, which holds internal admin text and only admins read through
 * `fn_get_dispute_admin_notes`. Selecting it (or `*`) fails with 42501.
 */
export const DISPUTE_EMBED =
  'dispute:disputes(buyer_evidence, buyer_id, created_at, description, id, locked_at, locked_by, order_id, reason, resolution_type, resolved_by, return_delivered_at, return_label_url, return_last_tracked_at, return_payout_id, return_payout_status, return_tracking_number, seller_evidence, seller_id, shipment_id, status, updated_at)';

/** A dispute as the order and shipment embeds return it. */
export type OrderDispute = Omit<Tables<'disputes'>, 'admin_notes'>;
