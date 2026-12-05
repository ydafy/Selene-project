SET local check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.fn_list_shipment_late_carrier_activity()
  RETURNS TABLE (
    shipment_id                      uuid,
    order_id                         uuid,
    seller_id                        uuid,
    tracking_number                  text,
    carrier                          text,
    shipment_status                  public.order_status,
    source                           text,
    refund_status                    text,
    late_carrier_activity_at         timestamp with time zone,
    late_carrier_activity_event_type public.shipment_tracking_event_type
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
#variable_conflict use_column
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  -- One statement, so the activity, its operation and the operation's newest refund (highest
  -- recorded_seq) come from one snapshot.
  RETURN QUERY
  SELECT o.shipment_id, o.order_id, s.seller_id, s.tracking_number, s.carrier, s.status,
         o.source, r.status::TEXT, la.first_activity_at, la.event_type
  FROM public.shipment_late_carrier_activities la
  JOIN public.shipment_cancellation_operations o ON o.shipment_id = la.shipment_id
  JOIN public.shipments s ON s.id = o.shipment_id
  LEFT JOIN LATERAL (
    SELECT rf.status FROM public.refunds rf
    WHERE rf.cancellation_operation_id = o.shipment_id
    ORDER BY rf.recorded_seq DESC LIMIT 1
  ) r ON true
  WHERE la.acknowledged_at IS NULL
  ORDER BY la.first_activity_at ASC, o.shipment_id ASC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_list_shipment_refund_problems()
  RETURNS TABLE (
    shipment_id           uuid,
    order_id              uuid,
    buyer_id              uuid,
    shipment_status       text,
    kind                  text,
    refund_id             text,
    refund_failure_reason text,
    amount_owed_cents     bigint,
    payment_intent_id     text,
    since                 timestamp with time zone
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
#variable_conflict use_column
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  -- One statement, so the operation and its records come from one snapshot. The operation's
  -- newest refund (highest recorded_seq) decides the problem; an operation with no refund is a
  -- problem once it is escalated; a resolution record closes it. Dispute refunds of the same
  -- shipment are not the operation's (cancellation_operation_id is NULL on them).
  RETURN QUERY
  SELECT p.shipment_id, p.order_id, p.buyer_id, p.shipment_status, p.kind, p.refund_id,
         p.refund_failure_reason, p.amount_owed_cents, p.payment_intent_id, p.since
  FROM (
    SELECT o.shipment_id,
           o.order_id,
           ord.buyer_id,
           s.status::TEXT AS shipment_status,
           CASE
             WHEN r.status = 'failed' THEN 'refund_failed'
             WHEN r.status = 'canceled' THEN 'refund_canceled'
             WHEN e.reason = 'refund_not_found' THEN 'refund_not_found'
             ELSE 'refund_ambiguous'
           END AS kind,
           r.stripe_refund_id AS refund_id,
           r.failure_reason AS refund_failure_reason,
           (o.refund_request->>'amount')::BIGINT AS amount_owed_cents,
           o.refund_request->>'payment_intent' AS payment_intent_id,
           CASE WHEN r.status IS NULL THEN e.escalated_at ELSE r.status_updated_at END AS since
    FROM public.shipment_cancellation_operations o
    JOIN public.shipments s ON s.id = o.shipment_id
    JOIN public.orders ord ON ord.id = o.order_id
    LEFT JOIN LATERAL (
      SELECT rf.stripe_refund_id, rf.status, rf.failure_reason, rf.status_updated_at
      FROM public.refunds rf
      WHERE rf.cancellation_operation_id = o.shipment_id
      ORDER BY rf.recorded_seq DESC LIMIT 1
    ) r ON true
    LEFT JOIN public.shipment_refund_escalations e ON e.shipment_id = o.shipment_id
    WHERE NOT EXISTS (SELECT 1 FROM public.shipment_refund_resolutions x WHERE x.shipment_id = o.shipment_id)
      AND o.external_started_at IS NOT NULL
      AND (
        r.status IN ('failed', 'canceled')
        OR (r.status IS NULL AND e.shipment_id IS NOT NULL)
      )
  ) p
  ORDER BY p.since ASC, p.shipment_id ASC;
END;
$function$;
