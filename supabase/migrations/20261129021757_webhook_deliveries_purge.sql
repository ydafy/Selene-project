SET local check_function_bodies = off;

ALTER TABLE "public"."shipment_tracking_events"
  DROP CONSTRAINT "shipment_tracking_events_webhook_delivery_id_fkey";

CREATE OR REPLACE FUNCTION internal.fn_purge_webhook_deliveries (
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
    RAISE EXCEPTION 'INVALID_WEBHOOK_PURGE_LIMIT';
  END IF;

  WITH doomed AS (
    SELECT d.id
    FROM internal.webhook_deliveries d
    WHERE d.state IN ('processed', 'failed')
      AND d.received_at < now() - interval '90 days'
    ORDER BY d.received_at
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM internal.webhook_deliveries d
  USING doomed
  WHERE d.id = doomed.id;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$function$;

ALTER TABLE "public"."shipment_tracking_events"
  ADD CONSTRAINT "shipment_tracking_events_webhook_delivery_id_fkey" FOREIGN KEY (webhook_delivery_id) REFERENCES internal.webhook_deliveries(id) ON DELETE SET NULL;

CREATE INDEX webhook_deliveries_purge_idx ON internal.webhook_deliveries USING btree (received_at)
  WHERE (state = ANY (ARRAY['processed'::text, 'failed'::text]));

COMMENT ON TABLE "internal"."webhook_deliveries" IS 'Inbox of provider webhook deliveries, one row per provider and delivery id. Only fn_claim_envia_webhook_delivery and fn_mark_webhook_delivery (SECURITY DEFINER) reach it. Retention: purged by purge-webhook-deliveries (processed and failed rows 90 days after received_at; received rows stay).';

REVOKE ALL ON FUNCTION "internal"."fn_purge_webhook_deliveries"(integer) FROM PUBLIC;

SELECT cron.schedule_in_database('purge-webhook-deliveries', '40 * * * *', 'select internal.fn_purge_webhook_deliveries(5000)', 'postgres', NULL, true);
