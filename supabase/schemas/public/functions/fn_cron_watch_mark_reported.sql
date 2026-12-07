-- cron-watchdog report state (#620, odd/tasks/sentry-observability.md S9, T11;
-- S11, T19, T20). Records the reports the watchdog delivered to Sentry, after
-- delivery, so a report that failed to send is returned again by
-- fn_cron_watch_sync (at-least-once). p_jobs is a JSON array of
-- [{"jobname": text,
--   "reason": 'failed' | 'overdue' | 'unsupported-schedule' | 'http-failed',
--   "observed_since": timestamptz as a JSON string,
--   "http_request_id": integer, only with reason 'http-failed'}],
-- each report as fn_cron_watch_sync returned it; a job may appear once with a
-- lasting reason and once with 'http-failed'.
-- A lasting reason is a compare-and-set: it sets reported_at = now() only on
-- rows that still hold that occurrence (same observed_reason and
-- observed_since). A mark whose occurrence changed or was cleared after its
-- sync, by a later or overlapping run, updates nothing, so it cannot hide a
-- relapse (#851).
-- 'http-failed' records the failure (http_request_id, created = observed_since)
-- as the newest one Sentry accepted, only when it is newer than the stored one
-- (or has the same created and another request id): a late mark of an older
-- failure changes nothing (#858).
-- Returns how many marks updated a row; a jobname with no row (deleted by a
-- later sync) is ignored, never inserted. Invalid input raises 22023 before
-- anything is written.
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

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_mark_reported"(jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_mark_reported"(jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_cron_watch_mark_reported"(jsonb) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_cron_watch_mark_reported"(jsonb) FROM PUBLIC, "anon", "authenticated";
