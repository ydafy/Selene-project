CREATE OR REPLACE FUNCTION internal.fn_append_refund_event (
  p_stripe_refund_id          text,
  p_stripe_payment_intent_id  text,
  p_amount_cents              bigint,
  p_purpose                   public.refund_purpose,
  p_status                    public.refund_status,
  p_recorded_by               text,
  p_shipment_id               uuid                     DEFAULT NULL::uuid,
  p_cancellation_operation_id uuid                     DEFAULT NULL::uuid,
  p_dispute_id                uuid                     DEFAULT NULL::uuid,
  p_failure_reason            text                     DEFAULT NULL::text,
  p_stripe_event_id           text                     DEFAULT NULL::text,
  p_stripe_created            timestamp with time zone DEFAULT NULL::timestamp with time zone,
  OUT refund_id               uuid,
  OUT status                  public.refund_status,
  OUT failure_reason          text,
  OUT status_updated_at       timestamp with time zone,
  OUT changed                 boolean
)
  RETURNS record
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
#variable_conflict use_column
DECLARE
  v_refund public.refunds%ROWTYPE;
  v_event_refund_id UUID;
  v_failure_reason TEXT;
  v_source TEXT;
BEGIN
  -- The caller holds the owner lock (the shipment, then its operation FOR UPDATE),
  -- so reports of one owner never race here.
  IF p_stripe_refund_id IS NULL OR btrim(p_stripe_refund_id) = '' THEN RAISE EXCEPTION 'INVALID_REFUND_ID'; END IF;
  IF p_status IS NULL THEN RAISE EXCEPTION 'INVALID_REFUND_STATUS'; END IF;
  IF p_purpose IS NULL THEN RAISE EXCEPTION 'INVALID_REFUND_PURPOSE'; END IF;
  IF p_recorded_by IS NULL OR btrim(p_recorded_by) = '' THEN RAISE EXCEPTION 'INVALID_RECORDED_BY'; END IF;
  IF p_stripe_event_id IS NOT NULL AND btrim(p_stripe_event_id) = '' THEN RAISE EXCEPTION 'INVALID_STRIPE_EVENT_ID'; END IF;

  -- A cancellation refund and an overdue payout refund differ only by the source
  -- of their operation: the purpose must name the operation's kind.
  IF p_purpose IN ('cancellation', 'overdue_payout') THEN
    SELECT o.source INTO v_source FROM public.shipment_cancellation_operations o
      WHERE o.shipment_id = p_cancellation_operation_id;
    IF FOUND AND (p_purpose = 'overdue_payout') IS DISTINCT FROM (v_source = 'admin_overdue_payout') THEN
      RAISE EXCEPTION 'REFUND_PURPOSE_MISMATCH';
    END IF;
  END IF;

  v_failure_reason := CASE WHEN p_status = 'failed' THEN NULLIF(btrim(p_failure_reason), '') END;

  SELECT * INTO v_refund FROM public.refunds r WHERE r.stripe_refund_id = p_stripe_refund_id FOR UPDATE;

  IF p_stripe_event_id IS NOT NULL THEN
    SELECT e.refund_id INTO v_event_refund_id FROM internal.refund_events e
      WHERE e.stripe_event_id = p_stripe_event_id;
    -- One Stripe event reports one refund.
    IF FOUND AND v_event_refund_id IS DISTINCT FROM v_refund.id THEN
      RAISE EXCEPTION 'REFUND_EVENT_MISMATCH';
    END IF;
  END IF;

  IF v_refund.id IS NULL THEN
    -- First report of this Stripe refund: its row and its first event.
    INSERT INTO public.refunds (
      stripe_refund_id, stripe_payment_intent_id, amount_cents, purpose,
      shipment_id, cancellation_operation_id, dispute_id,
      status, failure_reason, status_updated_at
    ) VALUES (
      p_stripe_refund_id, p_stripe_payment_intent_id, p_amount_cents, p_purpose,
      p_shipment_id, p_cancellation_operation_id, p_dispute_id,
      p_status, v_failure_reason, clock_timestamp()
    )
    RETURNING * INTO v_refund;
    INSERT INTO internal.refund_events (
      refund_id, from_status, to_status, failure_reason, stripe_event_id, stripe_created, recorded_by
    ) VALUES (
      v_refund.id, NULL, p_status, v_failure_reason, p_stripe_event_id, p_stripe_created, p_recorded_by
    );
    changed := TRUE;
  ELSE
    -- A report for an existing refund names the same refund, or it is not this one.
    IF v_refund.stripe_payment_intent_id IS DISTINCT FROM p_stripe_payment_intent_id
       OR v_refund.amount_cents IS DISTINCT FROM p_amount_cents
       OR v_refund.purpose IS DISTINCT FROM p_purpose
       OR v_refund.shipment_id IS DISTINCT FROM p_shipment_id
       OR v_refund.cancellation_operation_id IS DISTINCT FROM p_cancellation_operation_id
       OR v_refund.dispute_id IS DISTINCT FROM p_dispute_id THEN
      RAISE EXCEPTION 'REFUND_IDENTITY_MISMATCH';
    END IF;

    -- Stripe's refund lifecycle (docs/specs/money-core.md, "Refund status machine"):
    -- forward only, failed and canceled are terminal. A repeated event, a repeated
    -- status or a backward report appends nothing.
    changed := v_event_refund_id IS NULL AND (
      (v_refund.status = 'requires_action' AND p_status IN ('pending', 'succeeded', 'failed', 'canceled'))
      OR (v_refund.status = 'pending' AND p_status IN ('succeeded', 'failed', 'canceled'))
      OR (v_refund.status = 'succeeded' AND p_status = 'failed'));

    IF changed THEN
      INSERT INTO internal.refund_events (
        refund_id, from_status, to_status, failure_reason, stripe_event_id, stripe_created, recorded_by
      ) VALUES (
        v_refund.id, v_refund.status, p_status, v_failure_reason, p_stripe_event_id, p_stripe_created, p_recorded_by
      );
      UPDATE public.refunds r
        SET status = p_status,
            failure_reason = v_failure_reason,
            status_updated_at = clock_timestamp()
        WHERE r.id = v_refund.id
        RETURNING * INTO v_refund;
    END IF;
  END IF;

  refund_id := v_refund.id;
  status := v_refund.status;
  failure_reason := v_refund.failure_reason;
  status_updated_at := v_refund.status_updated_at;
END;
$function$;

COMMENT ON FUNCTION "internal"."fn_append_refund_event"(text, text, bigint, public.refund_purpose, public.refund_status, text, uuid, uuid, uuid, text, text, timestamp with time zone) IS 'The only writer of public.refunds.status. The first report of a Stripe refund inserts its row and first event; a later allowed transition appends one event and updates the projection; a repeated event id, a repeated status or a backward report appends nothing and returns changed false. Raises REFUND_IDENTITY_MISMATCH when the refund exists with another payment intent, amount, purpose or owner. The caller holds the owner lock and passes its own name as p_recorded_by.';

REVOKE ALL ON FUNCTION "internal"."fn_append_refund_event"(text, text, bigint, public.refund_purpose, public.refund_status, text, uuid, uuid, uuid, text, text, timestamp with time zone) FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_append_refund_event"(text, text, bigint, public.refund_purpose, public.refund_status, text, uuid, uuid, uuid, text, text, timestamp with time zone) TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_append_refund_event"(text, text, bigint, public.refund_purpose, public.refund_status, text, uuid, uuid, uuid, text, text, timestamp with time zone) FROM PUBLIC, "anon", "authenticated", "service_role";
