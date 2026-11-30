CREATE OR REPLACE FUNCTION internal.fn_refuse_record_truncate()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  -- The refund and cancellation records are money history kept forever: their
  -- row triggers refuse DELETE, and this statement trigger refuses TRUNCATE.
  RAISE EXCEPTION '%.% cannot be truncated', TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$function$;

REVOKE ALL ON FUNCTION "internal"."fn_refuse_record_truncate"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_refuse_record_truncate"() TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_refuse_record_truncate"() FROM PUBLIC, "anon", "authenticated", "service_role";
