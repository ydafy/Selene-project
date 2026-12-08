CREATE OR REPLACE FUNCTION public.fn_apply_shipment_cancellation_refund_event (
  p_shipment_id       uuid,
  p_refund_id         text,
  p_payment_intent_id text,
  p_amount_cents      bigint,
  p_status            text,
  p_failure_reason    text                     DEFAULT NULL::text,
  p_stripe_event_id   text                     DEFAULT NULL::text,
  p_stripe_created    timestamp with time zone DEFAULT NULL::timestamp with time zone
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_shipment_status TEXT;
  v_order_id UUID;
  v_operation public.shipment_cancellation_operations%ROWTYPE;
  v_refund public.refunds%ROWTYPE;
  v_resolution public.shipment_refund_resolutions%ROWTYPE;
  v_recorded JSONB;
  v_outcome TEXT;
  v_buyer_id UUID;
  v_cancel_success BOOLEAN;
  v_cancel_error TEXT;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  -- An overdue payout refund (#549) completes through payout runs: lock its
  -- runs and mappings before the shipment, the order fn_complete_overdue_payout_refund
  -- and fn_begin_shipment_transfer use. The source of a started operation never changes.
  IF EXISTS (SELECT 1 FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id AND source = 'admin_overdue_payout') THEN
    PERFORM 1 FROM public.connect_payout_runs r
      WHERE r.id IN (SELECT m.run_id FROM public.connect_payout_run_shipments m
        WHERE m.shipment_id = p_shipment_id AND m.status IN ('pending_reconciliation', 'reconciliation_needed'))
      ORDER BY r.id FOR UPDATE;
    PERFORM 1 FROM public.connect_payout_run_shipments m
      WHERE m.shipment_id = p_shipment_id AND m.status IN ('pending_reconciliation', 'reconciliation_needed')
      ORDER BY m.id FOR UPDATE;
  END IF;

  -- Same lock order as claim/start, record and fn_cancel_shipment: shipment first.
  SELECT status::text, order_id INTO v_shipment_status, v_order_id
    FROM public.shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'ignored'); END IF;

  SELECT * INTO v_operation FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id;
  IF NOT FOUND OR v_operation.external_started_at IS NULL OR v_operation.refund_request IS NULL THEN
    RETURN jsonb_build_object('outcome', 'ignored');
  END IF;

  -- A resolved operation is settled by hand (the buyer may already have been paid another way):
  -- never write to it. Validate against the frozen request first so a foreign event is not accepted.
  -- The resolution and the refund come from their records (#648), not the operation's columns.
  SELECT * INTO v_resolution FROM public.shipment_refund_resolutions
    WHERE shipment_id = p_shipment_id;
  IF FOUND THEN
    IF p_refund_id IS NULL OR btrim(p_refund_id) = '' THEN RAISE EXCEPTION 'INVALID_REFUND_ID'; END IF;
    IF p_status IS NULL OR p_status NOT IN ('pending', 'requires_action', 'succeeded', 'failed', 'canceled') THEN
      RAISE EXCEPTION 'INVALID_REFUND_STATUS';
    END IF;
    IF p_payment_intent_id IS DISTINCT FROM v_operation.refund_request->>'payment_intent' THEN
      RAISE EXCEPTION 'REFUND_PAYMENT_INTENT_MISMATCH';
    END IF;
    IF p_amount_cents IS DISTINCT FROM (v_operation.refund_request->>'amount')::BIGINT THEN
      RAISE EXCEPTION 'REFUND_AMOUNT_MISMATCH';
    END IF;
    -- The operation's newest refund is the one recorded last.
    SELECT * INTO v_refund FROM public.refunds
      WHERE cancellation_operation_id = p_shipment_id
      ORDER BY recorded_seq DESC LIMIT 1;
    IF p_refund_id = v_refund.stripe_refund_id AND p_status = v_refund.status::text THEN
      RETURN jsonb_build_object(
        'refund_id', v_refund.stripe_refund_id,
        'refund_status', v_refund.status::text,
        'refund_failure_reason', v_refund.failure_reason,
        'amount_owed_cents', (v_operation.refund_request->>'amount')::BIGINT,
        'outcome', 'unchanged');
    END IF;
    RETURN jsonb_build_object(
      'refund_id', p_refund_id,
      'refund_status', p_status,
      'refund_failure_reason', p_failure_reason,
      'amount_owed_cents', (v_operation.refund_request->>'amount')::BIGINT,
      'resolution_reference', v_resolution.reference,
      'outcome', 'after_resolution');
  END IF;

  -- The record call writes the refund history too; a redelivered event id records nothing.
  v_recorded := public.fn_record_shipment_cancellation_refund(
    p_shipment_id, p_refund_id, p_payment_intent_id, p_amount_cents, p_status, p_failure_reason,
    p_stripe_event_id, p_stripe_created);

  SELECT * INTO v_operation FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id;
  SELECT * INTO v_refund FROM public.refunds
    WHERE cancellation_operation_id = p_shipment_id
    ORDER BY recorded_seq DESC LIMIT 1;
  v_outcome := CASE WHEN (v_recorded->>'changed')::BOOLEAN THEN 'recorded' ELSE 'unchanged' END;

  IF v_refund.status = 'succeeded' AND v_operation.source = 'admin_overdue_payout' THEN
    -- The one refund of a completed shipment; a refunded one is already done.
    IF v_shipment_status = 'completed' THEN
      PERFORM public.fn_complete_overdue_payout_refund(p_shipment_id);
      v_outcome := 'completed';
    END IF;
  ELSIF v_refund.status = 'succeeded' AND v_shipment_status IN ('paid', 'preparing') THEN
    -- Complete with the stored winner, reason and frozen loss, never the event's.
    SELECT c.success, c.error_message INTO v_cancel_success, v_cancel_error
      FROM public.fn_cancel_shipment(
        p_shipment_id,
        CASE WHEN v_operation.source IN ('buyer', 'seller') THEN v_operation.source ELSE 'system' END,
        v_operation.reason,
        v_operation.cancellation_loss_cents) AS c;
    IF v_cancel_success IS NOT TRUE OR v_cancel_error IS NOT NULL THEN
      RAISE EXCEPTION 'CANCELLATION_COMPLETE_FAILED: %', COALESCE(v_cancel_error, 'UNKNOWN');
    END IF;
    v_outcome := 'completed';
  -- A redelivered failure event reports again while the operation is unresolved (resolved ones
  -- returned above): the webhook alerts after this commits, so a crash in between must not lose
  -- the alert. The buyer notice below is idempotent, so a redelivery never adds a second one.
  ELSIF v_refund.status IN ('failed', 'canceled')
        AND ((v_recorded->>'changed')::BOOLEAN OR p_status IN ('failed', 'canceled')) THEN
    SELECT buyer_id INTO v_buyer_id FROM public.orders WHERE id = v_order_id;
    INSERT INTO public.notifications (
      user_id, event_kind, source_event_key, event_payload,
      type, title, message, action_path
    )
    VALUES (
      v_buyer_id,
      'shipment.refund_failed',
      'shipment.refund_failed:' || p_shipment_id::text || ':' || v_refund.stripe_refund_id,
      jsonb_build_object('order_id', v_order_id, 'shipment_id', p_shipment_id,
                         'refund_id', v_refund.stripe_refund_id, 'recipient_role', 'buyer'),
      'error',
      'Reembolso con problemas',
      CASE WHEN v_shipment_status = 'cancelled'
        THEN 'No pudimos completar el reembolso de un envío cancelado de tu pedido. Nuestro equipo se pondrá en contacto contigo para devolverte tu dinero.'
        ELSE 'El reembolso de la cancelación de un envío de tu pedido no se completó. Nuestro equipo lo está revisando y se pondrá en contacto contigo.'
      END,
      '/profile/orders/' || v_order_id::text
        || COALESCE('?shipment_id=' || p_shipment_id::text, '')
    )
    ON CONFLICT (source_event_key, user_id) WHERE source_event_key IS NOT NULL DO NOTHING;

    v_outcome := CASE WHEN v_shipment_status = 'cancelled'
      THEN 'failed_after_cancellation' ELSE 'failed_before_cancellation' END;
  END IF;

  RETURN jsonb_build_object(
    'refund_id', v_refund.stripe_refund_id,
    'refund_status', v_refund.status::text,
    'refund_failure_reason', v_refund.failure_reason,
    'amount_owed_cents', (v_operation.refund_request->>'amount')::BIGINT,
    'outcome', v_outcome);
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_apply_shipment_cancellation_refund_event"(uuid, text, text, bigint, text, text, text, timestamp with time zone) TO "service_role";

COMMENT ON FUNCTION "public"."fn_apply_shipment_cancellation_refund_event"(uuid, text, text, bigint, text, text, text, timestamp with time zone) IS 'Service-only (SECURITY DEFINER): applies a Stripe refund event to a started shipment cancellation, completes the cancellation on succeeded (an overdue payout refund through fn_complete_overdue_payout_refund) and notifies the buyer on failure. The amount owed is the frozen request amount, never the event. It reads the refund from public.refunds (the operation''s newest by recorded_seq) and the resolution from public.shipment_refund_resolutions. p_stripe_event_id and p_stripe_created name the webhook event, which the refund history keeps; a redelivered event id and an event on a resolved operation record nothing.';

REVOKE ALL ON FUNCTION "public"."fn_apply_shipment_cancellation_refund_event"(uuid, text, text, bigint, text, text, text, timestamp with time zone) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_apply_shipment_cancellation_refund_event"(uuid, text, text, bigint, text, text, text, timestamp with time zone) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_apply_shipment_cancellation_refund_event"(uuid, text, text, bigint, text, text, text, timestamp with time zone) FROM PUBLIC, "anon", "authenticated";
