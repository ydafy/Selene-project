-- Trigger function of shipments_set_closed_at (#450, odd/tasks/table-retention.md
-- S4, L14, L19), which fires before every insert and every update of status or
-- closed_at: stamps public.shipments.closed_at when a shipment enters completed,
-- cancelled or refunded, keeps the first close while it moves between those
-- statuses or a writer sets closed_at directly, and clears it while the shipment
-- is open. The value a writer sends is always ignored, so no RPC or direct
-- write can forget, backdate or forge the close.
--
-- Grant review (AGENTS.md): SECURITY INVOKER; a trigger runs its function
-- without an EXECUTE check, so EXECUTE is revoked from every role but postgres.
CREATE OR REPLACE FUNCTION internal.fn_set_shipment_closed_at()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  IF NEW.status NOT IN ('completed', 'cancelled', 'refunded') THEN
    NEW.closed_at := NULL;
  ELSIF TG_OP = 'UPDATE' AND OLD.status IN ('completed', 'cancelled', 'refunded') THEN
    NEW.closed_at := OLD.closed_at;
  ELSE
    NEW.closed_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION "internal"."fn_set_shipment_closed_at"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_set_shipment_closed_at"() TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_set_shipment_closed_at"() FROM PUBLIC, "anon", "authenticated", "service_role";
