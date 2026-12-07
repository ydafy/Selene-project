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
  v_deleted_at timestamptz;
  v_audit_id uuid;
  -- Trim every kind of whitespace (tabs and newlines too), as the modal does.
  v_reason text := regexp_replace(p_reason, '^\s+|\s+$', '', 'g');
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

  SELECT status, deleted_at INTO v_previous_status, v_deleted_at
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

  IF v_deleted_at IS NOT NULL THEN
    RETURN false;
  END IF;

  INSERT INTO public.admin_audit_logs (admin_id, action_type, target_id, details)
  VALUES (
    v_auth_user_id,
    'PRODUCT_SOFT_DELETE',
    p_product_id,
    jsonb_build_object('reason', v_reason, 'previous_status', v_previous_status::text)
  )
  RETURNING id INTO v_audit_id;

  -- The link tells restore which hide set this deleted_at; a later deletion
  -- by the seller (device clock, no link) goes back to moderation.
  UPDATE public.products
  SET deleted_at = now(),
      status = 'hidden'::public.product_status,
      admin_hide_audit_id = v_audit_id,
      updated_at = now()
  WHERE id = p_product_id;

  RETURN true;
END;
$function$;

GRANT EXECUTE ON FUNCTION "public"."fn_admin_soft_delete_product"(uuid, text) TO "authenticated";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_soft_delete_product"(uuid, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_admin_soft_delete_product"(uuid, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_admin_soft_delete_product"(uuid, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_admin_soft_delete_product"(uuid, text) FROM PUBLIC, "anon";
