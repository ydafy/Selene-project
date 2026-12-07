SET local check_function_bodies = off;

DROP POLICY "products_insert" ON "public"."products";

DROP POLICY "products_update_owner_or_admin" ON "public"."products";

ALTER TABLE "public"."products"
  ADD COLUMN "admin_hide_audit_id" uuid;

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

ALTER TABLE "public"."products"
  ADD CONSTRAINT "products_admin_hide_audit_id_fkey" FOREIGN KEY (admin_hide_audit_id) REFERENCES public.admin_audit_logs(id) ON DELETE RESTRICT;

CREATE INDEX idx_products_admin_hide_audit_id ON public.products USING btree (admin_hide_audit_id)
  WHERE (admin_hide_audit_id IS NOT NULL);

CREATE POLICY "products_insert" ON "public"."products"
  FOR INSERT
  TO "authenticated"
  WITH
    CHECK
    (((( SELECT auth.uid() AS uid) = seller_id) AND (status = 'pending_verification'::public.product_status) AND (deleted_at IS NULL) AND (reserved_at IS NULL) AND
    (status_before_account_hold IS NULL) AND (admin_hide_audit_id IS NULL) AND ( SELECT public.fn_current_account_is_active() AS fn_current_account_is_active)));

CREATE POLICY "products_update_owner_or_admin" ON "public"."products"
  FOR UPDATE
  TO "authenticated"
  USING
    ((( SELECT public.is_admin() AS is_admin) OR ((seller_id = ( SELECT auth.uid() AS uid)) AND (deleted_at IS NULL) AND (status = ANY
    (ARRAY['pending_verification'::public.product_status, 'verified'::public.product_status, 'hidden'::public.product_status, 'rejected'::public.product_status])) AND
    ( SELECT public.fn_current_account_is_active() AS fn_current_account_is_active))))
  WITH
    CHECK
    ((( SELECT public.is_admin() AS is_admin) OR ((seller_id = ( SELECT auth.uid() AS uid)) AND (status = ANY (ARRAY['pending_verification'::public.product_status,
    'verified'::public.product_status,
    'hidden'::public.product_status])) AND (status_before_account_hold IS NULL) AND (admin_hide_audit_id IS NULL) AND
    ( SELECT public.fn_current_account_is_active() AS fn_current_account_is_active))));

COMMENT ON COLUMN "public"."products"."admin_hide_audit_id" IS 'The PRODUCT_SOFT_DELETE audit row of the admin hide that set deleted_at; fn_admin_restore_product reads the previous status from it and clears it. NULL when the listing is not hidden by an admin. Clients can never set it (products_insert, products_update).';
