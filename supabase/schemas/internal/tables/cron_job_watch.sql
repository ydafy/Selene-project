CREATE TABLE "internal"."cron_job_watch" (
  "jobname"         text                     NOT NULL,
  "first_seen_at"   timestamp with time zone NOT NULL DEFAULT now(),
  "reported_at"     timestamp with time zone,
  "jobid"           bigint                   NOT NULL,
  "observed_reason" text,
  "observed_since"  timestamp with time zone,
  CONSTRAINT "cron_job_watch_pkey" PRIMARY KEY (jobname),
  CONSTRAINT "cron_job_watch_observed_reason_check"
    CHECK (observed_reason IN ('failed', 'overdue', 'unsupported-schedule')),
  CONSTRAINT "cron_job_watch_observed_pair_check"
    CHECK ((observed_reason IS NULL) = (observed_since IS NULL)),
  CONSTRAINT "cron_job_watch_reported_occurrence_check"
    CHECK (observed_reason IS NOT NULL OR reported_at IS NULL)
);

ALTER TABLE "internal"."cron_job_watch"
  ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "internal"."cron_job_watch" IS 'cron-watchdog state per active cron job: its pg_cron jobid, when the watchdog first saw it, the lasting condition it observes now (one occurrence: observed_reason since observed_since) and when Sentry accepted a report of that occurrence (#620, #853). A job recreated under the same name has a new jobid and starts over (#852). Retention: bounded: one row per active cron job; fn_cron_watch_sync deletes rows of jobs that are gone.';

COMMENT ON COLUMN "internal"."cron_job_watch"."jobid" IS 'pg_cron jobid of the job the row describes. Unscheduling and scheduling a job again under the same name gives it a new jobid and no run history, so fn_cron_watch_sync treats a changed jobid as a new job (fresh first_seen_at, occurrence and reported_at cleared) and fn_cron_health returns first_seen_at only for the same jobid (#852).';

COMMENT ON COLUMN "internal"."cron_job_watch"."observed_reason" IS 'Lasting condition the watchdog observes now (failed, overdue or unsupported-schedule), NULL while the job is healthy. A changed reason is a new occurrence: fn_cron_watch_sync sets observed_since = now() and clears reported_at (#853).';

COMMENT ON COLUMN "internal"."cron_job_watch"."observed_since" IS 'When the current occurrence started (fn_cron_watch_sync saw observed_reason first). With observed_reason it identifies the occurrence that fn_cron_watch_mark_reported must match (compare-and-set, #851).';

COMMENT ON COLUMN "internal"."cron_job_watch"."reported_at" IS 'When Sentry accepted a report of the current occurrence (set by fn_cron_watch_mark_reported); NULL while that occurrence is undelivered. fn_cron_watch_sync reports the occurrence again while it is NULL or 24 hours old.';

-- cron-watchdog state (odd/tasks/sentry-observability.md S9, T11; S11, T18,
-- T19). Only fn_cron_health (reads first_seen_at), fn_cron_watch_sync (adds,
-- deletes, resets rows and records or clears occurrences) and
-- fn_cron_watch_mark_reported (records delivered reports), all SECURITY
-- DEFINER owned by postgres, touch it, so no client role and not service_role
-- hold a privilege on it.
REVOKE ALL ON TABLE "internal"."cron_job_watch" FROM PUBLIC, "anon", "authenticated", "service_role";
