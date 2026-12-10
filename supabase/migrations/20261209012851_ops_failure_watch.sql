SET local check_function_bodies = off;

CREATE TABLE "internal"."ops_failure_watch" (
  "source"           text                     NOT NULL,
  "code"             text                     NOT NULL,
  "subject"          text                     NOT NULL,
  "first_seen_at"    timestamp with time zone NOT NULL,
  "last_seen_at"     timestamp with time zone NOT NULL,
  "unreported_count" integer                  NOT NULL,
  "last_context"     jsonb                    NOT NULL,
  "reported_at"      timestamp with time zone,
  CONSTRAINT "ops_failure_watch_last_context_check" CHECK ((jsonb_typeof(last_context) = 'object'::text)),
  CONSTRAINT "ops_failure_watch_pkey" PRIMARY KEY (source, code, subject),
  CONSTRAINT "ops_failure_watch_seen_order_check" CHECK ((last_seen_at >= first_seen_at)),
  CONSTRAINT "ops_failure_watch_unreported_count_check" CHECK ((unreported_count >= 0))
);

ALTER TABLE "internal"."ops_failure_watch"
  ENABLE ROW LEVEL SECURITY;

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
      (e.value ->> 'failure_count')::integer AS failure_count,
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

REVOKE ALL ON FUNCTION "public"."fn_ops_failures_mark_reported"(jsonb) FROM PUBLIC, "anon", "authenticated";

CREATE OR REPLACE FUNCTION public.fn_ops_failures_sync (
  p_limit integer
)
  RETURNS TABLE (
    source        text,
    code          text,
    subject       text,
    failure_count integer,
    first_seen_at timestamp with time zone,
    last_seen_at  timestamp with time zone,
    context       jsonb,
    reported_at   timestamp with time zone
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'pg_catalog', 'pg_temp'
  AS $function$
#variable_conflict use_column
BEGIN
  WITH taken AS (
    DELETE FROM internal.ops_failures AS f
    WHERE f.id IN (
      SELECT o.id
      FROM internal.ops_failures AS o
      ORDER BY o.occurred_at, o.id
      LIMIT 1000
      FOR UPDATE SKIP LOCKED
    )
    RETURNING f.id, f.source, f.code, f.context, f.occurred_at,
      COALESCE((
        SELECT k.key || ':' || (f.context ->> k.key)
        FROM unnest(ARRAY['shipment_id', 'dispute_id', 'order_id', 'seller_id', 'product_id', 'target_id'])
          WITH ORDINALITY AS k (key, position)
        WHERE jsonb_typeof(f.context -> k.key) IN ('string', 'number')
        ORDER BY k.position
        LIMIT 1
      ), '') AS subject
  ),
  folded AS (
    -- One row per key: the window gives the key's totals, DISTINCT ON keeps
    -- the newest row for its context.
    SELECT DISTINCT ON (t.source, t.code, t.subject)
      t.source, t.code, t.subject,
      min(t.occurred_at) OVER k AS first_seen_at,
      max(t.occurred_at) OVER k AS last_seen_at,
      (count(*) OVER k)::integer AS row_count,
      t.context
    FROM taken AS t
    WINDOW k AS (PARTITION BY t.source, t.code, t.subject)
    ORDER BY t.source, t.code, t.subject, t.occurred_at DESC, t.id DESC
  )
  INSERT INTO internal.ops_failure_watch AS w
    (source, code, subject, first_seen_at, last_seen_at, unreported_count, last_context)
  SELECT d.source, d.code, d.subject, d.first_seen_at, d.last_seen_at, d.row_count, d.context
  FROM folded AS d
  ON CONFLICT ON CONSTRAINT ops_failure_watch_pkey DO UPDATE
  SET first_seen_at = LEAST(w.first_seen_at, EXCLUDED.first_seen_at),
      last_seen_at = GREATEST(w.last_seen_at, EXCLUDED.last_seen_at),
      unreported_count = w.unreported_count + EXCLUDED.unreported_count,
      last_context = CASE WHEN EXCLUDED.last_seen_at >= w.last_seen_at
        THEN EXCLUDED.last_context ELSE w.last_context END;

  DELETE FROM internal.ops_failure_watch AS w
  WHERE w.unreported_count = 0
    AND w.last_seen_at < now() - interval '1 day';

  RETURN QUERY
  SELECT w.source, w.code, w.subject, w.unreported_count, w.first_seen_at, w.last_seen_at,
    w.last_context, w.reported_at
  FROM internal.ops_failure_watch AS w
  WHERE w.unreported_count > 0
    AND (w.reported_at IS NULL OR w.reported_at <= now() - interval '24 hours')
  ORDER BY w.first_seen_at, w.source, w.code, w.subject
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 100), 100));
END;
$function$;

REVOKE ALL ON FUNCTION "public"."fn_ops_failures_sync"(integer) FROM PUBLIC, "anon", "authenticated";

COMMENT ON COLUMN "internal"."ops_failure_watch"."reported_at" IS 'When Sentry accepted the last report of this failure (set by fn_ops_failures_mark_reported), NULL until one was. The mark is a compare-and-set on this value, so a late or repeated mark changes nothing.';

COMMENT ON COLUMN "internal"."ops_failure_watch"."unreported_count" IS 'internal.ops_failures rows folded in since the last report Sentry accepted. fn_ops_failures_sync reports the failure while this is above 0 and reported_at is NULL or 24 hours old; fn_ops_failures_mark_reported subtracts the rows a delivered report stood for.';

COMMENT ON TABLE "internal"."ops_failure_watch" IS 'cron-watchdog report state per repeated ops failure (#913): the internal.ops_failures rows of one (source, code, subject) folded into one row, with when it was first and last seen, the rows not yet reported to Sentry, the newest context, and when Sentry accepted the last report. subject is the first of shipment_id, dispute_id, order_id, seller_id, product_id, target_id in the row context, as key:value, or empty. Retention: bounded: fn_ops_failures_sync deletes a row once all its failures were reported and none came for a day.';

REVOKE ALL ON FUNCTION "public"."fn_ops_failures_mark_reported"(jsonb) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_ops_failures_mark_reported"(jsonb) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_ops_failures_mark_reported"(jsonb) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_ops_failures_sync"(integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_ops_failures_sync"(integer) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_ops_failures_sync"(integer) TO "service_role";
