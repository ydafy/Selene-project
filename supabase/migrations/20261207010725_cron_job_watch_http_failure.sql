SET local check_function_bodies = off;

DROP FUNCTION "public"."fn_cron_health"();

DROP FUNCTION "public"."fn_cron_watch_sync"(jsonb);

ALTER TABLE "internal"."cron_job_watch"
  ADD COLUMN "http_reported_request_id" bigint;

ALTER TABLE "internal"."cron_job_watch"
  ADD COLUMN "http_reported_created" timestamp WITH time zone;

CREATE OR REPLACE FUNCTION public.fn_cron_health()
  RETURNS TABLE (
    jobname                     text,
    schedule                    text,
    active                      boolean,
    last_start                  timestamp with time zone,
    last_status                 text,
    last_http_status            integer,
    last_http_failed_at         timestamp with time zone,
    last_http_error             text,
    first_seen_at               timestamp with time zone,
    jobid                       bigint,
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
  f AS (
    SELECT DISTINCT ON (resp.jobname) resp.jobname, resp.created, resp.error,
      resp.request_id
    FROM resp
    WHERE resp.failed
    ORDER BY resp.jobname, resp.requested_at DESC, resp.request_id DESC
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

REVOKE ALL ON FUNCTION "public"."fn_cron_health"() FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.fn_cron_watch_mark_reported (
  p_jobs jsonb
)
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'pg_catalog', 'pg_temp'
  AS $function$
DECLARE
  v_element  jsonb;
  v_position integer;
  v_jobname  text;
  v_updated  integer;
  v_http_updated integer;
  v_since_ok boolean;
  v_request_ok boolean;
BEGIN
  IF p_jobs IS NULL OR jsonb_typeof(p_jobs) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_jobs must be a JSON array of {"jobname": text, "reason": text, "observed_since": timestamptz}'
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
    IF jsonb_typeof(v_element -> 'reason') IS DISTINCT FROM 'string'
      OR v_element ->> 'reason' NOT IN ('failed', 'overdue', 'unsupported-schedule', 'http-failed') THEN
      RAISE EXCEPTION 'p_jobs element % (%) has reason %; expected failed, overdue, unsupported-schedule or http-failed',
        v_position, v_element ->> 'jobname', v_element -> 'reason'
        USING ERRCODE = '22023';
    END IF;
    -- The cast runs in its own block, so a string that is not a timestamp
    -- raises 22023 like the other checks, not a datetime error.
    v_since_ok := jsonb_typeof(v_element -> 'observed_since') IS NOT DISTINCT FROM 'string';
    IF v_since_ok THEN
      BEGIN
        PERFORM (v_element ->> 'observed_since')::timestamp with time zone;
      EXCEPTION WHEN data_exception THEN
        v_since_ok := false;
      END;
    END IF;
    IF NOT v_since_ok THEN
      RAISE EXCEPTION 'p_jobs element % (%) has observed_since %; expected a timestamp string',
        v_position, v_element ->> 'jobname', v_element -> 'observed_since'
        USING ERRCODE = '22023';
    END IF;
    IF v_element ->> 'reason' = 'http-failed' THEN
      -- CASE, not AND: the casts must not run on an id that is not a number.
      v_request_ok := CASE
        WHEN jsonb_typeof(v_element -> 'http_request_id') = 'number' THEN
          (v_element ->> 'http_request_id')::numeric > 0
          AND (v_element ->> 'http_request_id')::numeric = trunc((v_element ->> 'http_request_id')::numeric)
          AND (v_element ->> 'http_request_id')::numeric <= 9223372036854775807
        ELSE false
      END;
      IF NOT v_request_ok THEN
        RAISE EXCEPTION 'p_jobs element % (%) has http_request_id %; expected a positive integer',
          v_position, v_element ->> 'jobname', v_element -> 'http_request_id'
          USING ERRCODE = '22023';
      END IF;
    END IF;
  END LOOP;

  -- One lasting mark and one HTTP mark per job at most.
  SELECT e.value ->> 'jobname' INTO v_jobname
  FROM jsonb_array_elements(p_jobs) AS e (value)
  GROUP BY e.value ->> 'jobname', e.value ->> 'reason' = 'http-failed'
  HAVING count(*) > 1
  ORDER BY 1
  LIMIT 1;
  IF v_jobname IS NOT NULL THEN
    RAISE EXCEPTION 'p_jobs lists jobname % more than once', v_jobname
      USING ERRCODE = '22023';
  END IF;

  -- Under READ COMMITTED a mark that waits for a sync's row lock re-checks the
  -- occurrence on the committed row, so it never marks one it did not deliver.
  UPDATE internal.cron_job_watch AS w
  SET reported_at = now()
  FROM jsonb_array_elements(p_jobs) AS e (value)
  WHERE w.jobname = e.value ->> 'jobname'
    AND e.value ->> 'reason' <> 'http-failed'
    AND w.observed_reason = e.value ->> 'reason'
    AND w.observed_since = (e.value ->> 'observed_since')::timestamp with time zone;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  -- Monotonic: the stored failure only moves to a newer one, so a late mark
  -- of an older failure, or of one already stored, updates nothing (#858).
  UPDATE internal.cron_job_watch AS w
  SET http_reported_request_id = h.request_id,
      http_reported_created = h.created
  FROM (
    SELECT e.value ->> 'jobname' AS jobname,
      (e.value ->> 'http_request_id')::numeric::bigint AS request_id,
      (e.value ->> 'observed_since')::timestamp with time zone AS created
    FROM jsonb_array_elements(p_jobs) AS e (value)
    WHERE e.value ->> 'reason' = 'http-failed'
  ) AS h
  WHERE w.jobname = h.jobname
    AND (w.http_reported_created IS NULL
      OR w.http_reported_created < h.created
      OR (w.http_reported_created = h.created
        AND w.http_reported_request_id IS DISTINCT FROM h.request_id));
  GET DIAGNOSTICS v_http_updated = ROW_COUNT;

  RETURN v_updated + v_http_updated;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_cron_watch_sync (
  p_jobs jsonb
)
  RETURNS TABLE (
    jobname         text,
    action          text,
    reason          text,
    observed_since  timestamp with time zone,
    http_request_id bigint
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
  v_http     jsonb;
  v_http_ok  boolean;
BEGIN
  IF p_jobs IS NULL OR jsonb_typeof(p_jobs) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_jobs must be a JSON array of {"jobname": text, "jobid": integer, "reason": text|null, "http_failure": object|null}'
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
    -- http_failure is required: JSON null or {"request_id", "created"}. CASE,
    -- not AND, so the casts never run on a request_id that is not a number;
    -- the created cast runs in its own block, so a string that is not a
    -- timestamp raises 22023 like the other checks.
    v_http := v_element -> 'http_failure';
    v_http_ok := CASE
      WHEN jsonb_typeof(v_http) = 'null' THEN true
      WHEN jsonb_typeof(v_http) = 'object'
        AND jsonb_typeof(v_http -> 'request_id') = 'number'
        AND jsonb_typeof(v_http -> 'created') = 'string' THEN
        (v_http ->> 'request_id')::numeric > 0
        AND (v_http ->> 'request_id')::numeric = trunc((v_http ->> 'request_id')::numeric)
        AND (v_http ->> 'request_id')::numeric <= 9223372036854775807
      ELSE false
    END;
    IF v_http_ok AND jsonb_typeof(v_http) = 'object' THEN
      BEGIN
        PERFORM (v_http ->> 'created')::timestamp with time zone;
      EXCEPTION WHEN data_exception THEN
        v_http_ok := false;
      END;
    END IF;
    IF NOT v_http_ok THEN
      RAISE EXCEPTION 'p_jobs element % (%) has http_failure %; expected null or {"request_id": positive integer, "created": timestamp string}',
        v_position, v_element ->> 'jobname', v_http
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
  -- now and its old occurrence is dropped, without a 'clear' (it did not
  -- recover). Done before the occurrence update, which then sees the restarted
  -- row.
  -- Two overlapping calls: the second waits for the first one's row lock and
  -- re-checks the WHERE on the committed row, whose jobid now matches.
  UPDATE internal.cron_job_watch AS w
  SET jobid = (e.value ->> 'jobid')::numeric::bigint,
      first_seen_at = now(),
      observed_reason = NULL,
      observed_since = NULL,
      reported_at = NULL,
      http_reported_request_id = NULL,
      http_reported_created = NULL
  FROM jsonb_array_elements(p_jobs) AS e (value)
  WHERE w.jobname = e.value ->> 'jobname'
    AND w.jobid IS DISTINCT FROM (e.value ->> 'jobid')::numeric::bigint;

  -- A reason different from the observed one is a new occurrence (#853): it
  -- starts now and is not delivered, whatever Sentry accepted before. Two
  -- overlapping calls with the same reason: the second waits for the first
  -- one's row lock and re-checks the WHERE on the committed row, whose reason
  -- now matches, so the occurrence keeps the first call's observed_since.
  UPDATE internal.cron_job_watch AS w
  SET observed_reason = e.value ->> 'reason',
      observed_since = now(),
      reported_at = NULL
  FROM jsonb_array_elements(p_jobs) AS e (value)
  WHERE w.jobname = e.value ->> 'jobname'
    AND jsonb_typeof(e.value -> 'reason') = 'string'
    AND w.observed_reason IS DISTINCT FROM e.value ->> 'reason';

  -- Concurrency: report candidates are read, not recorded, so two overlapping
  -- calls may both return 'report' for the same occurrence or HTTP failure: a
  -- duplicate is allowed, a lost report is not. A late mark from either call
  -- cannot mark a later occurrence or a cleared job: fn_cron_watch_mark_reported
  -- compares the occurrence before it writes (#851), and only moves the
  -- delivered HTTP failure forward (#858). Only 'clear' keeps the lock-and-recheck
  -- guarantee: it is an UPDATE over rows locked with SELECT ... FOR UPDATE
  -- whose WHERE holds the condition, never a plain SELECT followed by an
  -- UPDATE; under READ COMMITTED the second call waits for the first one's row
  -- lock and re-checks the condition on the committed row, which no longer
  -- matches, so only one call clears the job.
  RETURN QUERY
  WITH input AS (
    SELECT e.value ->> 'jobname' AS jobname, e.value ->> 'reason' AS reason,
      CASE WHEN jsonb_typeof(e.value -> 'http_failure') = 'object'
        THEN (e.value -> 'http_failure' ->> 'request_id')::numeric::bigint
      END AS http_request_id,
      CASE WHEN jsonb_typeof(e.value -> 'http_failure') = 'object'
        THEN (e.value -> 'http_failure' ->> 'created')::timestamp with time zone
      END AS http_created
    FROM jsonb_array_elements(p_jobs) AS e (value)
  ),
  reported AS (
    SELECT w.jobname, 'report'::text AS action, w.observed_reason AS reason,
      w.observed_since, NULL::bigint AS http_request_id
    FROM internal.cron_job_watch AS w
    JOIN input AS i ON i.jobname = w.jobname
    WHERE i.reason IS NOT NULL
      AND w.observed_reason IS NOT NULL
      AND (w.reported_at IS NULL
        OR w.reported_at <= now() - interval '24 hours')
  ),
  -- (#858) A failure other than the newest delivered one, never an older one,
  -- so a late or repeated sight of a delivered failure returns nothing.
  http_reported AS (
    SELECT w.jobname, 'report'::text AS action, 'http-failed'::text AS reason,
      i.http_created AS observed_since, i.http_request_id
    FROM internal.cron_job_watch AS w
    JOIN input AS i ON i.jobname = w.jobname
    WHERE i.http_created IS NOT NULL
      AND (w.http_reported_created IS NULL
        OR i.http_created > w.http_reported_created
        OR (i.http_created = w.http_reported_created
          AND i.http_request_id IS DISTINCT FROM w.http_reported_request_id))
  ),
  -- PostgreSQL 17 has no OLD in RETURNING: the locked row gives the previous
  -- reason.
  recovered AS (
    SELECT w.jobname, w.observed_reason
    FROM internal.cron_job_watch AS w
    JOIN input AS i ON i.jobname = w.jobname
    WHERE i.reason IS NULL
      AND w.observed_reason IS NOT NULL
    FOR UPDATE OF w
  ),
  cleared AS (
    UPDATE internal.cron_job_watch AS w
    SET observed_reason = NULL,
        observed_since = NULL,
        reported_at = NULL
    FROM recovered AS r
    WHERE w.jobname = r.jobname
    RETURNING w.jobname, 'clear'::text AS action, r.observed_reason AS reason,
      NULL::timestamp with time zone AS observed_since,
      NULL::bigint AS http_request_id
  )
  SELECT c.jobname, c.action, c.reason, c.observed_since, c.http_request_id
  FROM (
    SELECT * FROM reported
    UNION ALL
    SELECT * FROM http_reported
    UNION ALL
    SELECT * FROM cleared
  ) AS c
  ORDER BY c.jobname, c.action, c.reason;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) FROM PUBLIC, "anon", "authenticated";

ALTER TABLE "internal"."cron_job_watch"
  ADD CONSTRAINT "cron_job_watch_http_reported_pair_check" CHECK (((http_reported_request_id IS NULL) = (http_reported_created IS NULL)));

COMMENT ON COLUMN "internal"."cron_job_watch"."http_reported_created" IS 'created time (net._http_response) of the HTTP failure in http_reported_request_id; NULL with it. fn_cron_health counts the failures after it as unreported, and fn_cron_watch_mark_reported only moves it forward (#858).';

COMMENT ON COLUMN "internal"."cron_job_watch"."http_reported_request_id" IS 'pg_net request id of the newest HTTP failure of this job that Sentry accepted (set by fn_cron_watch_mark_reported), NULL until one was. pg_net reissues request ids after an unclean restart, so a failure is named by this id and http_reported_created together: fn_cron_watch_sync reports a failure only when that pair differs and the failure is not older (#858).';

COMMENT ON COLUMN "internal"."cron_job_watch"."jobid" IS 'pg_cron jobid of the job the row describes. Unscheduling and scheduling a job again under the same name gives it a new jobid and no run history, so fn_cron_watch_sync treats a changed jobid as a new job (fresh first_seen_at, occurrence, reported_at and delivered HTTP failure cleared) and fn_cron_health returns first_seen_at only for the same jobid (#852).';

COMMENT ON TABLE "internal"."cron_job_watch" IS 'cron-watchdog state per active cron job: its pg_cron jobid, when the watchdog first saw it, the lasting condition it observes now (one occurrence: observed_reason since observed_since) and when Sentry accepted a report of that occurrence (#620, #853), and the newest pg_net HTTP failure Sentry accepted for it (#858). A job recreated under the same name has a new jobid and starts over (#852). Retention: bounded: one row per active cron job; fn_cron_watch_sync deletes rows of jobs that are gone.';

REVOKE ALL ON FUNCTION "public"."fn_cron_health"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_health"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_health"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) TO "service_role";
