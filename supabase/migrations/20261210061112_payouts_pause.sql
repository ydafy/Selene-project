SET local check_function_bodies = off;

ALTER TABLE "public"."system_settings"
  ADD COLUMN "payouts_paused" boolean NOT NULL DEFAULT false;

ALTER TABLE "public"."system_settings"
  ADD COLUMN "payouts_paused_reason" text;

ALTER TABLE "public"."system_settings"
  ADD COLUMN "payouts_paused_at" timestamp WITH time zone;

ALTER TABLE "public"."system_settings"
  ADD COLUMN "payouts_paused_by" uuid;

CREATE OR REPLACE FUNCTION public.fn_admin_get_payouts_pause()
  RETURNS TABLE (
    paused             boolean,
    reason             text,
    paused_at          timestamp with time zone,
    paused_by          uuid,
    paused_by_username text
  )
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
  AS $function$
-- The emergency payout pause for admin-web (#777, odd/tasks/payout-emergency-pause.md
-- S3, S7). The pause columns have no client grant, so admins read them here.
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT s.payouts_paused, s.payouts_paused_reason, s.payouts_paused_at,
           s.payouts_paused_by, p.username
    FROM public.system_settings s
    LEFT JOIN public.profiles p ON p.id = s.payouts_paused_by
    WHERE s.id = 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SYSTEM_SETTINGS_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."fn_admin_get_payouts_pause"() FROM PUBLIC, "anon";

CREATE OR REPLACE FUNCTION public.fn_admin_set_payouts_pause (
  p_paused             boolean,
  p_reason             text                     DEFAULT NULL::text,
  p_expected_paused_at timestamp with time zone DEFAULT NULL::timestamp WITH time zone
)
  RETURNS TABLE (
    paused             boolean,
    reason             text,
    paused_at          timestamp with time zone,
    paused_by          uuid,
    paused_by_username text
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
  AS $function$
-- Emergency pause for money sent to sellers (#777, odd/tasks/payout-emergency-pause.md
-- S3). Any active admin turns it on with a reason or turns it off. Each change
-- writes one admin_audit_logs row; asking for the current state changes
-- nothing and writes no row. A missing settings row is refused, never created:
-- the payout functions already read a missing row as paused. A resume names
-- the pause it ends with the payouts_paused_at the admin confirmed; another or
-- a missing one means the pause changed while the admin looked at it, so the
-- resume is refused (PAYOUTS_PAUSE_CHANGED) and nothing changes. The pause
-- stops new claims, fences and transfer begins; it does not cancel a Stripe
-- call whose database step already committed (S8).
DECLARE
    v_actor  uuid := auth.uid();
    v_row    public.system_settings%ROWTYPE;
    v_reason text;
BEGIN
    IF v_actor IS NULL OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501';
    END IF;

    IF p_paused IS NULL THEN
        RAISE EXCEPTION 'PAUSED_REQUIRED' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_row FROM public.system_settings WHERE id = 1 FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'SYSTEM_SETTINGS_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF v_row.payouts_paused IS DISTINCT FROM p_paused THEN
        IF p_paused THEN
            -- btrim() strips spaces only; a reason of tabs or newlines is blank too.
            v_reason := regexp_replace(p_reason, '^\s+|\s+$', '', 'g');
            IF v_reason IS NULL OR v_reason = '' THEN
                RAISE EXCEPTION 'PAUSE_REASON_REQUIRED' USING ERRCODE = '22023';
            END IF;
            IF length(v_reason) > 500 THEN
                RAISE EXCEPTION 'PAUSE_REASON_TOO_LONG' USING ERRCODE = '22023';
            END IF;

            UPDATE public.system_settings
            SET payouts_paused = true,
                payouts_paused_reason = v_reason,
                payouts_paused_at = now(),
                payouts_paused_by = v_actor
            WHERE id = 1;

            INSERT INTO public.admin_audit_logs (admin_id, action_type, target_id, details)
            VALUES (v_actor, 'PAYOUTS_PAUSED', NULL, jsonb_build_object('reason', v_reason));
        ELSE
            -- Compared on the row locked FOR UPDATE above, so a pause that
            -- another admin ended and restarted is never resumed by a stale
            -- confirmation.
            IF p_expected_paused_at IS NULL
               OR p_expected_paused_at IS DISTINCT FROM v_row.payouts_paused_at THEN
                RAISE EXCEPTION 'PAYOUTS_PAUSE_CHANGED';
            END IF;

            UPDATE public.system_settings
            SET payouts_paused = false,
                payouts_paused_reason = NULL,
                payouts_paused_at = NULL,
                payouts_paused_by = NULL
            WHERE id = 1;

            INSERT INTO public.admin_audit_logs (admin_id, action_type, target_id, details)
            VALUES (v_actor, 'PAYOUTS_RESUMED', NULL, jsonb_build_object(
                'previous_reason', v_row.payouts_paused_reason,
                'paused_at', v_row.payouts_paused_at,
                'paused_by', v_row.payouts_paused_by));
        END IF;
    END IF;

    RETURN QUERY
    SELECT s.payouts_paused, s.payouts_paused_reason, s.payouts_paused_at,
           s.payouts_paused_by, p.username
    FROM public.system_settings s
    LEFT JOIN public.profiles p ON p.id = s.payouts_paused_by
    WHERE s.id = 1;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text, timestamp WITH time zone) FROM PUBLIC, "anon";

