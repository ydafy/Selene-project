-- Purge of internal.webhook_deliveries (#450, odd/tasks/table-retention.md S2,
-- S5). The pg_cron job purge-webhook-deliveries runs it hourly.
--
-- Deletes processed and failed deliveries whose received_at is more than 90
-- days old, oldest first, at most p_limit per call, skipping rows another
-- transaction holds. Rows in state received are never purged: one stuck there
-- means a crashed handler and must stay visible. A tracking event that names a
-- purged delivery keeps its row with webhook_delivery_id set to NULL (the FK is
-- ON DELETE SET NULL). Returns the number of rows deleted.
--
-- Grant review (AGENTS.md): SECURITY DEFINER with search_path '' because it
-- deletes from an internal table that no client role can reach. Only pg_cron
-- calls it, as postgres, so EXECUTE is revoked from PUBLIC, anon,
-- authenticated and service_role and kept for postgres alone; no client and
-- no Edge Function calls it.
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

REVOKE ALL ON FUNCTION "internal"."fn_purge_webhook_deliveries"(integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_purge_webhook_deliveries"(integer) TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_purge_webhook_deliveries"(integer) FROM PUBLIC, "anon", "authenticated", "service_role";
