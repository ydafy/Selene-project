SET local check_function_bodies = off;

CREATE OR REPLACE FUNCTION public.fn_cancel_shipment (
  p_shipment_id             uuid,
  p_cancelled_by_role       text,
  p_reason                  text,
  p_cancellation_loss_cents bigint DEFAULT NULL::bigint
)
  RETURNS TABLE (
    success       boolean,
    error_message text
  )
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO 'public'
  AS $function$
DECLARE
  v_order_id UUID;
  v_seller_id UUID;
  v_status public.order_status;
  v_buyer_id UUID;
  v_actual_stripe_fee_cents BIGINT;
  v_cancellation_loss_cents BIGINT;
  v_loss_update_cents BIGINT;
  v_next_cancellation_loss_cents BIGINT;
  v_refund_succeeded BOOLEAN;
  v_refund_resolved BOOLEAN;
BEGIN
  -- 1. Lock shipment and validate eligibility.
  SELECT order_id, seller_id, status
    INTO v_order_id, v_seller_id, v_status
  FROM public.shipments
  WHERE id = p_shipment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'SHIPMENT_NOT_FOUND'::TEXT;
    RETURN;
  END IF;

  IF v_status = 'cancelled' THEN
    RETURN QUERY SELECT true, 'ALREADY_CANCELLED'::TEXT;
    RETURN;
  END IF;

  IF v_status NOT IN ('paid', 'preparing') THEN
    RETURN QUERY SELECT false, 'CANNOT_CANCEL_IN_THIS_STATUS'::TEXT;
    RETURN;
  END IF;

  -- 2. Service-role-only mutation; Edge Functions/crons validate the actor.
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RETURN QUERY SELECT false, 'UNAUTHORIZED'::TEXT;
    RETURN;
  END IF;

  IF p_cancelled_by_role NOT IN ('buyer', 'seller', 'system') THEN
    RETURN QUERY SELECT false, 'UNAUTHORIZED'::TEXT;
    RETURN;
  END IF;

  -- The Stripe refund must be recorded as succeeded before the business
  -- cancellation: every caller records it first, so a missing operation or a
  -- missing refund means no confirmed refund. The one exception is a failed or
  -- canceled refund, or an escalation without one, that an admin resolved
  -- (fn_resolve_shipment_cancellation_refund). Both are read from their records
  -- (#648): one of the operation's refunds succeeded (the partial unique index
  -- on live refunds allows at most one), or the operation has a resolution.
  SELECT EXISTS (SELECT 1 FROM public.refunds r
                 WHERE r.cancellation_operation_id = p_shipment_id AND r.status = 'succeeded'),
         EXISTS (SELECT 1 FROM public.shipment_refund_resolutions x
                 WHERE x.shipment_id = p_shipment_id)
    INTO v_refund_succeeded, v_refund_resolved;

  IF NOT v_refund_succeeded AND NOT v_refund_resolved THEN
    RETURN QUERY SELECT false, 'REFUND_NOT_SUCCEEDED'::TEXT;
    RETURN;
  END IF;

  -- 3. Lock order for refund-loss reconciliation.
  SELECT buyer_id, actual_stripe_fee_cents, cancellation_loss_cents
    INTO v_buyer_id, v_actual_stripe_fee_cents, v_cancellation_loss_cents
  FROM public.orders
  WHERE id = v_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'ORDER_NOT_FOUND'::TEXT;
    RETURN;
  END IF;

  -- 4. Release products before publishing the shipment transition.
  PERFORM public.fn_release_listings(
    ARRAY(
      SELECT oi.product_id
      FROM public.order_items oi
      JOIN public.products p ON p.id = oi.product_id
      WHERE oi.shipment_id = p_shipment_id
    ),
    false,
    false
  );

  -- 5. Mark the shipment cancelled and persist any reconciled loss.
  UPDATE public.shipments
  SET status = 'cancelled', updated_at = now()
  WHERE id = p_shipment_id;

  IF p_cancellation_loss_cents IS NOT NULL AND v_actual_stripe_fee_cents IS NOT NULL THEN
    v_loss_update_cents := p_cancellation_loss_cents;
    v_next_cancellation_loss_cents := LEAST(
      COALESCE(v_actual_stripe_fee_cents, 0),
      COALESCE(v_cancellation_loss_cents, 0) + v_loss_update_cents
    );

    UPDATE public.orders
    SET cancellation_loss_cents = v_next_cancellation_loss_cents,
        updated_at = now()
    WHERE id = v_order_id;
  END IF;

  -- One notice per distinct recipient for this committed shipment transition.
  INSERT INTO public.notifications (
    user_id, event_kind, source_event_key, event_payload,
    type, title, message, action_path
  )
  SELECT recipients.user_id,
         'shipment.cancelled',
         'shipment.cancelled:' || p_shipment_id::text,
         jsonb_build_object('order_id', v_order_id, 'shipment_id', p_shipment_id,
                            'recipient_role', recipients.recipient_role),
         CASE WHEN recipients.recipient_role = 'buyer' THEN 'info' ELSE 'warning' END,
         CASE WHEN recipients.recipient_role = 'buyer' THEN 'Pedido cancelado'
              ELSE 'Venta cancelada' END,
         CASE WHEN recipients.recipient_role = 'buyer' THEN 'Se canceló un envío de tu pedido.'
              ELSE 'Se canceló tu envío; los productos regresaron a tu inventario.' END,
         '/profile/orders/' || v_order_id::text
           || COALESCE('?shipment_id=' || p_shipment_id::text, '')
  -- WHERE true disambiguates INSERT ... SELECT from JOIN ON before ON CONFLICT.
  FROM (
    SELECT v_buyer_id AS user_id, 'buyer' AS recipient_role
    UNION ALL
    SELECT v_seller_id, 'seller' WHERE v_seller_id IS DISTINCT FROM v_buyer_id
  ) recipients
  WHERE true
  ON CONFLICT (source_event_key, user_id) WHERE source_event_key IS NOT NULL DO NOTHING;

  RETURN QUERY SELECT true, NULL::TEXT;

