SET local check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.fn_get_shipment_cancellation_recovery (
  p_shipment_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_recovery JSONB;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  -- One statement, so the operation and its records come from one snapshot. The
  -- refund is the operation's newest refund record. NULL without a started operation.
  SELECT jsonb_build_object(
    'operation_key', o.operation_key,
    'order_id', o.order_id,
    'source', o.source,
    'actor_id', o.actor_id,
    'reason', o.reason,
    'refund_request', o.refund_request,
    'cancellation_loss_cents', o.cancellation_loss_cents,
    'refund_id', r.stripe_refund_id,
    'refund_status', r.status::text,
    'external_started_at', o.external_started_at,
    'recovery_escalated_at', e.escalated_at
  ) INTO v_recovery
  FROM public.shipment_cancellation_operations o
  LEFT JOIN LATERAL (
    SELECT rf.stripe_refund_id, rf.status FROM public.refunds rf
    WHERE rf.cancellation_operation_id = o.shipment_id
    ORDER BY rf.created_at DESC, rf.id DESC LIMIT 1
  ) r ON true
  LEFT JOIN public.shipment_refund_escalations e ON e.shipment_id = o.shipment_id
  WHERE o.shipment_id = p_shipment_id AND o.external_started_at IS NOT NULL;

  RETURN v_recovery;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_get_shipment_cancellation_summary (
  p_shipment_id uuid
)
  RETURNS TABLE (
    source            text,
    refund_state      text,
    refund_updated_at timestamp with time zone
  )
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
  -- One statement, so the operation and its records come from one snapshot. The
  -- operation's newest refund decides the refund state and time; a resolution
  -- record means refunded, and an escalation or an open or closed_no_refund review
  -- record means delayed.
  SELECT o.source,
         CASE
           WHEN r.status = 'succeeded'
             OR EXISTS (SELECT 1 FROM public.shipment_refund_resolutions x WHERE x.shipment_id = o.shipment_id)
             THEN 'refunded'
           WHEN r.status IN ('failed', 'canceled')
             OR EXISTS (SELECT 1 FROM public.shipment_refund_escalations e WHERE e.shipment_id = o.shipment_id)
             OR EXISTS (SELECT 1 FROM public.shipment_cancellation_reviews rv
               WHERE rv.shipment_id = o.shipment_id
                 AND (rv.resolution IS NULL OR rv.resolution = 'closed_no_refund')) THEN 'delayed'
           ELSE 'processing'
         END,
         r.status_updated_at
  FROM public.shipment_cancellation_operations o
  JOIN public.shipments s ON s.id = o.shipment_id
  LEFT JOIN LATERAL (
    SELECT rf.status, rf.status_updated_at FROM public.refunds rf
    WHERE rf.cancellation_operation_id = o.shipment_id
    ORDER BY rf.created_at DESC, rf.id DESC LIMIT 1
  ) r ON true
  -- The buyer comes from the order recorded on the operation, not the shipment's current link.
  JOIN public.orders ord ON ord.id = o.order_id
  WHERE o.shipment_id = p_shipment_id
    AND auth.uid() IS NOT NULL
    AND (ord.buyer_id = auth.uid() OR s.seller_id = auth.uid());
$function$;

CREATE OR REPLACE FUNCTION public.fn_lease_overdue_refund_replay (
  p_shipment_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_shipment_status TEXT;
  v_operation public.shipment_cancellation_operations%ROWTYPE;
  v_expires_at TIMESTAMPTZ;
  v_escalated BOOLEAN;
  v_settled BOOLEAN;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  -- Same lock order as the record and escalate RPCs: shipment first, then the operation.
  SELECT status::text INTO v_shipment_status FROM public.shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIPMENT_NOT_FOUND'; END IF;
  SELECT * INTO v_operation FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id FOR UPDATE;
  IF NOT FOUND OR v_operation.source IS DISTINCT FROM 'admin_overdue_payout'
     OR v_operation.external_started_at IS NULL OR v_operation.refund_request IS NULL THEN
    RAISE EXCEPTION 'OVERDUE_REFUND_NOT_STARTED';
  END IF;
  -- The operation's records in one statement, read under both locks: every writer
  -- of an escalation, a refund or a resolution takes them first.
  SELECT EXISTS (SELECT 1 FROM public.shipment_refund_escalations e WHERE e.shipment_id = p_shipment_id),
         EXISTS (SELECT 1 FROM public.refunds r WHERE r.cancellation_operation_id = p_shipment_id)
           OR EXISTS (SELECT 1 FROM public.shipment_refund_resolutions x WHERE x.shipment_id = p_shipment_id)
    INTO v_escalated, v_settled;
  -- Inside Stripe's idempotency window the replay reuses the operation key, so
  -- only the escalated replay past that window needs this lease.
  IF NOT v_escalated THEN RAISE EXCEPTION 'OVERDUE_REFUND_NOT_ESCALATED'; END IF;

  -- A refund recorded or repaid by hand meanwhile, or a live lease of another
  -- retry: this retry must not call Stripe. The next retry converges.
  IF v_settled OR v_shipment_status = 'refunded'
     OR v_operation.claim_expires_at > clock_timestamp() THEN
    RETURN jsonb_build_object('status', 'busy');
  END IF;

  -- The started operation's claim lease is free to reuse: external_started_at
  -- already fences every claim, start and transfer. Ten minutes outlive any
  -- Edge Function run, so a lease holder's Stripe call has ended before the
  -- next retry lists the refunds again.
  v_expires_at := clock_timestamp() + interval '10 minutes';
  UPDATE public.shipment_cancellation_operations SET claim_expires_at = v_expires_at
    WHERE shipment_id = p_shipment_id;

  RETURN jsonb_build_object('status', 'leased', 'lease_expires_at', v_expires_at);
END;
$function$;
