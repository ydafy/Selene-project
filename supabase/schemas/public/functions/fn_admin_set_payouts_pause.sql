CREATE OR REPLACE FUNCTION public.fn_admin_set_payouts_pause (
  p_paused             boolean,
  p_reason             text DEFAULT NULL,
  p_expected_paused_at timestamp with time zone DEFAULT NULL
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

GRANT EXECUTE ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text, timestamp with time zone) TO "authenticated";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text, timestamp with time zone) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text, timestamp with time zone) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text, timestamp with time zone) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text, timestamp with time zone) FROM PUBLIC, "anon";
