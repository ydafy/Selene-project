SET local check_function_bodies = off;

CREATE OR REPLACE FUNCTION internal.fn_refuse_record_change()
  RETURNS TRIGGER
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

CREATE TRIGGER trg_shipment_carrier_cancellations_written_once
  BEFORE DELETE OR UPDATE ON public.shipment_carrier_cancellations
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_refuse_record_change();

CREATE TRIGGER trg_shipment_refund_escalations_written_once
  BEFORE DELETE OR UPDATE ON public.shipment_refund_escalations
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_refuse_record_change();

COMMENT ON TABLE "public"."shipment_carrier_cancellations" IS 'The carrier''s answer to the label cancellation of a preparing-timeout cancellation operation, written once by fn_record_shipment_carrier_cancellation (docs/specs/money-core.md, "Carrier cancellation, review, and late carrier activity"). Triggers refuse UPDATE, DELETE and TRUNCATE. Retention: kept forever: money history.';

COMMENT ON TABLE "public"."shipment_refund_escalations" IS 'When automatic recovery of a started cancellation refund gave up, once per operation, written by fn_escalate_shipment_cancellation (docs/specs/money-core.md, "Escalation and manual repayment"). The row stays as history after a resolution; triggers refuse UPDATE, DELETE and TRUNCATE. Retention: kept forever: money history.';

REVOKE ALL ON FUNCTION "internal"."fn_refuse_record_change"() FROM PUBLIC;
