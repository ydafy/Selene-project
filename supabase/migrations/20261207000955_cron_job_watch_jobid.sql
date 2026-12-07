SET local check_function_bodies = off;

DROP FUNCTION "public"."fn_cron_health"();

-- Hand-added (#852): the existing rows have no jobid and the column has no
-- default, so the ADD COLUMN below would fail on them. They are cron-watchdog
-- state that its next run rebuilds: every job's grace restarts and a lasting
-- condition is reported once more.
DELETE FROM internal.cron_job_watch;

-- reason: the DELETE above empties the table, so no existing row lacks jobid (#852)
-- squawk-ignore adding-required-field
ALTER TABLE "internal"."cron_job_watch" ADD COLUMN "jobid" bigint NOT NULL;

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
    jobid               bigint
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
  f AS (
    SELECT DISTINCT ON (resp.jobname) resp.jobname, resp.created, resp.error
    FROM resp
    WHERE resp.failed
    ORDER BY resp.jobname, resp.requested_at DESC, resp.request_id DESC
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
    j.jobid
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
  -- When cron-watchdog first saw the job (fn_cron_watch_sync), the start of a
  -- never-run job's grace (#620); NULL until the watchdog has seen it. A row
  -- with another jobid belongs to an earlier job with the same name: the job was
  -- unscheduled and scheduled again, has no run history under its new jobid,
  -- and gets NULL here until fn_cron_watch_sync restarts its row, so it is not
  -- overdue on the watchdog's first look (#852).
  LEFT JOIN internal.cron_job_watch AS w
    ON w.jobname = COALESCE(j.jobname, 'job-' || j.jobid::text)
    AND w.jobid = j.jobid
  ORDER BY 1;
$function$;

REVOKE ALL ON FUNCTION "public"."fn_cron_health"() FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.fn_cron_watch_sync (
  p_jobs jsonb
)
  RETURNS TABLE (
    jobname text,
    action  text,
    reason  text
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'pg_catalog', 'pg_temp'
  AS $function$
#variable_conflict use_column
DECLARE
  v_element  jsonb;
  v_position integer;
  v_jobname  text;
  v_jobid_ok boolean;
BEGIN
  IF p_jobs IS NULL OR jsonb_typeof(p_jobs) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_jobs must be a JSON array of {"jobname": text, "jobid": integer, "reason": text|null}'
      USING ERRCODE = '22023';
  END IF;

  FOR v_element, v_position IN
    SELECT e.value, e.ordinality::integer
    FROM jsonb_array_elements(p_jobs) WITH ORDINALITY AS e (value, ordinality)
  LOOP
    IF jsonb_typeof(v_element) IS DISTINCT FROM 'object'
      OR jsonb_typeof(v_element -> 'jobname') IS DISTINCT FROM 'string'
      OR v_element ->> 'jobname' = '' THEN
      RAISE EXCEPTION 'p_jobs element % needs a non-empty string jobname', v_position
        USING ERRCODE = '22023';
    END IF;
    -- CASE, not AND: the casts must not run on a jobid that is not a number.
    v_jobid_ok := CASE
      WHEN jsonb_typeof(v_element -> 'jobid') = 'number' THEN
        (v_element ->> 'jobid')::numeric > 0
        AND (v_element ->> 'jobid')::numeric = trunc((v_element ->> 'jobid')::numeric)
        AND (v_element ->> 'jobid')::numeric <= 9223372036854775807
      ELSE false
    END;
    IF NOT v_jobid_ok THEN
      RAISE EXCEPTION 'p_jobs element % (%) has jobid %; expected a positive integer',
        v_position, v_element ->> 'jobname', v_element -> 'jobid'
        USING ERRCODE = '22023';
    END IF;
    IF coalesce(jsonb_typeof(v_element -> 'reason'), 'null') <> 'null'
      AND (jsonb_typeof(v_element -> 'reason') <> 'string'
        OR v_element ->> 'reason' NOT IN ('failed', 'overdue', 'unsupported-schedule')) THEN
      RAISE EXCEPTION 'p_jobs element % (%) has reason %; expected null, failed, overdue or unsupported-schedule',
        v_position, v_element ->> 'jobname', v_element -> 'reason'
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT e.value ->> 'jobname' INTO v_jobname
  FROM jsonb_array_elements(p_jobs) AS e (value)
  GROUP BY e.value ->> 'jobname'
  HAVING count(*) > 1
  ORDER BY 1
  LIMIT 1;
  IF v_jobname IS NOT NULL THEN
    RAISE EXCEPTION 'p_jobs lists jobname % more than once', v_jobname
      USING ERRCODE = '22023';
  END IF;

  -- A job removed or deactivated leaves the list; if it comes back, its grace
  -- starts again.
  DELETE FROM internal.cron_job_watch AS w
  WHERE NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_jobs) AS e (value)
    WHERE e.value ->> 'jobname' = w.jobname
  );

  INSERT INTO internal.cron_job_watch (jobname, jobid)
  SELECT e.value ->> 'jobname', (e.value ->> 'jobid')::numeric::bigint
  FROM jsonb_array_elements(p_jobs) AS e (value)
  ON CONFLICT ON CONSTRAINT cron_job_watch_pkey DO NOTHING;

  -- A changed jobid is a new job with the same name (#852): its grace starts
  -- now and its old report state is dropped, without a 'clear' (it did not
  -- recover). Done before the report query, which then sees the restarted row.
  -- Two overlapping calls: the second waits for the first one's row lock and
  -- re-checks the WHERE on the committed row, whose jobid now matches.
  UPDATE internal.cron_job_watch AS w
  SET jobid = (e.value ->> 'jobid')::numeric::bigint,
      first_seen_at = now(),
      reported_reason = NULL,
      reported_at = NULL
  FROM jsonb_array_elements(p_jobs) AS e (value)
  WHERE w.jobname = e.value ->> 'jobname'
    AND w.jobid IS DISTINCT FROM (e.value ->> 'jobid')::numeric::bigint;

  -- Concurrency: report candidates are read, not recorded, so two overlapping
  -- calls may both return 'report' for the same job: a duplicate is allowed, a
  -- lost report is not. Only 'clear' keeps the lock-and-recheck guarantee: it
  -- is an UPDATE over rows locked with SELECT ... FOR UPDATE whose WHERE holds
  -- the condition, never a plain SELECT followed by an UPDATE; under READ
  -- COMMITTED the second call waits for the first one's row lock and re-checks
  -- the condition on the committed row, which no longer matches, so only one
  -- call clears the job.
  RETURN QUERY
  WITH input AS (
    SELECT e.value ->> 'jobname' AS jobname, e.value ->> 'reason' AS reason
    FROM jsonb_array_elements(p_jobs) AS e (value)
  ),
  reported AS (
    SELECT w.jobname, 'report'::text AS action, i.reason
    FROM internal.cron_job_watch AS w
    JOIN input AS i ON i.jobname = w.jobname
    WHERE i.reason IS NOT NULL
      AND (w.reported_reason IS DISTINCT FROM i.reason
        OR w.reported_at <= now() - interval '24 hours')
  ),
  -- PostgreSQL 17 has no OLD in RETURNING: the locked row gives the previous
  -- reason.
  recovered AS (
    SELECT w.jobname, w.reported_reason
    FROM internal.cron_job_watch AS w
    JOIN input AS i ON i.jobname = w.jobname
    WHERE i.reason IS NULL
      AND w.reported_reason IS NOT NULL
    FOR UPDATE OF w
  ),
  cleared AS (
    UPDATE internal.cron_job_watch AS w
    SET reported_reason = NULL,
        reported_at = NULL
    FROM recovered AS r
    WHERE w.jobname = r.jobname
    RETURNING w.jobname, 'clear'::text AS action, r.reported_reason AS reason
  )
  SELECT c.jobname, c.action, c.reason
  FROM (
    SELECT * FROM reported
    UNION ALL
    SELECT * FROM cleared
  ) AS c
  ORDER BY c.jobname;
END;
$function$;

COMMENT ON COLUMN "internal"."cron_job_watch"."jobid" IS 'pg_cron jobid of the job the row describes. Unscheduling and scheduling a job again under the same name gives it a new jobid and no run history, so fn_cron_watch_sync treats a changed jobid as a new job (fresh first_seen_at, report state cleared) and fn_cron_health returns first_seen_at only for the same jobid (#852).';

COMMENT ON TABLE "internal"."cron_job_watch" IS 'cron-watchdog state per active cron job: its pg_cron jobid, when the watchdog first saw it and the lasting condition it last reported (#620). A job recreated under the same name has a new jobid and starts over (#852). Retention: bounded: one row per active cron job; fn_cron_watch_sync deletes rows of jobs that are gone.';

REVOKE ALL ON FUNCTION "public"."fn_cron_health"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_health"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_health"() TO "service_role";
