-- The carrier balance rules (a label loss needs an accepted carrier
-- cancellation, an approved review or the overdue payout source; a returned
-- balance has no loss) live only in internal.fn_assert_shipment_carrier_balance
-- since P24 dropped the CHECKs (#648). This file pins that every writer of the
-- label loss calls it, except the overdue payout completion, which the rule
-- exempts, and that no client role can write the loss directly.
begin;
select plan(3);

select is(
  (select array_agg(p.proname::text order by p.proname)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'internal')
      and p.prosrc ~* 'label_cost_loss_cents\s*='
      and p.prosrc !~* 'fn_assert_shipment_carrier_balance'),
  array['fn_complete_overdue_payout_refund']::text[],
  'every label loss writer but the overdue completion calls fn_assert_shipment_carrier_balance');

select is(
  (select array_agg(p.proname::text order by p.proname)
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'internal')
      and p.prosrc ~* 'INSERT INTO public\.shipment_carrier_cancellations'),
  array['fn_record_shipment_carrier_cancellation']::text[],
  'only the carrier writer inserts a carrier row');

select is(
  (select count(*)
     from unnest(array['anon', 'authenticated', 'service_role']) r
    where has_column_privilege(r, 'public.shipment_cancellation_operations',
            'label_cost_loss_cents', 'UPDATE')),
  0::bigint,
  'no client role can update the label loss directly');

select * from finish();
rollback;
