CREATE OR REPLACE FUNCTION internal.fn_guard_refund_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  -- A refund is money history: it is never deleted, and only its status
  -- projection (written by internal.fn_append_refund_event) changes.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'refunds rows cannot be deleted';
  END IF;
  -- Every column but the projection, so a column added later is covered too.
  IF (to_jsonb(NEW) - ARRAY['status', 'failure_reason', 'status_updated_at'])
     IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'failure_reason', 'status_updated_at']) THEN
    RAISE EXCEPTION 'only status, failure_reason and status_updated_at of a refund can change';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION "internal"."fn_guard_refund_mutation"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_guard_refund_mutation"() TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_guard_refund_mutation"() FROM PUBLIC, "anon", "authenticated", "service_role";
