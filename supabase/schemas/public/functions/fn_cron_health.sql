CREATE OR REPLACE FUNCTION public.fn_cron_health()
  RETURNS TABLE (
    jobname             text,
    schedule            text,
    active              boolean,
    last_start          timestamp with time zone,
    last_status         text,
    last_http_status    integer,
    last_http_failed_at timestamp with time zone,
    last_http_error     text,
    first_seen_at       timestamp with time zone,
    jobid               bigint,
    last_http_failed_request_id bigint,
    http_failures_unreported    integer
  )
  LANGUAGE sql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'pg_catalog', 'pg_temp'
  AS $function$
  -- net._http_response (pg_net) has no index on id and its heap bloats, so it
  -- is read once, through its created index, instead of once per job (#782).
  -- One day is the retention of internal.cron_http_requests
  -- (internal.fn_track_cron_request); pg_net keeps responses for 6 hours.
  WITH resp AS MATERIALIZED (
    SELECT
      t.jobname,
      t.requested_at,
      t.request_id,
      r.status_code,
      r.created,
      (r.status_code >= 400 OR r.timed_out IS TRUE OR r.error_msg IS NOT NULL) AS failed,
      CASE
        WHEN r.status_code >= 400 THEN 'HTTP ' || r.status_code::text
        WHEN r.timed_out IS TRUE THEN 'timed out'
        ELSE r.error_msg
      END AS error
    FROM net._http_response AS r
    JOIN internal.cron_http_requests AS t ON t.request_id = r.id
    WHERE r.created >= now() - interval '1 day'
  ),
  h AS (
    SELECT DISTINCT ON (resp.jobname) resp.jobname, resp.status_code
    FROM resp
    ORDER BY resp.jobname, resp.requested_at DESC, resp.request_id DESC
  ),
  -- The newest failure per job name is the one whose response was created
  -- last, not the newest request: the delivered-failure mark
  -- (http_reported_created) advances by created, so picking by request time
  -- could hold an older-created failure that was already delivered while a
  -- later-created one stays counted but unreported (#858).
  f AS (
    SELECT DISTINCT ON (resp.jobname) resp.jobname, resp.created, resp.error,
      resp.request_id
    FROM resp
    WHERE resp.failed
    ORDER BY resp.jobname, resp.created DESC, resp.request_id DESC
  ),
  -- Failed responses per job name: all of them, and those after the newest
  -- failure Sentry accepted under the watch row with that name (#858). The
  -- final SELECT picks one by the watch row with the same jobid too.
  u AS (
    SELECT resp.jobname,
      count(*)::integer AS failures,
      (count(*) FILTER (WHERE resp.created > uw.http_reported_created))::integer
        AS failures_after_reported
    FROM resp
    LEFT JOIN internal.cron_job_watch AS uw ON uw.jobname = resp.jobname
    WHERE resp.failed
    GROUP BY resp.jobname
  )
  SELECT
    COALESCE(j.jobname, 'job-' || j.jobid::text)::text,
    j.schedule::text,
    j.active,
    d.start_time,
    d.status::text,
    h.status_code,
    f.created,
    f.error,
    w.first_seen_at,
    j.jobid,
    f.request_id,
    -- Without a delivered failure for this jobid, every failure of the day.
    COALESCE(
      CASE
        WHEN w.http_reported_created IS NULL THEN u.failures
        ELSE u.failures_after_reported
      END,
      0)
  FROM cron.job AS j
  LEFT JOIN LATERAL (
    SELECT r.start_time, r.status
    FROM cron.job_run_details AS r
    WHERE r.jobid = j.jobid
      AND r.start_time IS NOT NULL
    ORDER BY r.runid DESC
    LIMIT 1
  ) AS d ON true
  LEFT JOIN h ON h.jobname = j.jobname
  LEFT JOIN f ON f.jobname = j.jobname
  LEFT JOIN u ON u.jobname = j.jobname
  -- When cron-watchdog first saw the job (fn_cron_watch_sync), the start of a
  -- never-run job's grace (#620); NULL until the watchdog has seen it; and the
  -- newest HTTP failure Sentry accepted for it (#858). A row
  -- with another jobid belongs to an earlier job with the same name: the job was
  -- unscheduled and scheduled again, has no run history under its new jobid,
  -- and gets NULL here until fn_cron_watch_sync restarts its row, so it is not
  -- overdue on the watchdog's first look (#852).
  LEFT JOIN internal.cron_job_watch AS w
    ON w.jobname = COALESCE(j.jobname, 'job-' || j.jobid::text)
    AND w.jobid = j.jobid
  ORDER BY 1;
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_cron_health"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_cron_health"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_health"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_cron_health"() FROM PUBLIC, "anon", "authenticated";
