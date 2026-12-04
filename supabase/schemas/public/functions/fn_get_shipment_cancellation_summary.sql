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
  -- operation's newest refund (highest recorded_seq) decides the refund state and time; a resolution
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
    ORDER BY rf.recorded_seq DESC LIMIT 1
  ) r ON true
  -- The buyer comes from the order recorded on the operation, not the shipment's current link.
  JOIN public.orders ord ON ord.id = o.order_id
  WHERE o.shipment_id = p_shipment_id
    AND auth.uid() IS NOT NULL
    AND (ord.buyer_id = auth.uid() OR s.seller_id = auth.uid());
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_get_shipment_cancellation_summary"(uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION "public"."fn_get_shipment_cancellation_summary"(uuid) TO "service_role";

COMMENT ON FUNCTION "public"."fn_get_shipment_cancellation_summary"(uuid) IS 'Participant read (SECURITY DEFINER): source and coarse refund state of one shipment cancellation, only for its buyer or seller; zero rows for anyone else.';

REVOKE ALL ON FUNCTION "public"."fn_get_shipment_cancellation_summary"(uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_get_shipment_cancellation_summary"(uuid) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_get_shipment_cancellation_summary"(uuid) FROM PUBLIC, "anon";
