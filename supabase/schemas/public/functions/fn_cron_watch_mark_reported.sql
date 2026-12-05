-- cron-watchdog report state (#620, odd/tasks/sentry-observability.md S9, T11).
-- Records the reports the watchdog delivered to Sentry, after delivery, so a
-- report that failed to send is returned again by fn_cron_watch_sync
-- (at-least-once). p_jobs is a JSON array of
-- [{"jobname": text, "reason": 'failed' | 'overdue' | 'unsupported-schedule'}].
-- Sets reported_reason = reason and reported_at = now() on the existing rows
-- of those jobs and returns how many rows it updated; a jobname with no row
-- (deleted by a later sync) is ignored, never inserted. Invalid input raises
-- 22023 before anything is written.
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
BEGIN
  IF p_jobs IS NULL OR jsonb_typeof(p_jobs) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_jobs must be a JSON array of {"jobname": text, "reason": text}'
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

  UPDATE internal.cron_job_watch AS w
  SET reported_reason = e.value ->> 'reason',
      reported_at = now()
  FROM jsonb_array_elements(p_jobs) AS e (value)
  WHERE w.jobname = e.value ->> 'jobname';
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  RETURN v_updated;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_mark_reported"(jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_mark_reported"(jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_mark_reported"(jsonb) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_mark_reported"(jsonb) FROM PUBLIC, "anon", "authenticated";
