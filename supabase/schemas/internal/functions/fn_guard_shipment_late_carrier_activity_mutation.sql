CREATE OR REPLACE FUNCTION internal.fn_guard_shipment_late_carrier_activity_mutation()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  -- A late carrier activity is cancellation history: it is never deleted, and
  -- only its acknowledgement columns change, once.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'shipment_late_carrier_activities rows cannot be deleted';
  END IF;
  IF OLD.acknowledged_at IS NOT NULL THEN
    RAISE EXCEPTION 'an acknowledged late carrier activity cannot change';
  END IF;
  IF NEW.shipment_id IS DISTINCT FROM OLD.shipment_id
    OR NEW.first_activity_at IS DISTINCT FROM OLD.first_activity_at
    OR NEW.event_type IS DISTINCT FROM OLD.event_type THEN
    RAISE EXCEPTION 'an unacknowledged late carrier activity can only be acknowledged';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION "internal"."fn_guard_shipment_late_carrier_activity_mutation"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_guard_shipment_late_carrier_activity_mutation"() TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_guard_shipment_late_carrier_activity_mutation"() FROM PUBLIC, "anon", "authenticated", "service_role";
