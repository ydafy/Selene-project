CREATE OR REPLACE FUNCTION internal.fn_assert_shipment_carrier_balance (
  p_shipment_id uuid
)
  RETURNS void
  LANGUAGE plpgsql
  SET search_path TO ''
  AS $function$
DECLARE
  v_operation public.shipment_cancellation_operations%ROWTYPE;
  v_carrier public.shipment_carrier_cancellations%ROWTYPE;
BEGIN
  -- The two rules the operation's carrier_balance_consistent and
  -- carrier_balance_no_loss CHECKs held while the carrier and review columns
  -- lived on it. They read three tables, so every writer of the label loss or
  -- the carrier row calls this while it holds the operation lock.
  SELECT * INTO STRICT v_operation FROM public.shipment_cancellation_operations
    WHERE shipment_id = p_shipment_id;
  SELECT * INTO v_carrier FROM public.shipment_carrier_cancellations
    WHERE shipment_id = p_shipment_id;

  -- A label loss without an accepted carrier cancellation needs an approved
  -- review or an overdue payout refund.
  IF v_operation.label_cost_loss_cents IS NOT NULL
     AND v_carrier.outcome IS DISTINCT FROM 'accepted'
     AND v_operation.source IS DISTINCT FROM 'admin_overdue_payout'
     AND NOT EXISTS (SELECT 1 FROM public.shipment_cancellation_reviews
       WHERE shipment_id = p_shipment_id AND resolution = 'refund_approved') THEN
    RAISE EXCEPTION 'CARRIER_BALANCE_CONSISTENT' USING ERRCODE = 'check_violation';
  END IF;
  -- A returned carrier balance means Selene lost nothing on the label (a NULL
  -- loss passed the CHECK too).
  IF v_carrier.balance_returned IS TRUE AND v_operation.label_cost_loss_cents <> 0 THEN
    RAISE EXCEPTION 'CARRIER_BALANCE_NO_LOSS' USING ERRCODE = 'check_violation';
  END IF;
END;
$function$;

COMMENT ON FUNCTION "internal"."fn_assert_shipment_carrier_balance"(uuid) IS 'Raises CARRIER_BALANCE_CONSISTENT when an operation keeps a label loss without an accepted carrier cancellation, an approved review or the overdue payout source, and CARRIER_BALANCE_NO_LOSS when a returned carrier balance has a label loss other than 0 or NULL (SQLSTATE 23514). The caller holds the shipment and operation locks.';

REVOKE ALL ON FUNCTION "internal"."fn_assert_shipment_carrier_balance"(uuid) FROM "postgres";

GRANT EXECUTE ON FUNCTION "internal"."fn_assert_shipment_carrier_balance"(uuid) TO "postgres";

REVOKE ALL ON FUNCTION "internal"."fn_assert_shipment_carrier_balance"(uuid) FROM PUBLIC, "anon", "authenticated", "service_role";
