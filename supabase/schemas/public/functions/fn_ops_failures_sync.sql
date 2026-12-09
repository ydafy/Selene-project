-- cron-watchdog ops failure report state (#913, odd/tasks/sentry-observability.md
-- S13, T26). A writer that fails the same way on every run adds one
-- internal.ops_failures row per run; reporting each row would send the same
-- failure to Sentry every run and use up the error quota. In one call this
-- function:
-- 1. folds the oldest rows (at most 1,000 per call, rows locked by another call
--    are skipped) into internal.ops_failure_watch, one row per
--    (source, code, subject), and deletes them. The subject is the first of
--    shipment_id, dispute_id, order_id, seller_id, product_id, target_id that
--    the row context holds as a string or number, as 'key:value', or '' when
--    none is there (run_id and admin_id change per run or caller, so they are
--    not subjects). The state keeps the first and last time seen, the count of
--    rows not reported yet, and the context of the newest row;
-- 2. deletes the state of a failure whose rows were all reported and that has
--    not come back for a day, so a later row is a new failure;
-- 3. returns the failures to report, oldest first, at most p_limit (clamped to
--    1..100, NULL is 100): rows not reported yet and no report Sentry accepted,
--    or the last one 24 hours ago or more. failure_count is the rows since the
--    last delivered report, reported_at the value the mark must match.
-- A failure is returned, not recorded: cron-watchdog records it with
-- fn_ops_failures_mark_reported once Sentry accepted it, so a report that was
-- not delivered comes back on the next call (at-least-once).
--
-- Grant review (AGENTS.md): SECURITY DEFINER because service_role holds no
-- privilege on internal.ops_failure_watch; the body reads no JWT role, so the
-- EXECUTE grant to service_role alone is its guard. PUBLIC, anon and
-- authenticated are revoked.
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
  VOLATILE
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

GRANT EXECUTE ON FUNCTION "public"."fn_ops_failures_sync"(integer) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_ops_failures_sync"(integer) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_ops_failures_sync"(integer) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_ops_failures_sync"(integer) FROM PUBLIC, "anon", "authenticated";
