SET local check_function_bodies = off;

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

CREATE INDEX webhook_dlq_created_at_idx ON public.webhook_dlq USING btree (created_at);

COMMENT ON TABLE "public"."webhook_dlq" IS 'Dead-letter queue of Stripe webhook events the handler could not process. Retention: purged by purge-webhook-dlq (rows 90 days after created_at, resolved or not).';

REVOKE ALL ON FUNCTION "internal"."fn_purge_webhook_dlq"(integer) FROM PUBLIC;

SELECT cron.schedule_in_database('purge-webhook-dlq', '50 * * * *', 'select internal.fn_purge_webhook_dlq(5000)', 'postgres', NULL, true);
