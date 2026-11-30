-- Purge of public.shipment_tracking_events (#450, odd/tasks/table-retention.md
-- S4, S5, L14). The pg_cron job purge-shipment-tracking-events runs it daily.
--
-- Deletes the events of shipments whose closed_at is more than 5 years old,
-- oldest closed first, at most p_limit per call, skipping rows another
-- transaction holds. A shipment keeps every event while it has an event
-- received in the last 5 years (late carrier activity) or a dispute outside
-- resolved and rejected: on the shipment, on the event, or on its order with no
-- shipment_id. Returns the number of events deleted.
--
-- Grant review (AGENTS.md): SECURITY DEFINER with search_path '' because it
-- deletes from a table that no client role can write. Only pg_cron calls it,
-- as postgres, so EXECUTE is revoked from PUBLIC, anon, authenticated and
-- service_role and kept for postgres alone; no client and no Edge Function
-- calls it.
CREATE OR REPLACE FUNCTION internal.fn_purge_shipment_tracking_events (
  p_limit integer
)
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_deleted integer;
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 10000 THEN
    RAISE EXCEPTION 'INVALID_SHIPMENT_TRACKING_EVENTS_PURGE_LIMIT';
  END IF;

  WITH doomed AS (
    SELECT e.id
    FROM public.shipments s
    JOIN public.shipment_tracking_events e ON e.shipment_id = s.id
    WHERE s.closed_at < now() - interval '5 years'
      AND NOT EXISTS (
        SELECT 1
        FROM public.shipment_tracking_events recent
        WHERE recent.shipment_id = s.id
          AND recent.received_at >= now() - interval '5 years'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.disputes d
        WHERE (d.shipment_id = s.id
            OR d.id = e.dispute_id
            OR (d.shipment_id IS NULL AND d.order_id = s.order_id))
          AND d.status NOT IN ('resolved', 'rejected')
      )
    ORDER BY s.closed_at, e.id
    LIMIT p_limit
    FOR UPDATE OF e SKIP LOCKED
  )
  DELETE FROM public.shipment_tracking_events e
  USING doomed
  WHERE e.id = doomed.id;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$function$;

REVOKE ALL ON FUNCTION "internal"."fn_purge_shipment_tracking_events"(integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_purge_shipment_tracking_events"(integer) TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_purge_shipment_tracking_events"(integer) FROM PUBLIC, "anon", "authenticated", "service_role";
