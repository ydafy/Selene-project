CREATE OR REPLACE FUNCTION public.fn_get_shipment_carrier_cancellation (
  p_shipment_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.shipments WHERE id = p_shipment_id) THEN
    RAISE EXCEPTION 'SHIPMENT_NOT_FOUND';
  END IF;
  -- One statement, so the operation, its carrier record and its newest review come from one
  -- snapshot: a writer that commits during the read cannot mix old and new fields.
  -- An operation is marked for review once, so its newest review is its only one.
  SELECT jsonb_build_object(
      'carrier_cancellation_outcome', c.outcome,
      'carrier_cancellation_recorded_at', c.recorded_at,
      'carrier_balance_returned', c.balance_returned,
      'carrier_balance_returned_at', c.balance_returned_at,
      'label_cost_loss_cents', o.label_cost_loss_cents,
      'review_reason', r.reason,
      'review_required_at', r.required_at,
      'review_resolution', r.resolution,
      'review_resolved_at', r.resolved_at,
      'review_resolved_by', r.resolved_by,
      'review_resolution_note', r.resolution_note)
    INTO v_result
    FROM public.shipment_cancellation_operations o
    LEFT JOIN public.shipment_carrier_cancellations c ON c.shipment_id = o.shipment_id
    LEFT JOIN LATERAL (
      SELECT v.reason, v.required_at, v.resolution, v.resolved_at, v.resolved_by, v.resolution_note
      FROM public.shipment_cancellation_reviews v
      WHERE v.shipment_id = o.shipment_id
      ORDER BY v.required_at DESC, v.id DESC LIMIT 1) r ON true
    WHERE o.shipment_id = p_shipment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'CANCELLATION_OPERATION_NOT_FOUND'; END IF;

  RETURN v_result;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_get_shipment_carrier_cancellation"(uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_get_shipment_carrier_cancellation"(uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_get_shipment_carrier_cancellation"(uuid) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_get_shipment_carrier_cancellation"(uuid) FROM PUBLIC, "anon", "authenticated";
