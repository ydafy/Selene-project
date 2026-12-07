-- cron-watchdog report state (#620, odd/tasks/sentry-observability.md S9, T11;
-- S11, T19). Records the reports the watchdog delivered to Sentry, after
-- delivery, so a report that failed to send is returned again by
-- fn_cron_watch_sync (at-least-once). p_jobs is a JSON array of
-- [{"jobname": text, "reason": 'failed' | 'overdue' | 'unsupported-schedule',
--   "observed_since": timestamptz as a JSON string}],
-- the occurrence each report described, as fn_cron_watch_sync returned it.
-- Compare-and-set: sets reported_at = now() only on rows that still hold that
-- occurrence (same observed_reason and observed_since) and returns how many
-- rows it updated. A mark whose occurrence changed or was cleared after its
-- sync, by a later or overlapping run, updates nothing, so it cannot hide a
-- relapse (#851); a jobname with no row (deleted by a later sync) is ignored,
-- never inserted. Invalid input raises 22023 before anything is written.
--
-- Grant review (AGENTS.md): SECURITY DEFINER because service_role holds no
-- privilege on internal.cron_job_watch; the body reads no JWT role, so the
-- EXECUTE grant to service_role alone is its guard. PUBLIC, anon and
-- authenticated are revoked.
CREATE OR REPLACE FUNCTION public.fn_cron_watch_mark_reported (
  p_jobs jsonb
)
  RETURNS integer
  LANGUAGE plpgsql
  VOLATILE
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

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_mark_reported"(jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_mark_reported"(jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_mark_reported"(jsonb) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_mark_reported"(jsonb) FROM PUBLIC, "anon", "authenticated";