EXCEPTION WHEN OTHERS THEN
  INSERT INTO internal.ops_failures (source, code, context)
  VALUES ('fn_cancel_shipment', SQLSTATE,
          jsonb_build_object('shipment_id', p_shipment_id, 'error', SQLERRM));
  RETURN QUERY SELECT false, 'INTERNAL_SERVER_ERROR'::TEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_complete_overdue_payout_refund (
  p_shipment_id uuid
)
  RETURNS jsonb
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_shipment public.shipments%ROWTYPE;
  v_operation public.shipment_cancellation_operations%ROWTYPE;
  v_refund_succeeded BOOLEAN;
  v_refund_repaid BOOLEAN;
  v_refund_id TEXT;
  v_buyer_id UUID;
  v_actual_stripe_fee_cents BIGINT;
  v_order_loss_cents BIGINT;
  v_mapping RECORD;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'UNAUTHORIZED'; END IF;

  -- The lock order of fn_begin_shipment_transfer and the run resume paths:
  -- runs, then mappings, then the shipment and its operation.
  PERFORM 1 FROM public.connect_payout_runs r
    WHERE r.id IN (SELECT m.run_id FROM public.connect_payout_run_shipments m
      WHERE m.shipment_id = p_shipment_id AND m.status IN ('pending_reconciliation', 'reconciliation_needed'))
    ORDER BY r.id FOR UPDATE;
  PERFORM 1 FROM public.connect_payout_run_shipments m
    WHERE m.shipment_id = p_shipment_id AND m.status IN ('pending_reconciliation', 'reconciliation_needed')
    ORDER BY m.id FOR UPDATE;
  SELECT * INTO v_shipment FROM public.shipments WHERE id = p_shipment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'SHIPMENT_NOT_FOUND'; END IF;
  SELECT * INTO v_operation FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id FOR UPDATE;
  IF NOT FOUND OR v_operation.source IS DISTINCT FROM 'admin_overdue_payout'
     OR v_operation.external_started_at IS NULL OR v_operation.refund_request IS NULL THEN
    RAISE EXCEPTION 'OVERDUE_REFUND_NOT_STARTED';
  END IF;

  -- The refund and its resolution are read from their records (#648), under the
  -- operation lock. One of the operation's refunds succeeded (the partial unique
  -- index on live refunds allows at most one), or an admin repaid the buyer by
  -- hand after every refund of the operation failed or was canceled. The
  -- response names the live refund, else the one the resolution names, else the
  -- operation's only refund.
  SELECT EXISTS (SELECT 1 FROM public.refunds r
                 WHERE r.cancellation_operation_id = p_shipment_id AND r.status = 'succeeded'),
         EXISTS (SELECT 1 FROM public.shipment_refund_resolutions x
                 WHERE x.shipment_id = p_shipment_id)
           AND EXISTS (SELECT 1 FROM public.refunds r WHERE r.cancellation_operation_id = p_shipment_id)
           AND NOT EXISTS (SELECT 1 FROM public.refunds r
                           WHERE r.cancellation_operation_id = p_shipment_id
                             AND r.status NOT IN ('failed', 'canceled')),
         COALESCE(
           (SELECT r.stripe_refund_id FROM public.refunds r
             WHERE r.cancellation_operation_id = p_shipment_id
               AND r.status NOT IN ('failed', 'canceled')),
           (SELECT r.stripe_refund_id FROM public.shipment_refund_resolutions x
             JOIN public.refunds r ON r.id = x.refund_id
             WHERE x.shipment_id = p_shipment_id),
           (SELECT min(r.stripe_refund_id) FROM public.refunds r
             WHERE r.cancellation_operation_id = p_shipment_id
             HAVING count(*) = 1))
    INTO v_refund_succeeded, v_refund_repaid, v_refund_id;

  IF v_shipment.status IS DISTINCT FROM 'refunded' THEN
    -- The Stripe refund must be recorded as succeeded before the database
    -- records the shipment as refunded (S3), unless it failed and an admin
    -- recorded repaying the buyer by hand (fn_resolve_shipment_cancellation_refund, L11).
    IF NOT v_refund_succeeded AND NOT v_refund_repaid THEN
      RAISE EXCEPTION 'REFUND_NOT_SUCCEEDED';
    END IF;
    IF v_shipment.status IS DISTINCT FROM 'completed' THEN
      RAISE EXCEPTION 'SHIPMENT_STATUS_UNEXPECTED: %', v_shipment.status;
    END IF;

    -- The status trigger derives the order status from its shipments.
    UPDATE public.shipments SET status = 'refunded', updated_at = now() WHERE id = p_shipment_id;

    -- The Stripe fee loss is the share of the order's actual fee (Stripe
    -- balance transaction) the Edge Function froze at the start, added as
    -- fn_cancel_shipment adds a cancellation's. It is recorded even when the
    -- order's actual fee was not saved (the Edge Function only logs that
    -- failure), and capped by that fee only when it is known (T10, L21). The
    -- label was used, so Selene also loses what the carrier charged for it.
    SELECT buyer_id, actual_stripe_fee_cents, cancellation_loss_cents
      INTO v_buyer_id, v_actual_stripe_fee_cents, v_order_loss_cents
      FROM public.orders WHERE id = v_shipment.order_id FOR UPDATE;
    IF v_operation.cancellation_loss_cents IS NOT NULL THEN
      UPDATE public.orders
        SET cancellation_loss_cents = LEAST(v_actual_stripe_fee_cents,
              COALESCE(v_order_loss_cents, 0) + v_operation.cancellation_loss_cents),
            updated_at = now()
        WHERE id = v_shipment.order_id;
    END IF;
    UPDATE public.shipment_cancellation_operations
      SET label_cost_loss_cents = v_shipment.label_provider_cost_cents
      WHERE shipment_id = p_shipment_id
      RETURNING * INTO v_operation;

    -- A mapping that never started a transfer is closed. A run left with no
    -- open mapping is closed too. A parked run that still holds other shipments
    -- waits for an admin, and its reason is no longer the one an account update
    -- resumes; one that already resumed may be transferring them and is left
    -- as it is (L12).
    FOR v_mapping IN
      UPDATE public.connect_payout_run_shipments m
        SET status = 'canceled', updated_at = now()
        WHERE m.shipment_id = p_shipment_id
          AND m.status IN ('pending_reconciliation', 'reconciliation_needed')
          AND m.transfer_started_at IS NULL
        RETURNING m.run_id
    LOOP
      IF NOT EXISTS (SELECT 1 FROM public.connect_payout_run_shipments m
        WHERE m.run_id = v_mapping.run_id
          AND m.status IN ('pending_reconciliation', 'paid', 'reconciliation_needed')) THEN
        UPDATE public.connect_payout_runs
          SET status = 'canceled', failure_reason = 'overdue_payout_refunded', failed_at = clock_timestamp(),
              action_required_reason = NULL, last_error = NULL, next_attempt_at = NULL,
              release_stage_version = release_stage_version + 1, updated_at = now()
          WHERE id = v_mapping.run_id AND stripe_payout_id IS NULL
            AND status IN ('pending_reconciliation', 'reconciliation_needed');
      ELSE
        UPDATE public.connect_payout_runs
          SET status = 'reconciliation_needed', release_stage = 'action_required',
              action_required_reason = 'overdue_payout_refunded',
              last_error = 'overdue_payout_refunded: ' || p_shipment_id::text,
              release_stage_version = release_stage_version + 1, updated_at = now()
          WHERE id = v_mapping.run_id AND stripe_payout_id IS NULL AND release_stage = 'action_required'
            AND status IN ('pending_reconciliation', 'reconciliation_needed');
      END IF;
    END LOOP;

    -- The buyer notice of a refund, as the dispute refund sends it, or of the
    -- manual repayment that replaced a failed one.
    INSERT INTO public.notifications (
      user_id, event_kind, source_event_key, event_payload, type, title, message, action_path
    )
    VALUES (
      v_buyer_id,
      'shipment.refunded',
      'shipment.refunded:' || p_shipment_id::text,
      jsonb_build_object('shipment_id', p_shipment_id, 'order_id', v_shipment.order_id,
        'recipient_role', 'buyer'),
      'success',
      'Te devolvimos tu dinero',
      CASE WHEN v_refund_succeeded
        THEN 'Reembolsamos tu compra a tu método de pago. Puede tardar de 5 a 10 días hábiles en verse en tu estado de cuenta.'
        ELSE 'El reembolso a tu método de pago no se completó, así que te devolvimos el dinero de tu compra por otro medio.'
      END,
      '/profile/orders/' || v_shipment.order_id::text || '?shipment_id=' || p_shipment_id::text
    )
    ON CONFLICT (source_event_key, user_id) WHERE source_event_key IS NOT NULL DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'shipment_id', p_shipment_id,
    'order_id', v_shipment.order_id,
    'shipment_status', 'refunded',
    'refund_id', v_refund_id,
    'refund_amount_cents', (v_operation.refund_request->>'amount')::BIGINT,
    'cancellation_loss_cents', v_operation.cancellation_loss_cents,
    'label_cost_loss_cents', v_operation.label_cost_loss_cents);
END;
$function$;
