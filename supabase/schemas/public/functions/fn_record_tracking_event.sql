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
  v_started_at TIMESTAMPTZ;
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
    -- No status change. The first scan that would have moved the shipment is recorded once in
    -- shipment_late_carrier_activities so an admin can review the package that moved (#648).
    -- Lock order: the shipment, then the operation, then its activity row. Activity is recorded
    -- only after the refund started, read again under the operation lock; the existing row, if
    -- any, keeps the first scan.
    IF v_status IN ('preparing', 'shipped') AND p_transition IN ('shipped', 'delivered') THEN
      SELECT external_started_at INTO v_started_at
        FROM public.shipment_cancellation_operations
        WHERE shipment_id = p_shipment_id FOR UPDATE;
      IF v_started_at IS NOT NULL THEN
        INSERT INTO public.shipment_late_carrier_activities (shipment_id, first_activity_at, event_type)
        VALUES (p_shipment_id, clock_timestamp(), p_event_type)
        ON CONFLICT (shipment_id) DO NOTHING;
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

GRANT EXECUTE
  ON FUNCTION "public"."fn_record_tracking_event"(uuid, uuid, public.shipment_tracking_event_type, timestamp
    WITH time zone, text, text, text, text, uuid, uuid, public.order_status)
  TO "service_role";

REVOKE ALL
  ON FUNCTION "public"."fn_record_tracking_event"(uuid, uuid, public.shipment_tracking_event_type, timestamp
    WITH time zone, text, text, text, text, uuid, uuid, public.order_status)
  FROM "postgres";

GRANT EXECUTE
  ON FUNCTION "public"."fn_record_tracking_event"(uuid, uuid, public.shipment_tracking_event_type, timestamp
    WITH time zone, text, text, text, text, uuid, uuid, public.order_status)
  TO "postgres";

REVOKE ALL
  ON FUNCTION "public"."fn_record_tracking_event"(uuid, uuid, public.shipment_tracking_event_type, timestamp
    WITH time zone, text, text, text, text, uuid, uuid, public.order_status)
  FROM PUBLIC, "anon", "authenticated";