CREATE OR REPLACE FUNCTION public.fn_begin_manual_payout_create_fence (
  p_run_id uuid
)
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
  AS $function$
DECLARE
  v_stage TEXT;
  v_version INTEGER;
  v_token TEXT;
  v_paused BOOLEAN;
BEGIN
  -- Payout pause (#777, odd/tasks/payout-emergency-pause.md S4, S8): FOR SHARE
  -- waits for fn_admin_set_payouts_pause's FOR UPDATE, so a pause committed
  -- after the Edge Function read it still stops the money here. Paused or a
  -- missing settings row: the fence never opens.
  SELECT payouts_paused INTO v_paused FROM public.system_settings WHERE id = 1 FOR SHARE;
  IF NOT FOUND OR v_paused IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'PAYOUTS_PAUSED';
  END IF;

  SELECT cpr.release_stage, cpr.release_stage_version, cpr.payout_claim_token
  INTO v_stage, v_version, v_token
  FROM public.connect_payout_runs cpr
  WHERE cpr.id = p_run_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PAYOUT_RUN_NOT_FOUND';
  END IF;

  IF v_token IS NOT NULL THEN
    -- Slice 3 residual race closure: the executor claim is inspected under
    -- the same row lock as the fence write, so a worker claim that lands
    -- concurrently conflicts atomically instead of racing the manual path
    -- between the inspect and the fence update. Any held token conflicts —
    -- a live lease means a worker is mid-flight, and a lapsed lease is
    -- reclaimed only by the worker claim flow, never by a manual bypass.
    RAISE EXCEPTION 'EXECUTOR_CLAIM_HELD';
  END IF;

  IF v_stage IS NOT NULL
    AND v_stage NOT IN (
      'release_accepted',
      'transfer_created',
      'awaiting_connected_balance'
    ) THEN
    -- Includes payout_create_in_progress (already fenced: reconcile, never
    -- recreate) and every terminal or action_required stage.
    RAISE EXCEPTION 'PAYOUT_CREATE_FENCE_CONFLICT';
  END IF;

  UPDATE public.connect_payout_runs
  SET release_stage = 'payout_create_in_progress',
      release_stage_version = v_version + 1,
      payout_create_attempted_at = now(),
      updated_at = now()
    WHERE id = p_run_id;

  RETURN v_version + 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_begin_payout_create_fence (
  p_run_id                 uuid,
  p_claim_token            text,
  p_expected_stage_version integer
)
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
  AS $function$
DECLARE
  v_version INTEGER;
  v_token TEXT;
  v_stage TEXT;
  v_expires TIMESTAMPTZ;
  v_paused BOOLEAN;
BEGIN
  -- Payout pause (#777, odd/tasks/payout-emergency-pause.md S4, S8): FOR SHARE
  -- waits for fn_admin_set_payouts_pause's FOR UPDATE, so a pause committed
  -- after the Edge Function read it still stops the money here. Paused or a
  -- missing settings row: the fence never opens. A fence that committed before
  -- the pause is not undone: its Stripe create still runs.
  SELECT payouts_paused INTO v_paused FROM public.system_settings WHERE id = 1 FOR SHARE;
  IF NOT FOUND OR v_paused IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'PAYOUTS_PAUSED';
  END IF;

  SELECT cpr.release_stage, cpr.release_stage_version, cpr.payout_claim_token,
         cpr.payout_claim_expires_at
  INTO v_stage, v_version, v_token, v_expires
  FROM public.connect_payout_runs cpr
  WHERE cpr.id = p_run_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PAYOUT_RUN_NOT_FOUND';
  END IF;

  IF p_claim_token IS NULL OR v_token IS NULL OR v_token <> p_claim_token THEN
    RAISE EXCEPTION 'STALE_CLAIM';
  END IF;

  -- A lapsed lease means the worker lost durable ownership: it must abort
  -- without opening the fence, and the Stripe create must never run. Wall
  -- clock, not the transaction start: the lease can lapse while this call
  -- waits for the settings or run lock.
  IF v_expires IS NULL OR v_expires <= clock_timestamp() THEN
    RAISE EXCEPTION 'CLAIM_LEASE_EXPIRED';
  END IF;

  IF p_expected_stage_version IS NULL OR v_version <> p_expected_stage_version THEN
    RAISE EXCEPTION 'STAGE_VERSION_CONFLICT';
  END IF;

  IF v_stage <> 'awaiting_connected_balance' THEN
    RAISE EXCEPTION 'PAYOUT_CREATE_FENCE_CONFLICT';
  END IF;

  UPDATE public.connect_payout_runs
  SET release_stage = 'payout_create_in_progress',
      release_stage_version = v_version + 1,
      payout_create_attempted_at = now(),
      updated_at = now()
    WHERE id = p_run_id;

  RETURN v_version + 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_begin_shipment_transfer (
  p_run_id                 uuid,
  p_shipment_id            uuid,
  p_expected_stage_version integer
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_run public.connect_payout_runs%ROWTYPE;
  v_mapping public.connect_payout_run_shipments%ROWTYPE;
  v_shipment public.shipments%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_row public.admin_connect_payout_release_view%ROWTYPE;
  v_token UUID;
  v_paused BOOLEAN;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;
  -- Payout pause (#777, odd/tasks/payout-emergency-pause.md S4, S8): FOR SHARE
  -- waits for fn_admin_set_payouts_pause's FOR UPDATE, so a pause committed
  -- after the Edge Function read it still stops the money here. Paused or a
  -- missing settings row: no transfer starts.
  SELECT payouts_paused INTO v_paused FROM public.system_settings WHERE id = 1 FOR SHARE;
  IF NOT FOUND OR v_paused IS DISTINCT FROM FALSE THEN RAISE EXCEPTION 'PAYOUTS_PAUSED'; END IF;
  -- Match existing resume/terminal lock order: run, mapping, shipment. A
  -- cancellation owns only shipment/operation and reads transfer fences without
  -- locking mappings, so it cannot form a reverse-order lock cycle.
  SELECT * INTO v_run FROM public.connect_payout_runs WHERE id = p_run_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIPMENT_TRANSFER_OWNERSHIP_CONFLICT'; END IF;
  IF p_expected_stage_version IS NULL
    OR v_run.release_stage_version IS DISTINCT FROM p_expected_stage_version
    OR v_run.status IS DISTINCT FROM 'pending_reconciliation'
    OR (v_run.release_stage IS NOT NULL AND v_run.release_stage NOT IN ('release_accepted','awaiting_connected_balance'))
    OR v_run.stripe_payout_id IS NOT NULL
    OR v_run.payout_claim_token IS NOT NULL OR v_run.payout_claim_expires_at IS NOT NULL
    OR v_run.payout_create_attempted_at IS NOT NULL OR v_run.paid_at IS NOT NULL
    OR v_run.failed_at IS NOT NULL OR v_run.failure_reason IS NOT NULL
    OR v_run.action_required_reason IS NOT NULL
    OR EXISTS (SELECT 1 FROM public.connect_payout_runs WHERE retry_of_run_id = v_run.id) THEN
    RAISE EXCEPTION 'SHIPMENT_TRANSFER_OWNERSHIP_CONFLICT';
  END IF;
  SELECT * INTO v_mapping FROM public.connect_payout_run_shipments
    WHERE run_id = p_run_id AND shipment_id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIPMENT_TRANSFER_OWNERSHIP_CONFLICT'; END IF;
  IF v_mapping.status IS DISTINCT FROM 'pending_reconciliation' THEN
    RAISE EXCEPTION 'SHIPMENT_TRANSFER_OWNERSHIP_CONFLICT';
  END IF;
  SELECT * INTO v_shipment FROM public.shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIPMENT_NOT_FOUND'; END IF;

  -- Read after the shared shipment lock, with the live clock after lock waits.
  IF EXISTS (SELECT 1 FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id
      AND (external_started_at IS NOT NULL OR claim_expires_at > clock_timestamp())) THEN
    RAISE EXCEPTION 'SHIPMENT_CANCELLATION_OPERATION_ACTIVE';
  END IF;
  IF v_shipment.stripe_transfer_id IS NOT NULL OR v_shipment.stripe_payout_id IS NOT NULL THEN
    RAISE EXCEPTION 'SHIPMENT_FUNDS_ALREADY_RELEASED';
  END IF;
  IF EXISTS (SELECT 1 FROM public.connect_payout_run_shipments
    WHERE shipment_id = p_shipment_id AND transfer_started_at IS NOT NULL) THEN
    RAISE EXCEPTION 'SHIPMENT_TRANSFER_RECONCILIATION_REQUIRED';
  END IF;
  IF v_shipment.status IS DISTINCT FROM 'completed' OR v_shipment.completed_at IS NULL THEN
    RAISE EXCEPTION 'SHIPMENT_NOT_COMPLETED';
  END IF;

  -- Reuse the canonical allocation/read model, not caller amounts or a second
  -- financial formula. Only this run's own active marker may be tolerated.
  SELECT * INTO v_row FROM public.admin_connect_payout_release_view WHERE shipment_id = p_shipment_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIPMENT_TRANSFER_INELIGIBLE'; END IF;
  IF v_shipment.seller_id IS DISTINCT FROM v_run.seller_id
    OR v_row.stripe_account_id IS NULL OR v_row.stripe_onboarding_status IS DISTINCT FROM 'complete'
    OR v_row.stripe_payment_intent_id IS NULL
    OR v_row.release_amount_cents IS NULL OR v_row.release_amount_cents <= 0
    OR v_mapping.net_payout_cents IS DISTINCT FROM v_row.release_amount_cents
    OR v_run.amount_cents IS DISTINCT FROM
      (SELECT sum(net_payout_cents) FROM public.connect_payout_run_shipments WHERE run_id = p_run_id)
    OR (v_row.is_eligible IS DISTINCT FROM true AND v_row.ineligible_reason IS DISTINCT FROM 'already_released')
    OR EXISTS (SELECT 1 FROM public.connect_payout_run_shipments
      WHERE shipment_id = p_shipment_id AND run_id <> p_run_id
        AND status IN ('pending_reconciliation','paid','reconciliation_needed')) THEN
    RAISE EXCEPTION 'SHIPMENT_TRANSFER_INELIGIBLE';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.fn_get_connect_account_actionability(v_row.stripe_account_id)
    WHERE is_actionable = true) THEN
    RAISE EXCEPTION 'CONNECT_ACCOUNT_NOT_ACTIONABLE';
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = v_shipment.order_id;
  IF NOT FOUND OR v_order.stripe_charge_id IS NULL OR btrim(v_order.stripe_charge_id) = ''
    OR v_order.stripe_transfer_group IS NULL OR btrim(v_order.stripe_transfer_group) = '' THEN
    RAISE EXCEPTION 'MISSING_SETTLEMENT_CONTEXT';
  END IF;
  v_token := gen_random_uuid();
  UPDATE public.connect_payout_run_shipments
    SET transfer_started_at = clock_timestamp(), transfer_token = v_token
    WHERE id = v_mapping.id;
  -- No run stage/version mutation: preserve the existing resume intent epoch.
  RETURN jsonb_build_object('transfer_token', v_token,
    'amount', v_row.release_amount_cents, 'currency', 'mxn',
    'destination', v_row.stripe_account_id, 'source_transaction', v_order.stripe_charge_id,
    'transfer_group', v_order.stripe_transfer_group,
    'idempotency_key', v_run.idempotency_key || ':' || v_run.id::text || ':' || p_shipment_id::text,
    'metadata', jsonb_build_object('app_name','selene','run_id',v_run.id,
      'shipment_id',p_shipment_id,'seller_id',v_run.seller_id,'order_id',v_order.id));
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_claim_awaiting_balance_payout_run (
  p_lease_seconds integer DEFAULT 300
)
  RETURNS TABLE (
    run_id           uuid,
    actor_id         uuid,
    seller_id        uuid,
    amount_cents     integer,
    idempotency_key  text,
    shipment_ids     uuid[],
    claim_token      text,
    stage_version    integer,
    claim_expires_at timestamp with time zone
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
  AS $function$
DECLARE
  v_lease TIMESTAMPTZ;
  v_run_id UUID;
  v_actor_id UUID;
  v_seller_id UUID;
  v_amount INTEGER;
  v_idempotency_key TEXT;
  v_shipment_ids UUID[];
  v_claim_token TEXT;
  v_stage_version INTEGER;
  v_paused BOOLEAN;
BEGIN
  IF p_lease_seconds IS NULL OR p_lease_seconds < 1 OR p_lease_seconds > 900 THEN
    RAISE EXCEPTION 'INVALID_LEASE_SECONDS';
  END IF;

  -- Payout pause (#777, odd/tasks/payout-emergency-pause.md S4, S8): FOR SHARE
  -- waits for fn_admin_set_payouts_pause's FOR UPDATE, so a pause committed
  -- after the Edge Function read it still stops the money here. Paused or a
  -- missing settings row: nothing to claim. A claim committed before the pause
  -- still meets the pause at its fence; a Stripe call whose fence committed
  -- before the pause is not cancelled.
  SELECT payouts_paused INTO v_paused FROM public.system_settings WHERE id = 1 FOR SHARE;
  IF NOT FOUND OR v_paused IS DISTINCT FROM FALSE THEN
    RETURN;
  END IF;

  SELECT
    cpr.id,
    cpr.actor_id,
    cpr.seller_id,
    cpr.amount_cents::integer,
    cpr.idempotency_key,
    cpr.release_stage_version
  INTO
    v_run_id,
    v_actor_id,
    v_seller_id,
    v_amount,
    v_idempotency_key,
    v_stage_version
  FROM public.connect_payout_runs cpr
  LEFT JOIN public.profiles_private pp ON pp.id = cpr.seller_id
  LEFT JOIN internal.connect_account_actionability caa
    ON caa.stripe_account_id = pp.stripe_account_id
  WHERE cpr.status = 'pending_reconciliation'
    AND cpr.stripe_payout_id IS NULL
    -- Only the executor-eligible pre-payout stage; a run fenced in
    -- payout_create_in_progress is reconciliation territory, never a second
    -- create.
    AND (
      cpr.release_stage = 'awaiting_connected_balance'
      OR cpr.release_stage IS NULL
    )
    -- Derived actionability: an account evidencing a documented non-actionable
    -- state (errored, verification_failed,
    -- tokenized_account_number_deactivated, payouts_disabled) is never
    -- claimed; unevidenced accounts default to actionable.
    AND COALESCE(caa.is_actionable, TRUE)
    -- Deferred runs stay deferred until their next attempt is due.
    AND (
      cpr.next_attempt_at IS NULL
      OR cpr.next_attempt_at <= now()
    )
    -- Absent or expired lease only; an actively leased run is never handed to
    -- a second worker.
    -- Wall clock, not the transaction start: a lease that lapsed while this
    -- call waited for a lock is expired.
    AND (
      cpr.payout_claim_expires_at IS NULL
      OR cpr.payout_claim_expires_at <= clock_timestamp()
    )
    AND EXISTS (
      SELECT 1
      FROM public.connect_payout_run_shipments m
      WHERE m.run_id = cpr.id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.connect_payout_run_shipments m
      JOIN public.shipments s ON s.id = m.shipment_id
      WHERE m.run_id = cpr.id
        AND (
          m.status <> 'pending_reconciliation'
          OR s.stripe_transfer_id IS NULL
        )
    )
  -- Fair scheduling across all due candidates: order by each run's readiness
  -- instant — a never-deferred arrival became ready at created_at, a
  -- deferred run becomes ready again at next_attempt_at — so a due deferred
  -- run is claimed ahead of any newer arrival whose backoff has not been
  -- waiting as long. FIFO within the same readiness time. Prioritizing
  -- never-deferred arrivals ahead of due deferred runs (the legacy
  -- nulls-first ordering) would permanently starve due deferred runs under
  -- sustained arrivals. Not-yet-due runs are excluded by the WHERE gate
  -- above; a just-deferred run is not claimable again in the same tick
  -- because its backoff (minimum one minute) sets next_attempt_at in the
  -- future.
  ORDER BY COALESCE(cpr.next_attempt_at, cpr.created_at), cpr.created_at
  FOR UPDATE OF cpr SKIP LOCKED
  LIMIT 1;

  IF v_run_id IS NULL THEN
    RETURN;
  END IF;

  -- The lease starts on the wall clock after the settings and run locks, so a
  -- wait for either never eats the requested duration (#777).
  v_lease := clock_timestamp() + make_interval(secs => p_lease_seconds);

  UPDATE public.connect_payout_runs
  SET payout_claim_token = gen_random_uuid()::text,
      payout_claim_expires_at = v_lease,
      -- Legacy admission: normalize a pre-fencing run into the stage model
      -- under the claim it just received.
      release_stage = COALESCE(release_stage, 'awaiting_connected_balance'),
      -- Every claim mints a new fencing epoch: the unconditional version
      -- bump invalidates any write an earlier claim holder could still be
      -- about to make, so a re-claimed lease can never reuse the previous
      -- token+version pair.
      release_stage_version = release_stage_version + 1,
      updated_at = now()
  WHERE id = v_run_id
  RETURNING payout_claim_token, release_stage_version
    INTO v_claim_token, v_stage_version;

  SELECT array_agg(m.shipment_id ORDER BY m.shipment_id)
  INTO v_shipment_ids
  FROM public.connect_payout_run_shipments m
  WHERE m.run_id = v_run_id;

  RETURN QUERY SELECT
    v_run_id,
    v_actor_id,
    v_seller_id,
    v_amount,
    v_idempotency_key,
    v_shipment_ids,
    v_claim_token,
    v_stage_version,
    v_lease;
END;
$function$;

ALTER TABLE "public"."system_settings"
  ADD CONSTRAINT "system_settings_payouts_pause_details_check" CHECK ((((payouts_paused = true) AND (payouts_paused_reason IS NOT NULL) AND (payouts_paused_at IS
    NOT NULL) AND (payouts_paused_by IS
    NOT NULL)) OR ((payouts_paused = false) AND (payouts_paused_reason IS NULL) AND (payouts_paused_at IS NULL) AND (payouts_paused_by IS NULL))));

ALTER TABLE "public"."system_settings"
  ADD CONSTRAINT "system_settings_payouts_paused_by_fkey" FOREIGN KEY (payouts_paused_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;

CREATE INDEX ix_system_settings_payouts_paused_by ON public.system_settings USING btree (payouts_paused_by)
  WHERE (payouts_paused_by IS NOT NULL);

COMMENT ON COLUMN "public"."system_settings"."payouts_paused" IS 'Emergency pause for money sent to sellers (#777). While true, release-connect-payout and resume-pending-payouts create no Stripe transfer or payout: fn_claim_awaiting_balance_payout_run claims no run, and fn_begin_payout_create_fence, fn_begin_manual_payout_create_fence and fn_begin_shipment_transfer raise PAYOUTS_PAUSED. It does not cancel a Stripe call whose claim, fence or transfer begin committed before the pause did; wait for it, then check. Server-only; admins change it through fn_admin_set_payouts_pause.';

GRANT EXECUTE ON FUNCTION "public"."fn_admin_get_payouts_pause"() TO "authenticated";

REVOKE ALL ON FUNCTION "public"."fn_admin_get_payouts_pause"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_get_payouts_pause"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_get_payouts_pause"() TO "service_role";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text, timestamp WITH time zone) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text, timestamp WITH time zone) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text, timestamp WITH time zone) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text, timestamp WITH time zone) TO "service_role";
