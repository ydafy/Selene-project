-- Purge of public.webhook_dlq (#450, odd/tasks/table-retention.md S3, S5). The
-- pg_cron job purge-webhook-dlq runs it hourly.
--
-- Deletes dead-letter rows whose created_at is more than 90 days old, resolved
-- or not (maintainer decision, L2), oldest first, at most p_limit per call,
-- skipping rows another transaction holds. Returns the number of rows deleted.
--
-- Grant review (AGENTS.md): SECURITY DEFINER with search_path '' because it
-- deletes from a table that no client role can write. Only pg_cron calls it,
-- as postgres, so EXECUTE is revoked from PUBLIC, anon, authenticated and
-- service_role and kept for postgres alone; no client and no Edge Function
-- calls it.
CREATE OR REPLACE FUNCTION internal.fn_purge_webhook_dlq (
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
    RAISE EXCEPTION 'INVALID_WEBHOOK_DLQ_PURGE_LIMIT';
  END IF;

  WITH doomed AS (
    SELECT d.id
    FROM public.webhook_dlq d
    WHERE d.created_at < now() - interval '90 days'
    ORDER BY d.created_at
    LIMIT p_limit
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.webhook_dlq d
  USING doomed
  WHERE d.id = doomed.id;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$function$;

REVOKE ALL ON FUNCTION "internal"."fn_purge_webhook_dlq"(integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_purge_webhook_dlq"(integer) TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_purge_webhook_dlq"(integer) FROM PUBLIC, "anon", "authenticated", "service_role";
