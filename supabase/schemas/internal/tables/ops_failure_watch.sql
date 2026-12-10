CREATE TABLE "internal"."ops_failure_watch" (
  "source"           text                     NOT NULL,
  "code"             text                     NOT NULL,
  "subject"          text                     NOT NULL,
  "first_seen_at"    timestamp with time zone NOT NULL,
  "last_seen_at"     timestamp with time zone NOT NULL,
  "unreported_count" integer                  NOT NULL,
  "last_context"     jsonb                    NOT NULL,
  "reported_at"      timestamp with time zone,
  CONSTRAINT "ops_failure_watch_pkey" PRIMARY KEY (source, code, subject),
  CONSTRAINT "ops_failure_watch_unreported_count_check" CHECK ((unreported_count >= 0)),
  CONSTRAINT "ops_failure_watch_seen_order_check" CHECK ((last_seen_at >= first_seen_at)),
  CONSTRAINT "ops_failure_watch_last_context_check" CHECK ((jsonb_typeof(last_context) = 'object'::text))
);

ALTER TABLE "internal"."ops_failure_watch"
  ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "internal"."ops_failure_watch" IS 'cron-watchdog report state per repeated ops failure (#913): the internal.ops_failures rows of one (source, code, subject) folded into one row, with when it was first and last seen, the rows not yet reported to Sentry, the newest context, and when Sentry accepted the last report. subject is the first of shipment_id, dispute_id, order_id, seller_id, product_id, target_id in the row context, as key:value, or empty. Retention: bounded: fn_ops_failures_sync deletes a row once all its failures were reported and none came for a day.';

COMMENT ON COLUMN "internal"."ops_failure_watch"."unreported_count" IS 'internal.ops_failures rows folded in since the last report Sentry accepted. fn_ops_failures_sync reports the failure while this is above 0 and reported_at is NULL or 24 hours old; fn_ops_failures_mark_reported subtracts the rows a delivered report stood for.';

COMMENT ON COLUMN "internal"."ops_failure_watch"."reported_at" IS 'When Sentry accepted the last report of this failure (set by fn_ops_failures_mark_reported), NULL until one was. The mark is a compare-and-set on this value, so a late or repeated mark changes nothing.';

-- cron-watchdog state (odd/tasks/sentry-observability.md S13, T26). Growth
-- (docs/conventions.md, "Design target"): one row per distinct failing
-- (source, code, subject) of the last day or so; normally none. Only
-- fn_ops_failures_sync (adds, folds into and deletes rows) and
-- fn_ops_failures_mark_reported (records delivered reports), both SECURITY
-- DEFINER owned by postgres, touch it, so no client role and not service_role
-- hold a privilege on it.
REVOKE ALL ON TABLE "internal"."ops_failure_watch" FROM PUBLIC, "anon", "authenticated", "service_role";
