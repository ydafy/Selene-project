-- cron-watchdog report state (#620, odd/tasks/sentry-observability.md S9, T11;
-- S11, T18, T19, T20). p_jobs is the full list of active cron jobs as the
-- watchdog classified them:
-- [{"jobname": text, "jobid": integer,
--   "reason": 'failed' | 'overdue' | 'unsupported-schedule' | null,
--   "http_failure": {"request_id": integer, "created": timestamptz string} | null}],
-- the job's pg_cron jobid, its lasting condition (null when it has none) and
-- the newest pg_net HTTP failure the watchdog will report, or null (the key is
-- required). An HTTP failure is not a lasting condition: it is one event per
-- failure (#858), named by request_id and created because pg_net reissues
-- request ids after an unclean restart. In one call it records jobs not seen
-- before (first_seen_at = now(), the start of their grace), deletes rows of
-- jobs missing from the list, restarts the row of a job whose jobid changed
-- (#852: unscheduled and scheduled again under the same name, so a new job with
-- no run history: first_seen_at = now(), occurrence and delivered HTTP failure
-- cleared, no 'clear' returned),
-- records the observed occurrence of each job (a reason different from the
-- stored observed_reason is a new occurrence: observed_since = now(),
-- reported_at = NULL, so a reason that Sentry never accepted stays undelivered
-- whatever was delivered before, #853), and returns only what the watchdog must
-- act on, ordered by jobname, action and reason:
--   'report' with the reason and observed_since: an occurrence not delivered
--   yet, or delivered 24 hours ago or more. A report is returned, not
--   recorded: the watchdog records it with fn_cron_watch_mark_reported, naming
--   the occurrence (reason and observed_since), once Sentry accepted it, so a
--   report that was not delivered comes back on the next call (at-least-once);
--   'report' with reason 'http-failed', observed_since = the failure's created
--   and its http_request_id: an HTTP failure whose (request_id, created)
--   differs from the newest one Sentry accepted (http_reported_request_id,
--   http_reported_created) and is not older than it. It is recorded the same
--   way, after delivery; a job may get a lasting and an HTTP report in one call;
--   'clear' with the previous reason and a NULL observed_since: a job that
--   recovered (log only); its occurrence is cleared in this call.
-- http_request_id is NULL on every row that is not an HTTP report.
-- Invalid input raises 22023 before anything is written.
--
-- Grant review (AGENTS.md): SECURITY DEFINER because service_role holds no
-- privilege on internal.cron_job_watch; the body reads no JWT role, so the
-- EXECUTE grant to service_role alone is its guard. PUBLIC, anon and
-- authenticated are revoked.
CREATE OR REPLACE FUNCTION public.fn_cron_watch_sync (
  p_jobs jsonb
)
  RETURNS TABLE (
    jobname text,
    action  text,
    reason  text,
    observed_since timestamp with time zone,
    http_request_id bigint
  )
  LANGUAGE plpgsql
  VOLATILE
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

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) FROM PUBLIC, "anon", "authenticated";
