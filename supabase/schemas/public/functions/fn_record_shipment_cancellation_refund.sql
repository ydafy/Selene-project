CREATE OR REPLACE FUNCTION public.fn_record_shipment_cancellation_refund (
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
  v_operation public.shipment_cancellation_operations%ROWTYPE;
  v_refund public.refunds%ROWTYPE;
  v_appended RECORD;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF p_refund_id IS NULL OR btrim(p_refund_id) = '' THEN RAISE EXCEPTION 'INVALID_REFUND_ID'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('pending', 'requires_action', 'succeeded', 'failed', 'canceled') THEN
    RAISE EXCEPTION 'INVALID_REFUND_STATUS';
  END IF;

  -- Same lock order as claim/start and fn_cancel_shipment: shipment first.
  PERFORM 1 FROM public.shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIPMENT_NOT_FOUND'; END IF;
  SELECT * INTO v_operation FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id FOR UPDATE;
  IF NOT FOUND OR v_operation.external_started_at IS NULL OR v_operation.refund_request IS NULL THEN
    RAISE EXCEPTION 'CANCELLATION_NOT_STARTED';
  END IF;

  IF p_payment_intent_id IS DISTINCT FROM v_operation.refund_request->>'payment_intent' THEN
    RAISE EXCEPTION 'REFUND_PAYMENT_INTENT_MISMATCH';
  END IF;
  IF p_amount_cents IS DISTINCT FROM (v_operation.refund_request->>'amount')::BIGINT THEN
    RAISE EXCEPTION 'REFUND_AMOUNT_MISMATCH';
  END IF;

  -- One Stripe refund per operation: the frozen request and its idempotency key never change.
  -- The operation's refund is its newest record (highest recorded_seq), read under the operation lock.
  SELECT * INTO v_refund FROM public.refunds
    WHERE cancellation_operation_id = p_shipment_id
    ORDER BY recorded_seq DESC LIMIT 1;
  IF v_refund.id IS NOT NULL AND v_refund.stripe_refund_id <> p_refund_id THEN
    RAISE EXCEPTION 'REFUND_ID_MISMATCH';
  END IF;
  IF v_refund.id IS NULL AND EXISTS (
    SELECT 1 FROM public.refunds WHERE stripe_refund_id = p_refund_id
  ) THEN
    RAISE EXCEPTION 'REFUND_ID_ALREADY_LINKED';
  END IF;

  -- A resolved operation was settled by hand and takes no report, as
  -- fn_apply_shipment_cancellation_refund_event answers after_resolution: it returns the stored
  -- refund, or none when it was resolved without one (docs/specs/money-core.md, "Refund status machine").
  IF EXISTS (SELECT 1 FROM public.shipment_refund_resolutions WHERE shipment_id = p_shipment_id) THEN
    RETURN jsonb_build_object('refund_id', v_refund.stripe_refund_id,
      'refund_status', v_refund.status::text,
      'refund_failure_reason', v_refund.failure_reason,
      'changed', FALSE);
  END IF;

  -- Stripe's refund lifecycle is decided by the append; a repeated status, a backward report or a
  -- redelivered event appends nothing, and an event id of another refund is REFUND_EVENT_MISMATCH.
  SELECT * INTO v_appended FROM internal.fn_append_refund_event(
    p_stripe_refund_id => p_refund_id,
    p_stripe_payment_intent_id => p_payment_intent_id,
    p_amount_cents => p_amount_cents,
    p_purpose => CASE WHEN v_operation.source = 'admin_overdue_payout'
      THEN 'overdue_payout' ELSE 'cancellation' END::public.refund_purpose,
    p_status => p_status::public.refund_status,
    p_recorded_by => 'fn_record_shipment_cancellation_refund',
    p_shipment_id => p_shipment_id,
    p_cancellation_operation_id => p_shipment_id,
    p_failure_reason => p_failure_reason,
    p_stripe_event_id => p_stripe_event_id,
    p_stripe_created => p_stripe_created);

  RETURN jsonb_build_object('refund_id', p_refund_id,
    'refund_status', v_appended.status::text,
    'refund_failure_reason', v_appended.failure_reason,
    'changed', v_appended.changed);
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_record_shipment_cancellation_refund"(uuid, text, text, bigint, text, text, text, timestamp with time zone) TO "service_role";

COMMENT ON FUNCTION "public"."fn_record_shipment_cancellation_refund"(uuid, text, text, bigint, text, text, text, timestamp with time zone) IS 'Service-only (SECURITY DEFINER): records the Stripe refund of a started shipment cancellation in public.refunds and internal.refund_events through internal.fn_append_refund_event, after checking its payment intent and amount against the frozen request. One refund per operation, its newest record (REFUND_ID_MISMATCH); a refund recorded elsewhere is REFUND_ID_ALREADY_LINKED. An operation resolved in shipment_refund_resolutions, a repeated status and a repeated Stripe event record nothing (changed false); an event id of another refund is REFUND_EVENT_MISMATCH. p_stripe_event_id and p_stripe_created name the webhook event that reported the status, when one did.';

REVOKE ALL ON FUNCTION "public"."fn_record_shipment_cancellation_refund"(uuid, text, text, bigint, text, text, text, timestamp with time zone) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_record_shipment_cancellation_refund"(uuid, text, text, bigint, text, text, text, timestamp with time zone) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_record_shipment_cancellation_refund"(uuid, text, text, bigint, text, text, text, timestamp with time zone) FROM PUBLIC, "anon", "authenticated";
