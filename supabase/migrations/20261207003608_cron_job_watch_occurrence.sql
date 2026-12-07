SET local check_function_bodies = off;

ALTER TABLE "internal"."cron_job_watch"
  DROP CONSTRAINT "cron_job_watch_reported_pair_check";

ALTER TABLE "internal"."cron_job_watch"
  DROP CONSTRAINT "cron_job_watch_reported_reason_check";

DROP FUNCTION "public"."fn_cron_watch_sync"(jsonb);

-- reported_reason becomes observed_reason plus observed_since, the occurrence a
-- mark must match (#853, #851).
-- reason: pre-launch, only the watchdog functions read cron_job_watch (#853)
-- squawk-ignore ban-drop-column
ALTER TABLE "internal"."cron_job_watch" DROP COLUMN "reported_reason";

-- A row reported before this migration has no observed occurrence, so its
-- reported_at would fail cron_job_watch_reported_occurrence_check below. The
-- next sync records each lasting condition as a new occurrence and reports it
-- once more.
UPDATE internal.cron_job_watch SET reported_at = NULL;

ALTER TABLE "internal"."cron_job_watch"
  ADD COLUMN "observed_reason" text;

ALTER TABLE "internal"."cron_job_watch"
  ADD COLUMN "observed_since" timestamp WITH time zone;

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
  v_since_ok boolean;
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
      OR v_element ->> 'reason' NOT IN ('failed', 'overdue', 'unsupported-schedule') THEN
      RAISE EXCEPTION 'p_jobs element % (%) has reason %; expected failed, overdue or unsupported-schedule',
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

  -- Under READ COMMITTED a mark that waits for a sync's row lock re-checks the
  -- occurrence on the committed row, so it never marks one it did not deliver.
  UPDATE internal.cron_job_watch AS w
  SET reported_at = now()
  FROM jsonb_array_elements(p_jobs) AS e (value)
  WHERE w.jobname = e.value ->> 'jobname'
    AND w.observed_reason = e.value ->> 'reason'
    AND w.observed_since = (e.value ->> 'observed_since')::timestamp with time zone;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  RETURN v_updated;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_cron_watch_sync (
  p_jobs jsonb
)
  RETURNS TABLE (
    jobname        text,
    action         text,
    reason         text,
    observed_since timestamp with time zone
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

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) FROM PUBLIC, "anon", "authenticated";

ALTER TABLE "internal"."cron_job_watch"
  ADD CONSTRAINT "cron_job_watch_observed_pair_check" CHECK (((observed_reason IS NULL) = (observed_since IS NULL)));

ALTER TABLE "internal"."cron_job_watch"
  ADD CONSTRAINT "cron_job_watch_observed_reason_check" CHECK ((observed_reason = ANY (ARRAY['failed'::text, 'overdue'::text, 'unsupported-schedule'::text])));

ALTER TABLE "internal"."cron_job_watch"
  ADD CONSTRAINT "cron_job_watch_reported_occurrence_check" CHECK (((observed_reason IS NOT NULL) OR (reported_at IS NULL)));

COMMENT ON COLUMN "internal"."cron_job_watch"."jobid" IS 'pg_cron jobid of the job the row describes. Unscheduling and scheduling a job again under the same name gives it a new jobid and no run history, so fn_cron_watch_sync treats a changed jobid as a new job (fresh first_seen_at, occurrence and reported_at cleared) and fn_cron_health returns first_seen_at only for the same jobid (#852).';

COMMENT ON COLUMN "internal"."cron_job_watch"."observed_reason" IS 'Lasting condition the watchdog observes now (failed, overdue or unsupported-schedule), NULL while the job is healthy. A changed reason is a new occurrence: fn_cron_watch_sync sets observed_since = now() and clears reported_at (#853).';

COMMENT ON COLUMN "internal"."cron_job_watch"."observed_since" IS 'When the current occurrence started (fn_cron_watch_sync saw observed_reason first). With observed_reason it identifies the occurrence that fn_cron_watch_mark_reported must match (compare-and-set, #851).';

COMMENT ON COLUMN "internal"."cron_job_watch"."reported_at" IS 'When Sentry accepted a report of the current occurrence (set by fn_cron_watch_mark_reported); NULL while that occurrence is undelivered. fn_cron_watch_sync reports the occurrence again while it is NULL or 24 hours old.';

COMMENT ON TABLE "internal"."cron_job_watch" IS 'cron-watchdog state per active cron job: its pg_cron jobid, when the watchdog first saw it, the lasting condition it observes now (one occurrence: observed_reason since observed_since) and when Sentry accepted a report of that occurrence (#620, #853). A job recreated under the same name has a new jobid and starts over (#852). Retention: bounded: one row per active cron job; fn_cron_watch_sync deletes rows of jobs that are gone.';

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_sync"(jsonb) TO "service_role";
