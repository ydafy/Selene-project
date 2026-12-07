CREATE OR REPLACE FUNCTION public.fn_escalate_shipment_cancellation (
  p_shipment_id uuid,
  p_reason      text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_operation public.shipment_cancellation_operations%ROWTYPE;
  v_escalated BOOLEAN := FALSE;
  v_now TIMESTAMPTZ;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('refund_not_found', 'refund_ambiguous') THEN
    RAISE EXCEPTION 'INVALID_ESCALATION_REASON';
  END IF;

  -- Same lock order as the record RPC: shipment first, then the operation, then
  -- its escalation row.
  PERFORM 1 FROM public.shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIPMENT_NOT_FOUND'; END IF;
  SELECT * INTO v_operation FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id FOR UPDATE;
  IF NOT FOUND OR v_operation.external_started_at IS NULL THEN
    RAISE EXCEPTION 'CANCELLATION_NOT_STARTED';
  END IF;

  -- Once per operation: a repeat keeps the first reason and time. Until the
  -- operation columns are dropped (#648), both copies get the same reason and time.
  -- A refund recorded since the caller read the operation means there is
  -- nothing to escalate: no row, and escalated: false sends no alert. (A
  -- resolution without a refund exists only on an escalated operation.)
  IF v_operation.recovery_escalated_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.refunds WHERE cancellation_operation_id = p_shipment_id) THEN
    v_now := clock_timestamp();
    UPDATE public.shipment_cancellation_operations
      SET recovery_escalated_at = v_now,
          recovery_escalation_reason = p_reason
      WHERE shipment_id = p_shipment_id;
    INSERT INTO public.shipment_refund_escalations (shipment_id, reason, escalated_at)
      VALUES (p_shipment_id, p_reason, v_now);
    v_escalated := TRUE;
  END IF;

  RETURN jsonb_build_object('escalated', v_escalated);
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_escalate_shipment_cancellation"(uuid, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_escalate_shipment_cancellation"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_escalate_shipment_cancellation"(uuid, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_escalate_shipment_cancellation"(uuid, text) FROM PUBLIC, "anon", "authenticated";
