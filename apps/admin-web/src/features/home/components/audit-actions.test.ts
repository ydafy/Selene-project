import { describe, expect, it } from 'bun:test';
import {
  HIDDEN_AUDIT_ACTIONS,
  LABELED_AUDIT_ACTIONS,
  getActionMeta,
} from './audit-actions';

/**
 * Every `action_type` written to `public.admin_audit_logs`. No Edge Function inserts into the
 * table; the ones that record an audit row call the SQL function named here.
 * Regenerate: grep -rn "INSERT INTO public.admin_audit_logs" supabase/schemas
 */
const WRITTEN_ACTION_TYPES = [
  // fn_resolve_product_verdict.sql:131
  'PRODUCT_APPROVE',
  'PRODUCT_REJECT',
  // fn_admin_soft_delete_product.sql:47
  'PRODUCT_SOFT_DELETE',
  // fn_admin_restore_product.sql:52
  'PRODUCT_RESTORE',
  // fn_unlock_product.sql:35
  'PRODUCT_UNLOCK',
  // fn_lock_dispute.sql:40
  'DISPUTE_LOCK_ACQUIRED',
  // fn_lock_dispute.sql:49 (the same admin opens a dispute they already hold)
  'DISPUTE_LOCK_RENEWED',
  // fn_unlock_dispute.sql:35
  'DISPUTE_UNLOCK',
  // fn_resolve_dispute_to_buyer.sql:60, fn_resolve_dispute_to_buyer_as_admin.sql:61
  'DISPUTE_APPROVE_RETURN',
  // fn_resolve_dispute_to_seller.sql:71, fn_resolve_dispute_to_seller_as_admin.sql:72
  'DISPUTE_RESOLVE_SELLER',
  // fn_admin_toggle_verified_seller.sql:41
  'USER_VERIFICATION_TOGGLE',
  // fn_admin_update_user_status.sql:91
  'USER_STATUS_UPDATE',
  // handle_update_user_email.sql:16 (trigger, admin_id is NULL)
  'USER_EMAIL_CHANGED',
  // fn_admin_record_payout_hold_note.sql:45, called by record-payout-hold-note/handler.ts:210
  'PAYOUT_HOLD_NOTED',
  // fn_claim_overdue_payout_refund.sql:125, called by refund-overdue-payout/ports.ts:153
  'OVERDUE_PAYOUT_REFUND_CLAIMED',
  // fn_resolve_shipment_cancellation_refund.sql:104, called by resolve-shipment-refund/handler.ts:187
  'SHIPMENT_REFUND_RESOLVED',
] as const;

const DEFAULT_VERB = 'hizo un cambio en el panel';

describe('audit feed labels', () => {
  it('labels or hides every action type a writer records', () => {
    const missing = WRITTEN_ACTION_TYPES.filter(
      (type) =>
        !LABELED_AUDIT_ACTIONS.includes(type) &&
        !HIDDEN_AUDIT_ACTIONS.includes(type),
    );
    expect(missing).toEqual([]);
  });

  it('keeps no label or hidden entry without a writer', () => {
    const written: readonly string[] = WRITTEN_ACTION_TYPES;
    const orphans = [...LABELED_AUDIT_ACTIONS, ...HIDDEN_AUDIT_ACTIONS].filter(
      (type) => !written.includes(type),
    );
    expect(orphans).toEqual([]);
  });

  it('hides only dispute lock renewals, and gives them no label', () => {
    expect(HIDDEN_AUDIT_ACTIONS).toEqual(['DISPUTE_LOCK_RENEWED']);
    expect(LABELED_AUDIT_ACTIONS).not.toContain('DISPUTE_LOCK_RENEWED');
  });

  it('writes each label as a full phrase in plain Spanish', () => {
    for (const type of LABELED_AUDIT_ACTIONS) {
      const { verb } = getActionMeta(type);
      expect(verb, type).not.toBe(DEFAULT_VERB);
      expect(verb, type).not.toMatch(/\b(lock|run|payout|carrier|en|de)$/i);
      expect(verb, type).not.toMatch(
        /\b(lock|locks|run|runs|payout|payouts|carrier)\b/i,
      );
    }
  });

  it('labels the actions the feed used to show as a generic action', () => {
    expect(getActionMeta('DISPUTE_UNLOCK').verb).toBe(
      'dejó de revisar una disputa',
    );
    expect(getActionMeta('PAYOUT_HOLD_NOTED').verb).toBe(
      'anotó por qué sigue retenido un pago al vendedor',
    );
    expect(getActionMeta('SHIPMENT_REFUND_RESOLVED').verb).toBe(
      'resolvió un problema con un reembolso',
    );
  });

  it('says an admin approved or rejected a listing, not "the" listing', () => {
    expect(getActionMeta('PRODUCT_APPROVE').verb).toBe(
      'aprobó una publicación',
    );
    expect(getActionMeta('PRODUCT_REJECT').verb).toBe(
      'rechazó una publicación',
    );
  });

  it('colors an icon only for an outcome: forest for a good one, fire for a removal, neutral otherwise', () => {
    const tones = Object.fromEntries(
      LABELED_AUDIT_ACTIONS.map((type) => [type, getActionMeta(type).color]),
    );
    expect(tones).toEqual({
      PRODUCT_APPROVE: 'text-forest',
      PRODUCT_REJECT: 'text-fire',
      PRODUCT_SOFT_DELETE: 'text-fire',
      PRODUCT_RESTORE: 'text-blue-light',
      PRODUCT_UNLOCK: 'text-blue-light',
      DISPUTE_LOCK_ACQUIRED: 'text-blue-light',
      DISPUTE_UNLOCK: 'text-blue-light',
      DISPUTE_APPROVE_RETURN: 'text-blue-light',
      DISPUTE_RESOLVE_SELLER: 'text-forest',
      USER_VERIFICATION_TOGGLE: 'text-blue-light',
      USER_STATUS_UPDATE: 'text-blue-light',
      USER_EMAIL_CHANGED: 'text-blue-light',
      PAYOUT_HOLD_NOTED: 'text-blue-light',
      OVERDUE_PAYOUT_REFUND_CLAIMED: 'text-blue-light',
      SHIPMENT_REFUND_RESOLVED: 'text-forest',
    });
    expect(getActionMeta('SOMETHING_ADDED_LATER').color).toBe(
      'text-blue-light',
    );
  });

  it('reads an unknown future action type as a generic change', () => {
    expect(getActionMeta('SOMETHING_ADDED_LATER').verb).toBe(DEFAULT_VERB);
    expect(getActionMeta('DISPUTE_RESOLVE_BUYER').verb).toBe(DEFAULT_VERB);
  });
});
