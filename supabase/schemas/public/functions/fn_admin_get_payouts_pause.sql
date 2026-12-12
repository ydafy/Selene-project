CREATE OR REPLACE FUNCTION public.fn_admin_get_payouts_pause ()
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

GRANT EXECUTE ON FUNCTION "public"."fn_admin_get_payouts_pause"() TO "authenticated";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_get_payouts_pause"() TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_admin_get_payouts_pause"() FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_get_payouts_pause"() TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_admin_get_payouts_pause"() FROM PUBLIC, "anon";
