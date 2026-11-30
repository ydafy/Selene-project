SET local check_function_bodies = off;

DROP TRIGGER "trg_refund_events_no_truncate" ON "internal"."refund_events";

DROP TRIGGER "trg_refunds_no_truncate" ON "public"."refunds";

DROP FUNCTION "internal"."fn_refuse_refund_truncate"();

CREATE OR REPLACE FUNCTION internal.fn_refuse_record_truncate()
  RETURNS TRIGGER
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
BEGIN
  -- The refund and cancellation records are money history kept forever: their
  -- row triggers refuse DELETE, and this statement trigger refuses TRUNCATE.
  RAISE EXCEPTION '%.% cannot be truncated', TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$function$;

CREATE TRIGGER trg_refund_events_no_truncate
  BEFORE TRUNCATE ON internal.refund_events
  FOR EACH STATEMENT
  EXECUTE FUNCTION internal.fn_refuse_record_truncate();

CREATE TRIGGER trg_refunds_no_truncate
  BEFORE TRUNCATE ON public.refunds
  FOR EACH STATEMENT
  EXECUTE FUNCTION internal.fn_refuse_record_truncate();

CREATE TRIGGER trg_shipment_refund_escalations_no_truncate
  BEFORE TRUNCATE ON public.shipment_refund_escalations
  FOR EACH STATEMENT
  EXECUTE FUNCTION internal.fn_refuse_record_truncate();

CREATE TRIGGER trg_shipment_refund_resolutions_no_truncate
  BEFORE TRUNCATE ON public.shipment_refund_resolutions
  FOR EACH STATEMENT
  EXECUTE FUNCTION internal.fn_refuse_record_truncate();

REVOKE ALL ON FUNCTION "internal"."fn_refuse_record_truncate"() FROM PUBLIC;
