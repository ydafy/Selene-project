SET local check_function_bodies = off;

ALTER TABLE "public"."notifications"
  DROP CONSTRAINT "notifications_event_kind_catalogue_chk";

DROP FUNCTION "public"."fn_register_push_token"(text, text);

ALTER TABLE "public"."push_tokens"
  ADD COLUMN "locale" text NOT NULL DEFAULT 'en'::text;

-- reason: pre-launch, #652 moves notifications to events
-- squawk-ignore ban-drop-not-null
ALTER TABLE "public"."notifications" ALTER COLUMN "title" DROP NOT NULL;

CREATE TYPE "public"."notification_event_kind" AS ENUM (
  'order.payment_confirmed',
  'shipment.cancelled',
  'shipment.refund_failed',
  'dispute.opened',
  'dispute.verdict',
  'product.approved',
  'product.approved_with_note',
  'product.rejected',
  'return.seller_evidence_submitted',
  'return.delivered',
  'product.available',
  'product.interest',
  'shipment.in_transit',
  'shipment.delivered',
  'shipment.funds_released',
  'shipment.refunded',
  'shipment.label_deadline',
  'shipment.payout_blocked'
);

-- Postgres refuses to change the type of a column a trigger's WHEN clause reads,
-- so the push trigger is dropped and created again around the change.
DROP TRIGGER trg_notifications_enqueue_push ON public.notifications;

-- reason: pre-launch, #652 moves notifications to events
-- squawk-ignore changing-column-type
ALTER TABLE "public"."notifications" ALTER COLUMN "event_kind" TYPE public.notification_event_kind USING "event_kind"::public.notification_event_kind;

CREATE TRIGGER trg_notifications_enqueue_push
  AFTER INSERT ON public.notifications
  FOR EACH ROW
  WHEN ((new.event_kind IS NOT NULL))
  EXECUTE FUNCTION public.fn_enqueue_push_deliveries();

-- reason: pre-launch, #652 moves notifications to events
-- squawk-ignore changing-column-type
ALTER TABLE "public"."push_event_policy" ALTER COLUMN "event_kind" TYPE public.notification_event_kind USING "event_kind"::public.notification_event_kind;

