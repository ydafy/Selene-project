CREATE OR REPLACE FUNCTION public.fn_get_dispute_admin_notes (
  p_dispute_id uuid
)
  RETURNS text
  LANGUAGE plpgsql
  STABLE
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_notes text;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;

  SELECT d.admin_notes INTO v_notes
  FROM public.disputes d
  WHERE d.id = p_dispute_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DISPUTE_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  RETURN v_notes;
END;
$function$;

COMMENT ON FUNCTION public.fn_get_dispute_admin_notes(uuid) IS 'Returns a dispute''s admin_notes to an active admin. The notes are internal admin text, so client roles have no SELECT on that column and admins read it only through this function. NULL means the dispute has no notes; a missing dispute raises DISPUTE_NOT_FOUND.';

GRANT EXECUTE ON FUNCTION "public"."fn_get_dispute_admin_notes"(uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION "public"."fn_get_dispute_admin_notes"(uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_get_dispute_admin_notes"(uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_get_dispute_admin_notes"(uuid) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_get_dispute_admin_notes"(uuid) FROM PUBLIC, "anon";
