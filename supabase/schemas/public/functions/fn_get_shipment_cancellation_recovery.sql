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
  -- refund is the operation's newest refund record (highest recorded_seq). NULL without a started operation.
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
    ORDER BY rf.recorded_seq DESC LIMIT 1
  ) r ON true
  LEFT JOIN public.shipment_refund_escalations e ON e.shipment_id = o.shipment_id
  WHERE o.shipment_id = p_shipment_id AND o.external_started_at IS NOT NULL;

  RETURN v_recovery;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_get_shipment_cancellation_recovery"(uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_get_shipment_cancellation_recovery"(uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_get_shipment_cancellation_recovery"(uuid) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_get_shipment_cancellation_recovery"(uuid) FROM PUBLIC, "anon", "authenticated";
