CREATE TABLE "internal"."cron_job_watch" (
  "jobname"         text                     NOT NULL,
  "first_seen_at"   timestamp with time zone NOT NULL DEFAULT now(),
  "reported_reason" text,
  "reported_at"     timestamp with time zone,
  "jobid"           bigint                   NOT NULL,
  CONSTRAINT "cron_job_watch_pkey" PRIMARY KEY (jobname),
  CONSTRAINT "cron_job_watch_reported_reason_check"
    CHECK (reported_reason IN ('failed', 'overdue', 'unsupported-schedule')),
  CONSTRAINT "cron_job_watch_reported_pair_check"
    CHECK ((reported_reason IS NULL) = (reported_at IS NULL))
);

ALTER TABLE "internal"."cron_job_watch"
  ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "internal"."cron_job_watch" IS 'cron-watchdog state per active cron job: its pg_cron jobid, when the watchdog first saw it and the lasting condition it last reported (#620). A job recreated under the same name has a new jobid and starts over (#852). Retention: bounded: one row per active cron job; fn_cron_watch_sync deletes rows of jobs that are gone.';

COMMENT ON COLUMN "internal"."cron_job_watch"."jobid" IS 'pg_cron jobid of the job the row describes. Unscheduling and scheduling a job again under the same name gives it a new jobid and no run history, so fn_cron_watch_sync treats a changed jobid as a new job (fresh first_seen_at, report state cleared) and fn_cron_health returns first_seen_at only for the same jobid (#852).';

-- cron-watchdog state (odd/tasks/sentry-observability.md S9, T11; S11, T18). Only
-- fn_cron_health (reads first_seen_at), fn_cron_watch_sync (adds, deletes,
-- resets and clears rows) and fn_cron_watch_mark_reported (records delivered
-- reports), all SECURITY DEFINER owned by postgres, touch it, so no client role
-- and not service_role hold a privilege on it.
REVOKE ALL ON TABLE "internal"."cron_job_watch" FROM PUBLIC, "anon", "authenticated", "service_role";
