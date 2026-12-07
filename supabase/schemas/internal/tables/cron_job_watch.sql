CREATE TABLE "internal"."cron_job_watch" (
  "jobname"         text                     NOT NULL,
  "first_seen_at"   timestamp with time zone NOT NULL DEFAULT now(),
  "reported_at"     timestamp with time zone,
  "jobid"           bigint                   NOT NULL,
  "observed_reason" text,
  "observed_since"  timestamp with time zone,
  "http_reported_request_id" bigint,
  "http_reported_created"    timestamp with time zone,
  CONSTRAINT "cron_job_watch_pkey" PRIMARY KEY (jobname),
  CONSTRAINT "cron_job_watch_observed_reason_check"
    CHECK (observed_reason IN ('failed', 'overdue', 'unsupported-schedule')),
  CONSTRAINT "cron_job_watch_observed_pair_check"
    CHECK ((observed_reason IS NULL) = (observed_since IS NULL)),
  CONSTRAINT "cron_job_watch_reported_occurrence_check"
    CHECK (observed_reason IS NOT NULL OR reported_at IS NULL),
  CONSTRAINT "cron_job_watch_http_reported_pair_check"
    CHECK ((http_reported_request_id IS NULL) = (http_reported_created IS NULL))
);

ALTER TABLE "internal"."cron_job_watch"
  ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE "internal"."cron_job_watch" IS 'cron-watchdog state per active cron job: its pg_cron jobid, when the watchdog first saw it, the lasting condition it observes now (one occurrence: observed_reason since observed_since) and when Sentry accepted a report of that occurrence (#620, #853), and the newest pg_net HTTP failure Sentry accepted for it (#858). A job recreated under the same name has a new jobid and starts over (#852). Retention: bounded: one row per active cron job; fn_cron_watch_sync deletes rows of jobs that are gone.';

COMMENT ON COLUMN "internal"."cron_job_watch"."jobid" IS 'pg_cron jobid of the job the row describes. Unscheduling and scheduling a job again under the same name gives it a new jobid and no run history, so fn_cron_watch_sync treats a changed jobid as a new job (fresh first_seen_at, occurrence, reported_at and delivered HTTP failure cleared) and fn_cron_health returns first_seen_at only for the same jobid (#852).';

COMMENT ON COLUMN "internal"."cron_job_watch"."observed_reason" IS 'Lasting condition the watchdog observes now (failed, overdue or unsupported-schedule), NULL while the job is healthy. A changed reason is a new occurrence: fn_cron_watch_sync sets observed_since = now() and clears reported_at (#853).';

COMMENT ON COLUMN "internal"."cron_job_watch"."observed_since" IS 'When the current occurrence started (fn_cron_watch_sync saw observed_reason first). With observed_reason it identifies the occurrence that fn_cron_watch_mark_reported must match (compare-and-set, #851).';

COMMENT ON COLUMN "internal"."cron_job_watch"."reported_at" IS 'When Sentry accepted a report of the current occurrence (set by fn_cron_watch_mark_reported); NULL while that occurrence is undelivered. fn_cron_watch_sync reports the occurrence again while it is NULL or 24 hours old.';

COMMENT ON COLUMN "internal"."cron_job_watch"."http_reported_request_id" IS 'pg_net request id of the newest HTTP failure of this job that Sentry accepted (set by fn_cron_watch_mark_reported), NULL until one was. pg_net reissues request ids after an unclean restart, so a failure is named by this id and http_reported_created together: fn_cron_watch_sync reports a failure only when that pair differs and the failure is not older (#858).';

COMMENT ON COLUMN "internal"."cron_job_watch"."http_reported_created" IS 'created time (net._http_response) of the HTTP failure in http_reported_request_id; NULL with it. fn_cron_health counts the failures after it as unreported, and fn_cron_watch_mark_reported only moves it forward (#858).';

-- cron-watchdog state (odd/tasks/sentry-observability.md S9, T11; S11, T18,
-- T19, T20). Only fn_cron_health (reads first_seen_at and
-- http_reported_created), fn_cron_watch_sync (adds, deletes, resets rows and
-- records or clears occurrences) and fn_cron_watch_mark_reported (records
-- delivered reports), all SECURITY
-- DEFINER owned by postgres, touch it, so no client role and not service_role
-- hold a privilege on it.
REVOKE ALL ON TABLE "internal"."cron_job_watch" FROM PUBLIC, "anon", "authenticated", "service_role";
