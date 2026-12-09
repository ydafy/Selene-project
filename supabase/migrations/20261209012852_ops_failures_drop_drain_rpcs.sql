SET local check_function_bodies = off;

REVOKE ALL ON TABLE "internal"."ops_failures" FROM "service_role";

DROP FUNCTION "public"."fn_delete_ops_failures"(bigint[]);

DROP FUNCTION "public"."fn_list_ops_failures"(integer);

CREATE OR REPLACE FUNCTION public.fn_ops_failures_mark_reported (
  p_reports jsonb
)
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'pg_catalog', 'pg_temp'
  AS $function$
DECLARE
  v_element  jsonb;
  v_position integer;
  v_ok       boolean;
  v_updated  integer;
BEGIN
  IF p_reports IS NULL OR jsonb_typeof(p_reports) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'p_reports must be a JSON array of {"source", "code", "subject", "failure_count", "reported_at"}'
      USING ERRCODE = '22023';
  END IF;

  FOR v_element, v_position IN
    SELECT e.value, e.ordinality::integer
    FROM jsonb_array_elements(p_reports) WITH ORDINALITY AS e (value, ordinality)
  LOOP
    IF jsonb_typeof(v_element) IS DISTINCT FROM 'object'
      OR jsonb_typeof(v_element -> 'source') IS DISTINCT FROM 'string'
      OR jsonb_typeof(v_element -> 'code') IS DISTINCT FROM 'string'
      OR jsonb_typeof(v_element -> 'subject') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'p_reports element % needs string source, code and subject', v_position
        USING ERRCODE = '22023';
    END IF;
    -- CASE, not AND: the casts must not run on a value that is not a number.
    v_ok := CASE
      WHEN jsonb_typeof(v_element -> 'failure_count') = 'number' THEN
        (v_element ->> 'failure_count')::numeric >= 1
        AND (v_element ->> 'failure_count')::numeric = trunc((v_element ->> 'failure_count')::numeric)
        AND (v_element ->> 'failure_count')::numeric <= 2147483647
      ELSE false
    END;
    IF NOT v_ok THEN
      RAISE EXCEPTION 'p_reports element % has failure_count %; expected a positive integer',
        v_position, v_element -> 'failure_count'
        USING ERRCODE = '22023';
    END IF;
    -- The cast runs in its own block, so a string that is not a timestamp
    -- raises 22023 like the other checks, not a datetime error.
    -- COALESCE: a missing key gives a NULL type, which IN would let through.
    v_ok := COALESCE(jsonb_typeof(v_element -> 'reported_at') IN ('null', 'string'), false);
    IF v_ok AND jsonb_typeof(v_element -> 'reported_at') = 'string' THEN
      BEGIN
        PERFORM (v_element ->> 'reported_at')::timestamp with time zone;
      EXCEPTION WHEN data_exception THEN
        v_ok := false;
      END;
    END IF;
    IF NOT v_ok THEN
      RAISE EXCEPTION 'p_reports element % has reported_at %; expected a timestamp string or null',
        v_position, v_element -> 'reported_at'
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_reports) AS e (value)
    GROUP BY e.value ->> 'source', e.value ->> 'code', e.value ->> 'subject'
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'p_reports lists a failure more than once'
      USING ERRCODE = '22023';
  END IF;

  -- Under READ COMMITTED a mark that waits for another call's row lock
  -- re-checks reported_at on the committed row, so it never records a report
  -- twice.
  UPDATE internal.ops_failure_watch AS w
  SET reported_at = now(),
      unreported_count = GREATEST(w.unreported_count - m.failure_count, 0)
  FROM (
    SELECT e.value ->> 'source' AS source,
      e.value ->> 'code' AS code,
      e.value ->> 'subject' AS subject,
      -- Through numeric: a whole number written as 1.0 passed the check above.
      (e.value ->> 'failure_count')::numeric::integer AS failure_count,
      (e.value ->> 'reported_at')::timestamp with time zone AS reported_at
    FROM jsonb_array_elements(p_reports) AS e (value)
  ) AS m
  WHERE w.source = m.source
    AND w.code = m.code
    AND w.subject = m.subject
    AND w.reported_at IS NOT DISTINCT FROM m.reported_at;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  RETURN v_updated;
END;
$function$;

COMMENT ON TABLE "internal"."ops_failures" IS 'Failures that a cron or trigger catches and continues past, or that an RPC catches and answers with a generic code, with no other record: source is the function, code a SQLSTATE or a named reason, context the ids involved (never personal data or secrets). cron-watchdog folds the rows into internal.ops_failure_watch and reports them to Sentry from there (#913). Retention: purged by public.fn_ops_failures_sync (cron-watchdog calls it every run), which deletes the rows it folds.';
