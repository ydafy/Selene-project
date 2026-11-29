CREATE TABLE "internal"."refund_events" (
  "id"              uuid                     NOT NULL DEFAULT gen_random_uuid(),
  "refund_id"       uuid                     NOT NULL,
  "from_status"     public.refund_status,
  "to_status"       public.refund_status     NOT NULL,
  "failure_reason"  text,
  "stripe_event_id" text,
  "stripe_created"  timestamp with time zone,
  "recorded_by"     text                     NOT NULL,
  "recorded_at"     timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT "refund_events_pkey" PRIMARY KEY (id),
  CONSTRAINT "refund_events_refund_id_to_status_key" UNIQUE (refund_id, to_status),
  CONSTRAINT "refund_events_stripe_event_id_key" UNIQUE (stripe_event_id),
  CONSTRAINT "refund_events_status_changes" CHECK ((from_status IS DISTINCT FROM to_status)),
  CONSTRAINT "refund_events_failure_reason_only_failed" CHECK (((failure_reason IS NULL) OR (to_status = 'failed'::public.refund_status))),
  CONSTRAINT "refund_events_recorded_by_check" CHECK ((length(btrim(recorded_by)) > 0)),
  CONSTRAINT "refund_events_refund_id_fkey" FOREIGN KEY (refund_id) REFERENCES public.refunds(id) ON DELETE RESTRICT
);

ALTER TABLE "internal"."refund_events"
  ENABLE ROW LEVEL SECURITY;

CREATE TRIGGER trg_refund_events_append_only
  BEFORE DELETE OR UPDATE ON internal.refund_events
  FOR EACH ROW
  EXECUTE FUNCTION internal.fn_prevent_refund_event_mutation();

CREATE TRIGGER trg_refund_events_no_truncate
  BEFORE TRUNCATE ON internal.refund_events
  FOR EACH STATEMENT
  EXECUTE FUNCTION internal.fn_refuse_refund_truncate();

COMMENT ON COLUMN "internal"."refund_events"."recorded_by" IS 'The SQL function that appended the row.';

COMMENT ON COLUMN "internal"."refund_events"."stripe_created" IS 'Stripe event.created of the webhook event that reported the change; NULL when no webhook reported it.';

COMMENT ON COLUMN "internal"."refund_events"."stripe_event_id" IS 'Stripe event.id that reported the change; a repeated event id appends nothing.';

COMMENT ON TABLE "internal"."refund_events" IS 'Append-only status history of public.refunds, one row per status change; refunds.status is its projection. Written only by internal.fn_append_refund_event. Kept forever with its refund. Retention: kept forever: money history.';

-- Server-only machinery: only SECURITY DEFINER functions owned by postgres
-- read or write it, so no client role and not service_role hold a privilege on it.
REVOKE ALL ON TABLE "internal"."refund_events" FROM PUBLIC, "anon", "authenticated", "service_role";
