SET local check_function_bodies = off;

CREATE TABLE "public"."shipment_late_carrier_activities" (
  "shipment_id"       uuid                                NOT NULL,
  "first_activity_at" timestamp with time zone            NOT NULL,
  "event_type"        public.shipment_tracking_event_type NOT NULL,
  "acknowledged_at"   timestamp with time zone,
  "acknowledged_by"   uuid,
  "acknowledged_note" text,
  CONSTRAINT "shipment_late_carrier_activities_ack_after_activity" CHECK (((acknowledged_at IS NULL) OR (acknowledged_at >= first_activity_at))),
  CONSTRAINT "shipment_late_carrier_activities_ack_note_format"
    CHECK
    (((acknowledged_note IS NULL) OR ((acknowledged_note = btrim(acknowledged_note)) AND ((char_length(acknowledged_note) >= 1) AND (char_length(acknowledged_note) <= 200))))),
  CONSTRAINT "shipment_late_carrier_activities_ack_recorded"
    CHECK ((((acknowledged_at IS NULL) = (acknowledged_by IS NULL)) AND ((acknowledged_at IS NULL) = (acknowledged_note IS NULL)))),
  CONSTRAINT "shipment_late_carrier_activities_pkey" PRIMARY KEY (shipment_id)
);

ALTER TABLE "public"."shipment_late_carrier_activities"
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."shipment_late_carrier_activities" FROM "service_role", "anon", "authenticated";

CREATE OR REPLACE FUNCTION internal.fn_guard_shipment_late_carrier_activity_mutation()
  RETURNS TRIGGER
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

ALTER TABLE "public"."shipment_late_carrier_activities"
  ADD CONSTRAINT "shipment_late_carrier_activities_acknowledged_by_fkey" FOREIGN KEY (acknowledged_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;

ALTER TABLE "public"."shipment_late_carrier_activities"
  ADD CONSTRAINT "shipment_late_carrier_activities_shipment_id_fkey" FOREIGN KEY (shipment_id) REFERENCES public.shipment_cancellation_operations(shipment_id) ON DELETE RESTRICT;

CREATE INDEX shipment_late_carrier_activities_acknowledged_by_idx ON public.shipment_late_carrier_activities USING btree (acknowledged_by)
  WHERE (acknowledged_by IS NOT NULL);

CREATE TRIGGER trg_shipment_late_carrier_activities_ack_once
  BEFORE DELETE OR UPDATE ON public.shipment_late_carrier_activities
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_guard_shipment_late_carrier_activity_mutation();

CREATE TRIGGER trg_shipment_late_carrier_activities_no_truncate
  BEFORE TRUNCATE ON public.shipment_late_carrier_activities
  FOR EACH STATEMENT
  EXECUTE FUNCTION internal.fn_refuse_record_truncate();

COMMENT ON COLUMN "public"."shipment_late_carrier_activities"."acknowledged_at" IS 'When an admin acknowledged the activity. Set once by fn_acknowledge_shipment_late_carrier_activity; NULL together with the by and note columns.';

COMMENT ON COLUMN "public"."shipment_late_carrier_activities"."acknowledged_note" IS 'Admin-provided note, 1-200 characters, trimmed. Kept together with acknowledged_at.';

COMMENT ON COLUMN "public"."shipment_late_carrier_activities"."event_type" IS 'Event type of the first scan that would have advanced the shipment after the refund started.';

COMMENT ON COLUMN "public"."shipment_late_carrier_activities"."first_activity_at" IS 'When that first scan arrived. The shipment status is not changed by the scan.';

COMMENT ON TABLE "public"."shipment_late_carrier_activities" IS 'Carrier activity recorded after a cancellation refund started, once per shipment by fn_record_tracking_event, only while the operation''s external_started_at is set (docs/specs/money-core.md, "Carrier cancellation, review, and late carrier activity"). Only the acknowledgement columns change, once; triggers refuse DELETE and TRUNCATE. Retention: kept forever: money history.';

REVOKE ALL ON FUNCTION "internal"."fn_guard_shipment_late_carrier_activity_mutation"() FROM PUBLIC;

REVOKE ALL ON TABLE "public"."shipment_late_carrier_activities" FROM "postgres";

GRANT DELETE, INSERT, MAINTAIN, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON TABLE "public"."shipment_late_carrier_activities" TO "postgres";
