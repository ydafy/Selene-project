SET local check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.fn_notify_product_available (
  p_product_ids uuid[]
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
  AS $function$
BEGIN
  INSERT INTO public.notifications (
    user_id, event_kind, source_event_key, event_payload,
    title, message, type, read, action_path
  )
  SELECT
    f.user_id,
    'product.available',
    'product.available:' || p.id::text,
    jsonb_build_object('product_id', p.id, 'product_name', p.name, 'recipient_role', 'buyer'),
    NULL,
    NULL,
    'success',
    false,
    '/product/' || p.id::text
  FROM public.products p
  JOIN public.profiles_private pp ON pp.id = p.seller_id
  JOIN public.favorites f ON f.product_id = p.id
  WHERE p.id = ANY(p_product_ids)
    AND p.status = 'verified'
    AND p.deleted_at IS NULL
    AND pp.stripe_account_id IS NOT NULL
    AND pp.stripe_onboarding_status = 'complete'
    AND pp.status IS DISTINCT FROM 'suspended'
    AND pp.status IS DISTINCT FROM 'banned'
    AND f.user_id <> p.seller_id
  ON CONFLICT (source_event_key, user_id) WHERE source_event_key IS NOT NULL DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_notify_product_interest (
  p_product_id   uuid,
  p_favoriter_id uuid
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
  AS $function$
DECLARE
  v_product public.products%ROWTYPE;
  v_ready boolean;
  v_count integer;
  v_milestone integer;
  v_next_step text;
  v_action_path text;
BEGIN
  SELECT * INTO v_product
  FROM public.products
  WHERE id = p_product_id
    AND deleted_at IS NULL;

  IF NOT FOUND OR v_product.seller_id = p_favoriter_id THEN
    RETURN;
  END IF;

  SELECT COALESCE(
    pp.stripe_account_id IS NOT NULL
      AND pp.stripe_onboarding_status = 'complete'
      AND pp.status IS DISTINCT FROM 'suspended'
      AND pp.status IS DISTINCT FROM 'banned',
    false
  )
  INTO v_ready
  FROM public.profiles_private pp
  WHERE pp.id = v_product.seller_id;

  IF v_product.status = 'pending_verification' THEN
    v_next_step := 'send_evidence';
    v_action_path := '/verify/' || v_product.id::text;
  ELSIF v_product.status = 'in_review' THEN
    v_next_step := 'in_review';
    v_action_path := '/profile/listings';
  ELSIF v_product.status = 'verified' AND NOT COALESCE(v_ready, false) THEN
    v_next_step := 'activate_payments';
    v_action_path := '/sell/onboarding';
  ELSE
    RETURN;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.favorites
  WHERE product_id = v_product.id
    AND user_id <> v_product.seller_id;

  v_milestone := CASE
    WHEN v_count >= 25 THEN 25
    WHEN v_count >= 10 THEN 10
    WHEN v_count >= 5 THEN 5
    WHEN v_count >= 1 THEN 1
  END;

  IF v_milestone IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.notifications (
    user_id, event_kind, source_event_key, event_payload,
    title, message, type, read, action_path
  )
  VALUES (
    v_product.seller_id,
    'product.interest',
    'product.interest:' || v_product.id::text || ':' || v_milestone::text,
    jsonb_build_object(
      'product_id', v_product.id,
      'product_name', v_product.name,
      'milestone', v_milestone,
      'next_step', v_next_step,
      'recipient_role', 'seller'
    ),
    NULL,
    NULL,
    'info',
    false,
    v_action_path
  )
  ON CONFLICT (source_event_key, user_id) WHERE source_event_key IS NOT NULL DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_resolve_product_verdict (
  p_product_id      uuid,
  p_verification_id uuid,
  p_verdict         text,
  p_public_note     text DEFAULT NULL::text,
  p_private_note    text DEFAULT NULL::text
)
  RETURNS boolean
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
  AS $function$
DECLARE
  v_auth_user_id UUID;
  v_verification_id UUID;
  v_decision public.product_verification_decision;
  v_private_note_id UUID;
  v_locked_by UUID;
  v_lock_time TIMESTAMPTZ;
  v_seller_id UUID;
  v_product_name TEXT;
  v_audit_id UUID;
  v_event_kind public.notification_event_kind;
  v_payload JSONB;
  v_notif_type TEXT;
  v_action_path TEXT;
BEGIN
  -- 1. Extraer ID del Administrador desde la sesión segura del JWT
  v_auth_user_id := (current_setting('request.jwt.claims', true)::json->>'sub')::UUID;

  IF v_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED_NO_SESSION';
  END IF;

  -- 2. Validar que el usuario sea realmente un administrador
  IF NOT is_admin() THEN
    RAISE EXCEPTION 'UNAUTHORIZED_ADMIN_ONLY';
  END IF;

  -- 3. Cargar datos del producto y bloquear la fila para actualización
  SELECT p.seller_id, p.name
  INTO v_seller_id, v_product_name
  FROM public.products p
  WHERE p.id = p_product_id
  FOR UPDATE;

  -- The lock and the decision live on the attempt the admin reviewed, which
  -- must be the listing's open one (odd/tasks/verification-history.md S4, S5).
  SELECT v.id, v.decision, v.locked_by, v.locked_at
  INTO v_verification_id, v_decision, v_locked_by, v_lock_time
  FROM public.product_verifications v
  WHERE v.id = p_verification_id
    AND v.product_id = p_product_id
  FOR UPDATE;

  IF v_verification_id IS NULL THEN
    RAISE EXCEPTION 'VERIFICATION_NOT_OPEN';
  END IF;

  -- A decided attempt: repeating its decision writes nothing, unless a newer
  -- attempt is open; anything else is refused.
  IF v_decision IS NOT NULL THEN
    IF NOT EXISTS (
         SELECT 1 FROM public.product_verifications o
         WHERE o.product_id = p_product_id
           AND o.decision IS NULL
       )
       AND ((p_verdict = 'APPROVE' AND v_decision = 'approved')
         OR (p_verdict = 'REJECT' AND v_decision = 'rejected')) THEN
      RETURN true;
    END IF;
    RAISE EXCEPTION 'VERIFICATION_NOT_OPEN';
  END IF;

  -- 4. Validar concurrencia: que el bloqueo siga perteneciendo al administrador y no haya expirado (10 min)
  IF v_locked_by IS NULL OR v_locked_by IS DISTINCT FROM v_auth_user_id OR v_lock_time < (now() - interval '10 minutes') THEN
    RAISE EXCEPTION 'LOCK_EXPIRED_OR_STOLEN';
  END IF;

  IF p_verdict IS DISTINCT FROM 'APPROVE' AND p_verdict IS DISTINCT FROM 'REJECT' THEN
    RAISE EXCEPTION 'INVALID_VERDICT_VALUE';
  END IF;

  IF p_verdict = 'REJECT' AND COALESCE(trim(p_public_note), '') = '' THEN
    RAISE EXCEPTION 'REJECTION_NOTE_REQUIRED';
  END IF;

  -- 5. Insertar Nota Privada de Inteligencia del Admin (Solo si fue proporcionada)
  IF p_private_note IS NOT NULL AND trim(p_private_note) <> '' THEN
    INSERT INTO public.admin_user_notes (user_id, admin_id, content)
    VALUES (v_seller_id, v_auth_user_id, trim(p_private_note))
    RETURNING id INTO v_private_note_id;
  END IF;

  -- 6. Cerrar el intento con la decisión, liberar el lock y actualizar el estado del producto
  UPDATE public.product_verifications
  SET decision = CASE WHEN p_verdict = 'REJECT'
                   THEN 'rejected'::public.product_verification_decision
                   ELSE 'approved'::public.product_verification_decision END,
      decided_by = v_auth_user_id,
      decided_at = now(),
      public_note = NULLIF(trim(p_public_note), ''),
      private_note_id = v_private_note_id,
      locked_by = NULL,
      locked_at = NULL
  WHERE id = v_verification_id;

  UPDATE public.products
  SET status = CASE WHEN p_verdict = 'REJECT'
                 THEN 'rejected'::public.product_status
                 ELSE 'verified'::public.product_status END,
      updated_at = now()
  WHERE id = p_product_id;

  -- 7. Registrar Log de Auditoría Administrativa (Corregido: p_product_id sin castear a texto)
  INSERT INTO public.admin_audit_logs (admin_id, action_type, target_id, details)
  VALUES (
    v_auth_user_id,
    CASE WHEN p_verdict = 'REJECT' THEN 'PRODUCT_REJECT' ELSE 'PRODUCT_APPROVE' END,
    p_product_id, -- <-- FIX: Eliminamos el ::text para que coincida con el tipo UUID de la columna
    jsonb_build_object(
      'product_name', v_product_name,
      'seller_id', v_seller_id,
      'admin_note', trim(p_public_note),
      'verdict', p_verdict,
      'verification_id', v_verification_id
    )
  )
  RETURNING id INTO v_audit_id;

  -- 8. Event-only seller notice (#652): the app and push render the text from
  -- event_kind and event_payload; the payload freezes the name and the note.
  v_payload := jsonb_build_object(
    'product_id', p_product_id,
    'product_name', v_product_name,
    'recipient_role', 'seller'
  );
  IF p_verdict = 'REJECT' THEN
    v_event_kind := 'product.rejected';
    v_notif_type := 'error';
    v_payload := v_payload || jsonb_build_object('note', NULLIF(trim(p_public_note), ''));
    v_action_path := '/verify/' || p_product_id::text;
  ELSE
    v_action_path := '/product/' || p_product_id::text;
    IF p_public_note IS NOT NULL AND trim(p_public_note) <> '' THEN
      v_event_kind := 'product.approved_with_note';
      v_notif_type := 'warning';
      v_payload := v_payload || jsonb_build_object('note', trim(p_public_note));
    ELSE
      v_event_kind := 'product.approved';
      v_notif_type := 'success';
    END IF;
  END IF;

  -- 9. Insertar Notificación para el vendedor (Bypass seguro de RLS)
  INSERT INTO public.notifications (
    user_id, event_kind, source_event_key, event_payload,
    title, message, type, read, action_path
  ) VALUES (
    v_seller_id,
    v_event_kind,
    v_event_kind || ':' || p_product_id::text || ':' || v_audit_id::text,
    v_payload,
    NULL,
    NULL,
    v_notif_type,
    false,
    v_action_path
  )
  ON CONFLICT (source_event_key, user_id) WHERE source_event_key IS NOT NULL DO NOTHING;

  RETURN true;
END;
$function$;
