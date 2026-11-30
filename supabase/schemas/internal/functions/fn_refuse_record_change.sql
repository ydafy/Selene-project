CREATE OR REPLACE FUNCTION internal.fn_refuse_record_change()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  -- Some cancellation records are written once and kept forever as money
  -- history: this row trigger refuses UPDATE and DELETE on them, and
  -- fn_refuse_record_truncate refuses TRUNCATE.
  RAISE EXCEPTION '%.% rows cannot change', TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$function$;

REVOKE ALL ON FUNCTION "internal"."fn_refuse_record_change"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_refuse_record_change"() TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_refuse_record_change"() FROM PUBLIC, "anon", "authenticated", "service_role";
