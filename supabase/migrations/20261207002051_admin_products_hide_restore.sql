SET local check_function_bodies = off;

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
BEGIN
  v_auth_user_id := (current_setting('request.jwt.claims', true)::json->>'sub')::UUID;

  IF v_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED_NO_SESSION';
  END IF;

  IF NOT is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED_ADMIN_ONLY';
  END IF;

  SELECT deleted_at INTO v_deleted_at
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF v_deleted_at IS NULL THEN
    RETURN false;
  END IF;

  -- Read previous_status from the admin hide that set this deleted_at; an
  -- older admin hide says nothing about a later deletion by the seller.
  SELECT (details->>'previous_status')::public.product_status
  INTO v_previous_status
  FROM public.admin_audit_logs
  WHERE target_id = p_product_id
    AND action_type = 'PRODUCT_SOFT_DELETE'
    AND created_at >= v_deleted_at
  ORDER BY created_at DESC
  LIMIT 1;

  -- Fallback to pending_verification if no admin log found (seller self-deleted).
  -- Never auto-approve to verified — force re-moderation.
  IF v_previous_status IS NULL THEN
    v_previous_status := 'pending_verification'::public.product_status;
  END IF;

  UPDATE public.products
  SET status = v_previous_status,
      deleted_at = NULL,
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

CREATE OR REPLACE FUNCTION public.fn_admin_soft_delete_product (
  p_product_id uuid,
  p_reason     text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
  AS $function$
DECLARE
  v_auth_user_id UUID;
  v_previous_status public.product_status;
  v_reason text := btrim(p_reason);
BEGIN
  v_auth_user_id := (current_setting('request.jwt.claims', true)::json->>'sub')::UUID;

  IF v_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED_NO_SESSION';
  END IF;

  IF NOT is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED_ADMIN_ONLY';
  END IF;

  -- The audit keeps why a listing was hidden; the modal asks for at least 5 characters.
  IF v_reason IS NULL OR char_length(v_reason) < 5 THEN
    RAISE EXCEPTION 'REASON_TOO_SHORT';
  END IF;

  SELECT status INTO v_previous_status
  FROM public.products
  WHERE id = p_product_id
  FOR UPDATE;

  IF v_previous_status IS NULL THEN
    RETURN false;
  END IF;

  -- A listing in an order, a dispute or a sale belongs to a money flow; its
  -- status is owned by that flow, so an admin cannot hide it here.
  IF v_previous_status IN ('reserved', 'in_dispute', 'sold') THEN
    RAISE EXCEPTION 'PRODUCT_IN_MONEY_FLOW';
  END IF;

  UPDATE public.products
  SET deleted_at = now(),
      status = 'hidden'::public.product_status,
      updated_at = now()
  WHERE id = p_product_id
    AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO public.admin_audit_logs (admin_id, action_type, target_id, details)
  VALUES (
    v_auth_user_id,
    'PRODUCT_SOFT_DELETE',
    p_product_id,
    jsonb_build_object('reason', v_reason, 'previous_status', v_previous_status::text)
  );

  RETURN true;
END;
$function$;
