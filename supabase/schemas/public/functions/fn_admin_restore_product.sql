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
  v_seller_status public.account_status;
  v_seller_id uuid;
BEGIN
  v_auth_user_id := (current_setting('request.jwt.claims', true)::json->>'sub')::UUID;

  IF v_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED_NO_SESSION';
  END IF;

  IF NOT is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED_ADMIN_ONLY';
  END IF;

  SELECT seller_id INTO v_seller_id
  FROM public.products
  WHERE id = p_product_id;

  -- Lock the seller's account row before the listing, in the order a
  -- suspension takes them (account, then listings), so a suspension that
  -- commits while this restore runs is seen here instead of slipping past.
  SELECT status INTO v_seller_status
  FROM public.profiles_private
  WHERE id = v_seller_id
  FOR SHARE;

  SELECT deleted_at, admin_hide_audit_id INTO v_deleted_at, v_audit_id
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF v_deleted_at IS NULL THEN
    RETURN false;
  END IF;

  -- A suspended or banned seller (closure leaves the account banned) cannot
  -- get a listing back: it would show publicly and enter moderation while the
  -- seller cannot sell. Lift a suspension first; a missing row is not active.
  IF v_seller_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'SELLER_ACCOUNT_NOT_ACTIVE';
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
