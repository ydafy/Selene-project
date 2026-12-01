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
  -- The public note without whitespace at both ends, '' when it is blank.
  -- Set after the admin check; computed in step 2b.
  v_public_note TEXT;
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

  -- 2b. Trim the public note with the whitespace JavaScript trim() removes
  -- (ASCII spaces and line breaks, no-break space, BOM, Unicode space
  -- separators, line and paragraph separators), so the writer and the notice
  -- renderers agree on a blank note. btrim with a character set is linear.
  v_public_note := btrim(
    p_public_note,
    E' \t\n\r\013\f' || U&'\00A0\FEFF\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000'
  );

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

  IF p_verdict = 'REJECT' AND COALESCE(v_public_note, '') = '' THEN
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
      public_note = NULLIF(v_public_note, ''),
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
      'admin_note', v_public_note,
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
    v_payload := v_payload || jsonb_build_object('note', NULLIF(v_public_note, ''));
    v_action_path := '/verify/' || p_product_id::text;
  ELSE
    v_action_path := '/product/' || p_product_id::text;
    IF v_public_note <> '' THEN
      v_event_kind := 'product.approved_with_note';
      v_notif_type := 'warning';
      v_payload := v_payload || jsonb_build_object('note', v_public_note);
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

GRANT EXECUTE ON FUNCTION "public"."fn_resolve_product_verdict"(uuid, uuid, text, text, text) TO "authenticated";

GRANT EXECUTE ON FUNCTION "public"."fn_resolve_product_verdict"(uuid, uuid, text, text, text) TO "service_role";

REVOKE ALL ON FUNCTION "public"."fn_resolve_product_verdict"(uuid, uuid, text, text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_resolve_product_verdict"(uuid, uuid, text, text, text) TO "postgres";

REVOKE ALL ON FUNCTION "public"."fn_resolve_product_verdict"(uuid, uuid, text, text, text) FROM PUBLIC, "anon";
