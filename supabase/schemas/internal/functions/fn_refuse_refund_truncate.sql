CREATE OR REPLACE FUNCTION internal.fn_refuse_refund_truncate()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  -- public.refunds and internal.refund_events are money history kept forever:
  -- their row triggers refuse DELETE, and this statement trigger refuses TRUNCATE.
  RAISE EXCEPTION '%.% cannot be truncated', TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$function$;

REVOKE ALL ON FUNCTION "internal"."fn_refuse_refund_truncate"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_refuse_refund_truncate"() TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_refuse_refund_truncate"() FROM PUBLIC, "anon", "authenticated", "service_role";
