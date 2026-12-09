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
  p_paused boolean,
  p_reason text    DEFAULT NULL::text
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
-- the payout functions already read a missing row as paused.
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

REVOKE ALL ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text) FROM PUBLIC, "anon";

ALTER TABLE "public"."system_settings"
  ADD CONSTRAINT "system_settings_payouts_pause_details_check" CHECK ((((payouts_paused = true) AND (payouts_paused_reason IS NOT NULL) AND (payouts_paused_at IS
    NOT NULL) AND (payouts_paused_by IS
    NOT NULL)) OR ((payouts_paused = false) AND (payouts_paused_reason IS NULL) AND (payouts_paused_at IS NULL) AND (payouts_paused_by IS NULL))));

ALTER TABLE "public"."system_settings"
  ADD CONSTRAINT "system_settings_payouts_paused_by_fkey" FOREIGN KEY (payouts_paused_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;

CREATE INDEX ix_system_settings_payouts_paused_by ON public.system_settings USING btree (payouts_paused_by)
  WHERE (payouts_paused_by IS NOT NULL);

COMMENT ON COLUMN "public"."system_settings"."payouts_paused" IS 'Emergency pause for money sent to sellers (#777). While true, release-connect-payout and resume-pending-payouts create no Stripe transfer or payout. Server-only; admins change it through fn_admin_set_payouts_pause.';

GRANT EXECUTE ON FUNCTION "public"."fn_admin_get_payouts_pause"() TO "authenticated";

REVOKE ALL ON FUNCTION "public"."fn_admin_get_payouts_pause"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_get_payouts_pause"() TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_get_payouts_pause"() TO "service_role";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_set_payouts_pause"(boolean, text) TO "service_role";
