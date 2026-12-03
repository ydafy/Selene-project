SET local check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.fn_acknowledge_shipment_late_carrier_activity (
  p_shipment_id uuid,
  p_admin_id    uuid,
  p_note        text
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_note TEXT := btrim(p_note);
  v_activity public.shipment_late_carrier_activities%ROWTYPE;
  v_already BOOLEAN := true;
  v_now TIMESTAMPTZ;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  -- Defense in depth: the admin id is stored as the reviewer, so it must be an active admin by
  -- the same rule as is_admin(), not only what the caller checked.
  IF p_admin_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.profiles_private
    WHERE id = p_admin_id AND role = 'admin' AND COALESCE(status::text, 'active') = 'active'
  ) THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED';
  END IF;
  IF v_note IS NULL OR v_note = '' OR char_length(v_note) > 200 THEN
    RAISE EXCEPTION 'INVALID_ACKNOWLEDGEMENT_NOTE';
  END IF;
  -- Same lock order as every cancellation writer: shipment, then the operation, then its
  -- late activity row.
  PERFORM 1 FROM public.shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHIPMENT_NOT_FOUND';
  END IF;

  PERFORM 1 FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id FOR UPDATE;
  SELECT * INTO v_activity FROM public.shipment_late_carrier_activities
    WHERE shipment_id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LATE_CARRIER_ACTIVITY_NOT_FOUND';
  END IF;

  IF v_activity.acknowledged_at IS NULL THEN
    -- While both copies exist (#648) the operation columns get the same acknowledgement.
    v_already := false;
    v_now := clock_timestamp();
    UPDATE public.shipment_cancellation_operations
      SET late_carrier_activity_acknowledged_at = v_now,
          late_carrier_activity_acknowledged_by = p_admin_id,
          late_carrier_activity_acknowledged_note = v_note
      WHERE shipment_id = p_shipment_id;
    UPDATE public.shipment_late_carrier_activities
      SET acknowledged_at = v_now,
          acknowledged_by = p_admin_id,
          acknowledged_note = v_note
      WHERE shipment_id = p_shipment_id
      RETURNING * INTO v_activity;
  END IF;

  RETURN jsonb_build_object(
    'acknowledged_at', v_activity.acknowledged_at,
    'acknowledged_by', v_activity.acknowledged_by,
    'acknowledged_note', v_activity.acknowledged_note,
    'already_acknowledged', v_already);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_record_tracking_event (
  p_shipment_id         uuid,
  p_dispute_id          uuid,
  p_event_type          public.shipment_tracking_event_type,
  p_event_at            timestamp with time zone,
  p_raw_status          text,
  p_location            text,
  p_status_description  text,
  p_carrier_name        text,
  p_webhook_delivery_id uuid,
  p_polling_run_id      uuid,
  p_transition          public.order_status
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
  AS $function$
DECLARE
  v_status public.order_status;
  v_event_id UUID;
  v_refund_started BOOLEAN;
  v_late_at TIMESTAMPTZ;
  v_now TIMESTAMPTZ;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT status INTO v_status FROM public.shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHIPMENT_NOT_FOUND';
  END IF;

  -- A started cancellation operation means a refund was requested: the shipment must end
  -- cancelled, so no scan moves its status. Same predicate as fn_begin_shipment_transfer,
  -- read after the shipment lock.
  SELECT EXISTS (
    SELECT 1 FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id AND external_started_at IS NOT NULL
  ) INTO v_refund_started;

  INSERT INTO public.shipment_tracking_events (
    shipment_id,
    dispute_id,
    event_type,
    event_at,
    raw_status,
    location,
    status_description,
    carrier_name,
    webhook_delivery_id,
    polling_run_id
  ) VALUES (
    p_shipment_id,
    p_dispute_id,
    p_event_type,
    p_event_at,
    p_raw_status,
    p_location,
    p_status_description,
    p_carrier_name,
    p_webhook_delivery_id,
    p_polling_run_id
  ) ON CONFLICT DO NOTHING
  RETURNING id INTO v_event_id;

  IF v_event_id IS NULL THEN
    RETURN jsonb_build_object('inserted', false, 'shipment_status', v_status);
  END IF;

  IF p_dispute_id IS NULL AND v_refund_started THEN
    -- No status change. The first scan that would have moved the shipment is recorded once on
    -- the operation so an admin can review the package that moved. While both copies exist
    -- (#648) it also goes to shipment_late_carrier_activities with the same values; the
    -- operation is locked after the shipment and before its late activity row.
    IF v_status IN ('preparing', 'shipped') AND p_transition IN ('shipped', 'delivered') THEN
      SELECT late_carrier_activity_at INTO v_late_at
        FROM public.shipment_cancellation_operations
        WHERE shipment_id = p_shipment_id FOR UPDATE;
      IF v_late_at IS NULL THEN
        v_now := clock_timestamp();
        UPDATE public.shipment_cancellation_operations
        SET late_carrier_activity_at = v_now,
            late_carrier_activity_event_type = p_event_type
        WHERE shipment_id = p_shipment_id;
        INSERT INTO public.shipment_late_carrier_activities (shipment_id, first_activity_at, event_type)
        VALUES (p_shipment_id, v_now, p_event_type);
      END IF;
    END IF;
  ELSIF p_dispute_id IS NULL AND v_status = 'preparing' AND p_transition = 'shipped' THEN
    UPDATE public.shipments
    SET status = 'shipped', shipped_at = p_event_at, updated_at = now()
    WHERE id = p_shipment_id;
    v_status := 'shipped';
    PERFORM public.fn_notify_shipment_milestone(p_shipment_id, 'shipment.in_transit');
  ELSIF p_dispute_id IS NULL AND v_status = 'shipped' AND p_transition = 'delivered' THEN
    UPDATE public.shipments
    SET status = 'delivered', delivered_at = p_event_at, updated_at = now()
    WHERE id = p_shipment_id;
    v_status := 'delivered';
    PERFORM public.fn_notify_shipment_milestone(p_shipment_id, 'shipment.delivered');
  ELSIF v_status = 'cancelled' THEN
    NULL;
  END IF;

  RETURN jsonb_build_object('inserted', true, 'event_id', v_event_id, 'shipment_status', v_status);
END;
$function$;

COMMENT ON FUNCTION "public"."fn_acknowledge_shipment_late_carrier_activity"(uuid, uuid, text) IS 'Service-only (SECURITY DEFINER): an active admin acknowledges carrier activity recorded after the cancellation refund started. Writes only the acknowledgement of the shipment_late_carrier_activities row and the matching operation columns, once, after locking the shipment and the operation; a repeat returns the stored acknowledgement. Moves no money and changes no shipment or order.';
