CREATE OR REPLACE FUNCTION public.fn_admin_restore_product (
  p_product_id uuid
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
  AS $function$
DECLARE
  v_auth_user_id UUID;
  v_previous_status public.product_status;
  v_deleted_at timestamptz;
  v_audit_id uuid;
BEGIN
  v_auth_user_id := (current_setting('request.jwt.claims', true)::json->>'sub')::UUID;

  IF v_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED_NO_SESSION';
  END IF;

  IF NOT is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED_ADMIN_ONLY';
  END IF;

  SELECT deleted_at, admin_hide_audit_id INTO v_deleted_at, v_audit_id
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF v_deleted_at IS NULL THEN
    RETURN false;
  END IF;

  -- Read previous_status only from the admin hide linked to this deletion.
  -- Without a link (the seller deleted it, or account closure hid it) the
  -- listing goes back to moderation.
  SELECT (details->>'previous_status')::public.product_status
  INTO v_previous_status
  FROM public.admin_audit_logs
  WHERE id = v_audit_id
    AND target_id = p_product_id
    AND action_type = 'PRODUCT_SOFT_DELETE';

  -- Fallback to pending_verification if no admin log found (seller self-deleted).
  -- Never auto-approve to verified — force re-moderation.
  IF v_previous_status IS NULL THEN
    v_previous_status := 'pending_verification'::public.product_status;
  END IF;

  UPDATE public.products
  SET status = v_previous_status,
      deleted_at = NULL,
      admin_hide_audit_id = NULL,
      updated_at = now()
  WHERE id = p_product_id
    AND deleted_at IS NOT NULL;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.admin_audit_logs (admin_id, action_type, target_id, details)
  VALUES (
    v_auth_user_id,
    'PRODUCT_RESTORE',
    p_product_id,
    jsonb_build_object('restored_status', v_previous_status::text)
  );

  RETURN true;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_admin_restore_product"(uuid) TO "authenticated";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_restore_product"(uuid) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_admin_restore_product"(uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_restore_product"(uuid) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_admin_restore_product"(uuid) FROM PUBLIC, "anon";
