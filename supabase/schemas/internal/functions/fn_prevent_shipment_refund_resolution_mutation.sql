CREATE OR REPLACE FUNCTION internal.fn_prevent_shipment_refund_resolution_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  RAISE EXCEPTION 'shipment_refund_resolutions is final and immutable';
END;
$function$;

REVOKE ALL ON FUNCTION "internal"."fn_prevent_shipment_refund_resolution_mutation"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_prevent_shipment_refund_resolution_mutation"() TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_prevent_shipment_refund_resolution_mutation"() FROM PUBLIC, "anon", "authenticated", "service_role";
