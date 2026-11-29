CREATE OR REPLACE FUNCTION internal.fn_prevent_refund_event_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  RAISE EXCEPTION 'refund_events is append-only and immutable';
END;
$function$;

REVOKE ALL ON FUNCTION "internal"."fn_prevent_refund_event_mutation"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_prevent_refund_event_mutation"() TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_prevent_refund_event_mutation"() FROM PUBLIC, "anon", "authenticated", "service_role";
