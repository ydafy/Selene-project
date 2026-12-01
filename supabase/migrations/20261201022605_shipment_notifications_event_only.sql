SET local check_function_bodies = off;

CREATE OR REPLACE FUNCTION internal.fn_notify_held_payouts()
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_row record;
  v_key text;
  v_is_reminder boolean;
  v_inserted integer;
  v_count integer := 0;
BEGIN
  FOR v_row IN
    SELECT v.shipment_id,
           v.seller_id,
           v.order_id,
           v.release_amount_cents,
           v.seller_payout_block_reason AS block_reason,
           CASE
             WHEN v.days_since_completed >= 14 THEN 14
             WHEN v.days_since_completed >= 7 THEN 7
             WHEN v.days_since_completed >= 3 THEN 3
             ELSE 0
           END AS stage
    FROM public.admin_connect_payout_release_view AS v
    WHERE v.status = 'completed'
      AND v.completed_at IS NOT NULL
      AND v.days_since_completed >= 0
      AND v.stripe_payment_intent_id IS NOT NULL
      AND v.stripe_transfer_id IS NULL
      AND v.release_amount_cents > 0
      AND v.ineligible_reason IS DISTINCT FROM 'active_dispute'
      AND v.payout_run_status IS DISTINCT FROM 'paid'
      AND v.seller_payout_block_reason IN (
        'onboarding_rejected',
        'onboarding_pending',
        'payouts_disabled',
        'errored',
        'verification_failed',
        'tokenized_account_number_deactivated'
      )
    ORDER BY v.completed_at, v.shipment_id
  LOOP
    BEGIN
      v_key := 'shipment.payout_blocked:' || v_row.shipment_id::text || ':' || v_row.stage::text;

      SELECT EXISTS (
        SELECT 1
        FROM public.notifications AS n
        WHERE n.user_id = v_row.seller_id
          AND n.source_event_key = ANY (ARRAY(
            SELECT 'shipment.payout_blocked:' || v_row.shipment_id::text || ':' || s.stage::text
            FROM unnest(ARRAY[0, 3, 7, 14]) AS s(stage)
            WHERE s.stage <> v_row.stage
          ))
      ) INTO v_is_reminder;

      INSERT INTO public.notifications (
        user_id, event_kind, source_event_key, event_payload, type, title, message, action_path
      ) VALUES (
        v_row.seller_id,
        'shipment.payout_blocked',
        v_key,
        jsonb_build_object(
          'order_id', v_row.order_id,
          'shipment_id', v_row.shipment_id,
          'amount_cents', v_row.release_amount_cents,
          'currency', 'mxn',
          'recipient_role', 'seller',
          'block_reason', v_row.block_reason,
          'reminder_stage', v_row.stage,
          'is_reminder', v_is_reminder
        ),
        'warning',
        NULL,
        NULL,
        '/sell/onboarding'
      )
      ON CONFLICT (source_event_key, user_id) WHERE source_event_key IS NOT NULL DO NOTHING;

      GET DIAGNOSTICS v_inserted = ROW_COUNT;
      v_count := v_count + v_inserted;
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO internal.ops_failures (source, code, context) VALUES ('fn_notify_held_payouts', SQLSTATE,
        jsonb_build_object('shipment_id', v_row.shipment_id, 'stage', v_row.stage, 'error', SQLERRM));
    END;
  END LOOP;

  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_notify_label_deadline_reminders()
  RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path TO ''
  AS $function$
DECLARE
  v_hours integer;
  v_now timestamptz := pg_catalog.statement_timestamp();
  v_count integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'fn_notify_label_deadline_reminders is service-role only' USING ERRCODE = '42501';
  END IF;

  SELECT ss.order_expiration_hours INTO v_hours
  FROM public.system_settings AS ss
  WHERE ss.id = 1;

  IF v_hours IS NULL OR v_hours <= 0 THEN
    RAISE EXCEPTION 'AUTO_CANCEL_SETTINGS_INVALID';
  END IF;

  INSERT INTO public.notifications (
    user_id, event_kind, source_event_key, event_payload, type, title, message, action_path
  )
  SELECT d.seller_id,
         'shipment.label_deadline',
         'shipment.label_deadline:' || d.id::text,
         jsonb_build_object('shipment_id', d.id, 'order_id', d.order_id,
           'deadline_at', d.deadline_at, 'recipient_role', 'seller', 'hours_left', d.hours_left),
         'warning',
         NULL,
         NULL,
         '/profile/orders/' || d.order_id::text
           || COALESCE('?shipment_id=' || d.id::text, '')
  FROM (
    SELECT c.id, c.order_id, c.seller_id, c.deadline_at,
           GREATEST(1, CEIL(EXTRACT(EPOCH FROM c.deadline_at - v_now) / 3600))::integer AS hours_left
    FROM (
      SELECT s.id, s.order_id, s.seller_id,
             s.created_at + pg_catalog.make_interval(hours => v_hours) AS deadline_at
      FROM public.shipments AS s
      WHERE s.status = 'paid'
        AND s.tracking_number IS NULL
        AND s.label_generation_state IN ('unclaimed', 'retryable_rejected')
        AND NOT EXISTS (
          SELECT 1
          FROM public.shipment_cancellation_operations AS op
          WHERE op.shipment_id = s.id
            AND (op.external_started_at IS NOT NULL OR op.claim_expires_at > v_now)
        )
    ) AS c
  ) AS d
  WHERE d.deadline_at > v_now AND d.deadline_at <= v_now + interval '12 hours'
  ON CONFLICT (source_event_key, user_id) WHERE source_event_key IS NOT NULL DO NOTHING;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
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
                       'recipient_role', 'buyer')
      -- The buyer's report window: fn_open_shipment_dispute refuses a dispute
      -- 48 hours after delivery (a constant there, not a system setting).
      || CASE WHEN p_event_kind = 'shipment.delivered'
              THEN jsonb_build_object('report_window_hours', 48)
              ELSE '{}'::jsonb END,
    CASE WHEN p_event_kind = 'shipment.in_transit' THEN 'info' ELSE 'success' END,
    NULL,
    NULL,
    '/profile/orders/' || v_order_id::text
      || COALESCE('?shipment_id=' || p_shipment_id::text, '')
  )
  ON CONFLICT (source_event_key, user_id) WHERE source_event_key IS NOT NULL DO NOTHING;
END;
$function$;
