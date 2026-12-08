SET local check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.fn_mark_shipment_cancellation_review (
  p_shipment_id uuid,
  p_claim_token uuid,
  p_reason      text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_shipment public.shipments%ROWTYPE;
  v_operation public.shipment_cancellation_operations%ROWTYPE;
  v_review public.shipment_cancellation_reviews%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('tracking_unknown', 'carrier_refused', 'carrier_ambiguous') THEN
    RAISE EXCEPTION 'INVALID_REVIEW_REASON';
  END IF;

  -- Same lock order as the other cancellation RPCs: shipment first, then the
  -- operation, then its review row.
  SELECT * INTO v_shipment FROM public.shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIPMENT_NOT_FOUND'; END IF;
  SELECT * INTO v_operation FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id FOR UPDATE;
  IF NOT FOUND OR p_claim_token IS NULL OR v_operation.claim_token IS DISTINCT FROM p_claim_token THEN
    RAISE EXCEPTION 'STALE_CANCELLATION_CLAIM';
  END IF;
  IF v_operation.source IS DISTINCT FROM 'preparing_timeout' THEN
    RAISE EXCEPTION 'INVALID_CARRIER_CANCELLATION_SOURCE';
  END IF;

  -- The operation is marked once: any review row, open or resolved, answers the first
  -- one again (the newest, by required_at then id).
  SELECT * INTO v_review FROM public.shipment_cancellation_reviews
    WHERE shipment_id = p_shipment_id
    ORDER BY required_at DESC, id DESC
    LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('marked', FALSE,
      'review_reason', v_review.reason,
      'review_required_at', v_review.required_at);
  END IF;

  IF v_operation.external_started_at IS NOT NULL THEN RAISE EXCEPTION 'CANCELLATION_EXTERNAL_ALREADY_STARTED'; END IF;
  IF v_operation.claim_expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'CANCELLATION_CLAIM_EXPIRED'; END IF;
  IF v_shipment.status IS DISTINCT FROM 'preparing' THEN RAISE EXCEPTION 'SHIPMENT_NOT_CANCELABLE'; END IF;

  -- The review is recorded only in its own table (#648).
  INSERT INTO public.shipment_cancellation_reviews (shipment_id, reason, required_at)
    VALUES (p_shipment_id, p_reason, clock_timestamp())
    RETURNING * INTO v_review;

  RETURN jsonb_build_object('marked', TRUE,
    'review_reason', v_review.reason,
    'review_required_at', v_review.required_at);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_resolve_shipment_cancellation_review (
  p_shipment_id uuid,
  p_admin_id    uuid,
  p_resolution  text,
  p_note        text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_note TEXT := btrim(p_note);
  v_shipment public.shipments%ROWTYPE;
  v_operation public.shipment_cancellation_operations%ROWTYPE;
  v_review public.shipment_cancellation_reviews%ROWTYPE;
  v_loss BIGINT;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  -- Defense in depth: the admin id is stored as the decision maker, so it must be an
  -- active admin by the same rule as is_admin(), not only what the caller checked.
  IF p_admin_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles_private
    WHERE id = p_admin_id AND role = 'admin' AND COALESCE(status::text, 'active') = 'active'
  ) THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED';
  END IF;
  IF p_resolution IS NULL OR p_resolution NOT IN ('refund_approved', 'closed_no_refund') THEN
    RAISE EXCEPTION 'INVALID_REVIEW_RESOLUTION';
  END IF;
  IF v_note IS NULL OR v_note = '' OR char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'INVALID_REVIEW_NOTE';
  END IF;

  -- Same lock order as the other cancellation RPCs: shipment first, then the
  -- operation, then its open review row.
  SELECT * INTO v_shipment FROM public.shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIPMENT_NOT_FOUND'; END IF;
  SELECT * INTO v_operation FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CARRIER_REVIEW_NOT_PENDING'; END IF;
  -- The open review row fn_mark_shipment_cancellation_review wrote. Without one, a
  -- resolved row means the decision was already taken, and no row means no review.
  SELECT * INTO v_review FROM public.shipment_cancellation_reviews
    WHERE shipment_id = p_shipment_id AND resolution IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.shipment_cancellation_reviews WHERE shipment_id = p_shipment_id) THEN
      RAISE EXCEPTION 'CARRIER_REVIEW_ALREADY_RESOLVED';
    END IF;
    RAISE EXCEPTION 'CARRIER_REVIEW_NOT_PENDING';
  END IF;
  IF v_operation.external_started_at IS NOT NULL THEN RAISE EXCEPTION 'CANCELLATION_EXTERNAL_ALREADY_STARTED'; END IF;
  IF v_shipment.status IS DISTINCT FROM 'preparing' THEN RAISE EXCEPTION 'SHIPMENT_NOT_CANCELABLE'; END IF;

  -- The carrier outcome comes from its own table, which its writer fills (#648).
  v_loss := CASE
    WHEN p_resolution <> 'refund_approved' OR EXISTS (
      SELECT 1 FROM public.shipment_carrier_cancellations
      WHERE shipment_id = p_shipment_id AND outcome = 'accepted')
      THEN v_operation.label_cost_loss_cents
    ELSE v_shipment.label_provider_cost_cents
  END;

  -- The decision is recorded only on the review row (#648); the label loss stays on the
  -- operation (S6).
  UPDATE public.shipment_cancellation_operations
    SET label_cost_loss_cents = v_loss
    WHERE shipment_id = p_shipment_id
    RETURNING * INTO v_operation;
  UPDATE public.shipment_cancellation_reviews
    SET resolution = p_resolution,
        resolved_at = clock_timestamp(),
        resolved_by = p_admin_id,
        resolution_note = v_note
    WHERE id = v_review.id
    RETURNING * INTO v_review;
  PERFORM internal.fn_assert_shipment_carrier_balance(p_shipment_id);

  RETURN jsonb_build_object(
    'review_resolution', v_review.resolution,
    'review_resolved_at', v_review.resolved_at,
    'review_resolved_by', v_review.resolved_by,
    'review_resolution_note', v_review.resolution_note,
    'label_cost_loss_cents', v_operation.label_cost_loss_cents);
END;
$function$;
