SET local check_function_bodies = off;

ALTER TABLE "public"."shipments"
  ADD COLUMN "closed_at" timestamp WITH time zone;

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

CREATE OR REPLACE FUNCTION internal.fn_set_shipment_closed_at()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  IF NEW.status NOT IN ('completed', 'cancelled', 'refunded') THEN
    NEW.closed_at := NULL;
  ELSIF TG_OP = 'UPDATE' AND OLD.status IN ('completed', 'cancelled', 'refunded') THEN
    NEW.closed_at := OLD.closed_at;
  ELSE
    NEW.closed_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

ALTER TABLE "public"."shipments"
  ADD CONSTRAINT "shipments_closed_at_terminal_check"
    CHECK (((closed_at IS NULL) OR (status = ANY (ARRAY['completed'::public.order_status, 'cancelled'::public.order_status, 'refunded'::public.order_status]))));

CREATE INDEX shipments_closed_at_idx ON public.shipments USING btree (closed_at)
  WHERE (closed_at IS NOT NULL);

CREATE TRIGGER shipments_set_closed_at
  BEFORE INSERT OR UPDATE OF status ON public.shipments
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_set_shipment_closed_at();

COMMENT ON COLUMN "public"."shipments"."closed_at" IS 'When the shipment entered completed, cancelled or refunded. Set by the shipments_set_closed_at trigger, kept while the shipment moves between those statuses, cleared if it leaves them. NULL for shipments closed before #450 T4 (no backfill before go-live, odd/tasks/table-retention.md L16). The purge of shipment_tracking_events counts its 5 years from here.';

COMMENT ON TABLE "public"."shipment_tracking_events" IS 'Retention: purged by purge-shipment-tracking-events 5 years after shipments.closed_at, unless the shipment has an open dispute or an event received in the last 5 years.';

REVOKE ALL ON FUNCTION "internal"."fn_purge_shipment_tracking_events"(integer) FROM PUBLIC;

REVOKE ALL ON FUNCTION "internal"."fn_set_shipment_closed_at"() FROM PUBLIC;

SELECT cron.schedule_in_database('purge-shipment-tracking-events', '20 4 * * *', 'select internal.fn_purge_shipment_tracking_events(10000)', 'postgres', NULL, true);
