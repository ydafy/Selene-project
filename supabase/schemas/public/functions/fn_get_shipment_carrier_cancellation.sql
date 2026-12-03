CREATE OR REPLACE FUNCTION public.fn_get_shipment_carrier_cancellation (
  p_shipment_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_operation public.shipment_cancellation_operations%ROWTYPE;
  v_carrier public.shipment_carrier_cancellations%ROWTYPE;
  v_review public.shipment_cancellation_reviews%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.shipments WHERE id = p_shipment_id) THEN
    RAISE EXCEPTION 'SHIPMENT_NOT_FOUND';
  END IF;
  SELECT * INTO v_operation FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'CANCELLATION_OPERATION_NOT_FOUND'; END IF;
  SELECT * INTO v_carrier FROM public.shipment_carrier_cancellations
    WHERE shipment_id = p_shipment_id;
  -- An operation is marked for review once, so its newest review is its only one.
  SELECT * INTO v_review FROM public.shipment_cancellation_reviews
    WHERE shipment_id = p_shipment_id
    ORDER BY required_at DESC, id DESC LIMIT 1;

  RETURN jsonb_build_object(
    'carrier_cancellation_outcome', v_carrier.outcome,
    'carrier_cancellation_recorded_at', v_carrier.recorded_at,
    'carrier_balance_returned', v_carrier.balance_returned,
    'carrier_balance_returned_at', v_carrier.balance_returned_at,
    'label_cost_loss_cents', v_operation.label_cost_loss_cents,
    'review_reason', v_review.reason,
    'review_required_at', v_review.required_at,
    'review_resolution', v_review.resolution,
    'review_resolved_at', v_review.resolved_at,
    'review_resolved_by', v_review.resolved_by,
    'review_resolution_note', v_review.resolution_note);
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_get_shipment_carrier_cancellation"(uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_get_shipment_carrier_cancellation"(uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_get_shipment_carrier_cancellation"(uuid) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_get_shipment_carrier_cancellation"(uuid) FROM PUBLIC, "anon", "authenticated";