CREATE OR REPLACE FUNCTION public.fn_claim_push_deliveries (
  p_limit   integer,
  p_max_age interval DEFAULT '06:00:00'::interval
)
  RETURNS TABLE (
    delivery_id     uuid,
    claim_token     uuid,
    expo_token      text,
    platform        text,
    channel         text,
    title           text,
    message         text,
    action_path     text,
    notification_id uuid,
    event_kind      text
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
  AS $function$
#variable_conflict use_column
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'INVALID_PUSH_CLAIM_LIMIT';
  END IF;

  IF p_max_age IS NULL OR p_max_age <= interval '0' THEN
    RAISE EXCEPTION 'INVALID_PUSH_CLAIM_MAX_AGE';
  END IF;

  RETURN QUERY
  WITH due AS (
    SELECT d.id,
           CASE
             WHEN d.status = 'sending' AND d.attempts >= 5 THEN 'attempts_exhausted'
             WHEN n.read IS TRUE THEN 'notification_read'
             WHEN n.deleted_at IS NOT NULL THEN 'notification_deleted'
             WHEN n.created_at < now() - p_max_age THEN 'expired'
             WHEN t.user_id IS DISTINCT FROM d.user_id THEN 'token_reassigned'
             WHEN t.disabled_at IS NOT NULL THEN 'token_disabled'
             WHEN p.id IS NULL OR p.deleted_at IS NOT NULL THEN 'account_closed'
           END AS skip_reason
    FROM public.push_deliveries d
    JOIN public.notifications n ON n.id = d.notification_id
    JOIN public.push_tokens t ON t.id = d.push_token_id
    LEFT JOIN public.profiles p ON p.id = d.user_id
    WHERE (d.status = 'pending' AND d.next_attempt_at <= now())
       OR (d.status = 'sending' AND d.claimed_at <= now() - interval '5 minutes')
    ORDER BY d.next_attempt_at, d.created_at
    LIMIT p_limit
    FOR UPDATE OF d SKIP LOCKED
  ), upd AS (
    UPDATE public.push_deliveries d SET
      status = CASE
        WHEN due.skip_reason IS NULL THEN 'sending'
        WHEN due.skip_reason = 'attempts_exhausted' THEN 'failed'
        ELSE 'skipped'
      END,
      claim_token = CASE WHEN due.skip_reason IS NULL THEN gen_random_uuid() END,
      claimed_at = CASE WHEN due.skip_reason IS NULL THEN now() END,
      attempts = d.attempts + CASE WHEN due.skip_reason IS NULL THEN 1 ELSE 0 END,
      last_error = COALESCE(due.skip_reason, d.last_error),
      updated_at = now()
    FROM due
    WHERE d.id = due.id
    RETURNING d.id, d.claim_token, d.channel, d.notification_id, d.push_token_id, d.user_id, due.skip_reason
  )
  SELECT upd.id, upd.claim_token, t.token, t.platform, upd.channel,
         n.title, n.message, n.action_path, upd.notification_id, n.event_kind::text
  FROM upd
  JOIN public.notifications n ON n.id = upd.notification_id
  JOIN public.push_tokens t ON t.id = upd.push_token_id
  WHERE upd.skip_reason IS NULL
    AND t.user_id = upd.user_id
  ORDER BY upd.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_notify_shipment_milestone (
  p_shipment_id uuid,
  p_event_kind  text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
  AS $function$
DECLARE
  v_order_id uuid;
  v_buyer_id uuid;
BEGIN
  IF p_event_kind IS NULL OR p_event_kind NOT IN ('shipment.in_transit', 'shipment.delivered') THEN
    RAISE EXCEPTION 'INVALID_SHIPMENT_MILESTONE';
  END IF;

  SELECT s.order_id, o.buyer_id INTO v_order_id, v_buyer_id
  FROM public.shipments s
  JOIN public.orders o ON o.id = s.order_id
  WHERE s.id = p_shipment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHIPMENT_NOT_FOUND';
  END IF;

  INSERT INTO public.notifications (
    user_id, event_kind, source_event_key, event_payload,
    type, title, message, action_path
  ) VALUES (
    v_buyer_id,
    p_event_kind::public.notification_event_kind,
    p_event_kind || ':' || p_shipment_id::text,
    jsonb_build_object('order_id', v_order_id, 'shipment_id', p_shipment_id,
                       'recipient_role', 'buyer'),
    CASE WHEN p_event_kind = 'shipment.in_transit' THEN 'info' ELSE 'success' END,
    CASE WHEN p_event_kind = 'shipment.in_transit' THEN 'Tu envío va en camino'
         ELSE 'Tu envío fue entregado' END,
    CASE WHEN p_event_kind = 'shipment.in_transit'
         THEN 'La paquetería ya lleva un envío de tu pedido. Puedes seguirlo desde tu pedido.'
         ELSE 'Revisa tus productos. Tienes 48 horas desde la entrega para reportar un problema.' END,
    '/profile/orders/' || v_order_id::text
      || COALESCE('?shipment_id=' || p_shipment_id::text, '')
  )
  ON CONFLICT (source_event_key, user_id) WHERE source_event_key IS NOT NULL DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_register_push_token (
  p_token    text,
  p_platform text,
  p_locale   text
)
  RETURNS void
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public', 'pg_temp'
  AS $function$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_user_id AND deleted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'ACCOUNT_CLOSED';
  END IF;

  IF p_token IS NULL
     OR char_length(p_token) > 255
     OR p_token !~ '^Expo(nent)?PushToken\[[^\]\s]+\]$' THEN
    RAISE EXCEPTION 'INVALID_PUSH_TOKEN';
  END IF;

  IF p_platform IS NULL OR p_platform NOT IN ('ios', 'android') THEN
    RAISE EXCEPTION 'INVALID_PUSH_PLATFORM';
  END IF;

  IF p_locale IS NULL OR p_locale NOT IN ('en', 'es') THEN
    RAISE EXCEPTION 'INVALID_PUSH_LOCALE';
  END IF;

  INSERT INTO public.push_tokens (user_id, token, platform, locale)
  VALUES (v_user_id, p_token, p_platform, p_locale)
  ON CONFLICT (token) DO UPDATE SET
    user_id = EXCLUDED.user_id,
    platform = EXCLUDED.platform,
    locale = EXCLUDED.locale,
    updated_at = now(),
    disabled_at = NULL,
    disabled_reason = NULL;
END;
$function$;

REVOKE ALL ON FUNCTION "public"."fn_register_push_token"(text, text, text) FROM PUBLIC, "anon";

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
  v_notif_title TEXT;
  v_notif_msg TEXT;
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

  -- 8. Resolver textos dinámicos de la Notificación para el vendedor
  IF p_verdict = 'REJECT' THEN
    v_notif_title := 'Producto Rechazado';
    v_event_kind := 'product.rejected';
    v_notif_type := 'error';
    v_notif_msg := 'Tu producto "' || v_product_name || '" ha sido rechazado. Motivo: ' || COALESCE(trim(p_public_note), 'No especificado por el administrador.');
    v_action_path := '/verify/' || p_product_id::text;
  ELSE
    v_notif_title := 'Producto Verificado';
    v_action_path := '/product/' || p_product_id::text;
    IF p_public_note IS NOT NULL AND trim(p_public_note) <> '' THEN
      v_event_kind := 'product.approved_with_note';
      v_notif_type := 'warning';
      v_notif_msg := '¡Listo! Tu producto "' || v_product_name || '" ya está a la venta. Nota del administrador: ' || trim(p_public_note);
    ELSE
      v_event_kind := 'product.approved';
      v_notif_type := 'success';
      v_notif_msg := '¡Felicidades! Tu producto "' || v_product_name || '" ha sido aprobado por moderación.';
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
    jsonb_build_object('product_id', p_product_id, 'recipient_role', 'seller'),
    v_notif_title,
    v_notif_msg,
    v_notif_type,
    false,
    v_action_path
  )
  ON CONFLICT (source_event_key, user_id) WHERE source_event_key IS NOT NULL DO NOTHING;

  RETURN true;
END;
$function$;

ALTER TABLE "public"."notifications"
  ADD CONSTRAINT "notifications_untyped_title_chk" CHECK (((event_kind IS NOT NULL) OR (title IS NOT NULL)));

ALTER TABLE "public"."push_tokens"
  ADD CONSTRAINT "push_tokens_locale_check" CHECK ((locale = ANY (ARRAY['en'::text, 'es'::text])));

COMMENT ON FUNCTION "public"."fn_register_push_token"(text, text, text) IS 'Client RPC (SECURITY DEFINER, authenticated only): registers the caller''s Expo push token with the device locale (en or es) that push notifications use. A token owned by another user moves to the caller; re-registering updates the locale and clears the disabled state. Idempotent.';

COMMENT ON TABLE "public"."push_event_policy" IS 'Allowlist of notification (event_kind, recipient_role) pairs that are also delivered by push, with the Android channel. The kinds come from the notification_event_kind enum. Read by fn_enqueue_push_deliveries. To push a new kind, insert one row. Retention: bounded: configuration.';

COMMENT ON TYPE "public"."notification_event_kind" IS 'The one list of notification event kinds (#652): notifications.event_kind and push_event_policy.event_kind use it. To add a kind, add a value here.';

GRANT EXECUTE ON FUNCTION "public"."fn_register_push_token"(text, text, text) TO "authenticated";

REVOKE ALL ON FUNCTION "public"."fn_register_push_token"(text, text, text) FROM "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_register_push_token"(text, text, text) TO "postgres";

GRANT EXECUTE ON FUNCTION "public"."fn_register_push_token"(text, text, text) TO "service_role";
