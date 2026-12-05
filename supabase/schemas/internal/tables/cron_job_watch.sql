CREATE TABLE "internal"."cron_job_watch" (
  "jobname"         text                     NOT NULL,
  "first_seen_at"   timestamp with time zone NOT NULL DEFAULT now(),
  "reported_reason" text,
  "reported_at"     timestamp with time zone,
  CONSTRAINT "cron_job_watch_pkey" PRIMARY KEY (jobname),
  CONSTRAINT "cron_job_watch_reported_reason_check"
    CHECK (reported_reason IN ('failed', 'overdue', 'unsupported-schedule')),
  CONSTRAINT "cron_job_watch_reported_pair_check"
    CHECK ((reported_reason IS NULL) = (reported_at IS NULL))
);

ALTER TABLE "internal"."cron_job_watch"
  ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "internal"."cron_job_watch" IS 'cron-watchdog state per active cron job: when the watchdog first saw it and the lasting condition it last reported (#620). Retention: bounded: one row per active cron job; fn_cron_watch_sync deletes rows of jobs that are gone.';

-- cron-watchdog state (odd/tasks/sentry-observability.md S9, T11). Only
-- fn_cron_health (reads first_seen_at), fn_cron_watch_sync (adds, deletes and
-- clears rows) and fn_cron_watch_mark_reported (records delivered reports), all
-- SECURITY DEFINER owned by postgres, touch it, so no client role and not
-- service_role hold a privilege on it.
REVOKE ALL ON TABLE "internal"."cron_job_watch" FROM PUBLIC, "anon", "authenticated", "service_role";
