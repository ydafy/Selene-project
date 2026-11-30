CREATE OR REPLACE FUNCTION internal.fn_guard_shipment_cancellation_review_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  -- A review is cancellation history: it is never deleted, an open review can
  -- only be resolved, and once resolved its decision is final.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shipment_cancellation_reviews rows cannot be deleted';
  END IF;
  IF OLD.resolution IS NOT NULL THEN
    RAISE EXCEPTION 'a resolved shipment cancellation review cannot change';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.shipment_id IS DISTINCT FROM OLD.shipment_id
    OR NEW.reason IS DISTINCT FROM OLD.reason
    OR NEW.required_at IS DISTINCT FROM OLD.required_at THEN
    RAISE EXCEPTION 'an open shipment cancellation review can only be resolved';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION "internal"."fn_guard_shipment_cancellation_review_mutation"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_guard_shipment_cancellation_review_mutation"() TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_guard_shipment_cancellation_review_mutation"() FROM PUBLIC, "anon", "authenticated", "service_role";
