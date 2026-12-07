-- cron-watchdog report state (#620, odd/tasks/sentry-observability.md S9, T11;
-- S11, T18, T19). p_jobs is the full list of active cron jobs as the watchdog
-- classified them:
-- [{"jobname": text, "jobid": integer,
--   "reason": 'failed' | 'overdue' | 'unsupported-schedule' | null}],
-- the job's pg_cron jobid and lasting condition, null when it has none. HTTP
-- failures are not a lasting condition: the watchdog reports them directly and
-- they stay out of this table. In one call it records jobs not seen before
-- (first_seen_at = now(), the start of their grace), deletes rows of jobs
-- missing from the list, restarts the row of a job whose jobid changed (#852:
-- unscheduled and scheduled again under the same name, so a new job with no run
-- history: first_seen_at = now(), occurrence cleared, no 'clear' returned),
-- records the observed occurrence of each job (a reason different from the
-- stored observed_reason is a new occurrence: observed_since = now(),
-- reported_at = NULL, so a reason that Sentry never accepted stays undelivered
-- whatever was delivered before, #853), and returns only what the watchdog must
-- act on, ordered by jobname:
--   'report' with the reason and observed_since: an occurrence not delivered
--   yet, or delivered 24 hours ago or more. A report is returned, not
--   recorded: the watchdog records it with fn_cron_watch_mark_reported, naming
--   the occurrence (reason and observed_since), once Sentry accepted it, so a
--   report that was not delivered comes back on the next call (at-least-once);
--   'clear' with the previous reason and a NULL observed_since: a job that
--   recovered (log only); its occurrence is cleared in this call.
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
    observed_since timestamp with time zone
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
      reported_at = NULL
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
  -- calls may both return 'report' for the same occurrence: a duplicate is
  -- allowed, a lost report is not. A late mark from either call cannot mark a
  -- later occurrence or a cleared job: fn_cron_watch_mark_reported compares the
  -- occurrence before it writes (#851). Only 'clear' keeps the lock-and-recheck
  -- guarantee: it is an UPDATE over rows locked with SELECT ... FOR UPDATE
  -- whose WHERE holds the condition, never a plain SELECT followed by an
  -- UPDATE; under READ COMMITTED the second call waits for the first one's row
  -- lock and re-checks the condition on the committed row, which no longer
  -- matches, so only one call clears the job.
  RETURN QUERY
  WITH input AS (
    SELECT e.value ->> 'jobname' AS jobname, e.value ->> 'reason' AS reason
    FROM jsonb_array_elements(p_jobs) AS e (value)
  ),
  reported AS (
    SELECT w.jobname, 'report'::text AS action, w.observed_reason AS reason,
      w.observed_since
    FROM internal.cron_job_watch AS w
    JOIN input AS i ON i.jobname = w.jobname
    WHERE i.reason IS NOT NULL
      AND w.observed_reason IS NOT NULL
      AND (w.reported_at IS NULL
        OR w.reported_at <= now() - interval '24 hours')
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
      NULL::timestamp with time zone AS observed_since
  )
  SELECT c.jobname, c.action, c.reason, c.observed_since
  FROM (
    SELECT * FROM reported
    UNION ALL
    SELECT * FROM cleared
  ) AS c
  ORDER BY c.jobname;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) FROM PUBLIC, "anon", "authenticated";
