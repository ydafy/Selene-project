-- Notification rows (#277 T13): the event kind enum (#652), the event metadata
-- CHECKs, the title rule for untyped rows and the per-recipient
-- dedupe index, and the owner policies: a user reads and updates only their
-- own notifications. The column grants (SELECT, UPDATE of read and deleted_at)
-- are asserted in schema_invariants.test.sql.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(23);
\ir ../fixtures/money.psql

select pg_temp.money_user(1311);
select pg_temp.money_user(1312);

-- 1. Event kinds: one enum (#652) ------------------------------------------
select enum_has_labels('public', 'notification_event_kind', array[
  'order.payment_confirmed', 'shipment.cancelled', 'shipment.refund_failed', 'dispute.opened',
  'dispute.verdict', 'product.approved', 'product.approved_with_note', 'product.rejected',
  'return.seller_evidence_submitted', 'return.delivered', 'product.available', 'product.interest',
  'shipment.in_transit', 'shipment.delivered', 'shipment.funds_released', 'shipment.refunded',
  'shipment.label_deadline', 'shipment.payout_blocked'],
  'notification_event_kind lists the 18 event kinds');
select col_type_is('public', 'notifications', 'event_kind', 'notification_event_kind',
  'notifications.event_kind uses the enum');
select col_type_is('public', 'push_event_policy', 'event_kind', 'notification_event_kind',
  'push_event_policy.event_kind uses the enum');

-- 2. Event metadata CHECKs --------------------------------------------------
select throws_ok(
  $$insert into public.notifications (user_id, type, title, event_payload) values (pg_temp.mu(1311), 'info', 'T', '[]'::jsonb)$$,
  '23514', null, 'event_payload must be a JSON object, not an array');
select throws_ok(
  $$insert into public.notifications (user_id, type, title, event_payload) values (pg_temp.mu(1311), 'info', 'T', '"x"'::jsonb)$$,
  '23514', null, 'event_payload must be a JSON object, not a scalar');
select throws_ok(
  $$insert into public.notifications (user_id, type, title, event_kind) values (pg_temp.mu(1311), 'info', 'T', 'dispute.opened')$$,
  '23514', null, 'event_kind without source_event_key is refused');
select throws_ok(
  $$insert into public.notifications (user_id, type, title, source_event_key) values (pg_temp.mu(1311), 'info', 'T', 't13-rules-key')$$,
  '23514', null, 'source_event_key without event_kind is refused');
select throws_ok(
  $$insert into public.notifications (user_id, type, title, event_kind, source_event_key) values (pg_temp.mu(1311), 'info', 'T', 'dispute.opened', '   ')$$,
  '23514', null, 'a blank source_event_key is refused');
select throws_ok(
  $$insert into public.notifications (user_id, type, title, event_kind, source_event_key) values (pg_temp.mu(1311), 'info', 'T', 'order.unknown', 't13-rules-unknown')$$,
  '22P02', null, 'an event_kind outside the enum is refused');
select lives_ok(
  $$insert into public.notifications (user_id, type, event_kind, source_event_key) values (pg_temp.mu(1311), 'info', 'product.available', 't13-rules-no-title')$$,
  'an event row without a title is accepted');
select throws_ok(
  $$insert into public.notifications (user_id, type) values (pg_temp.mu(1311), 'info')$$,
  '23514', null, 'an untyped row without a title is refused');
select lives_ok(
  $$insert into public.notifications (user_id, type, title) values (pg_temp.mu(1311), 'info', 'Untyped')$$,
  'an untyped row (no kind, no key, default payload) is accepted');
select is((select event_payload from public.notifications where user_id = pg_temp.mu(1311) and title = 'Untyped'),
  '{}'::jsonb, 'event_payload defaults to an empty object');

-- 3. Dedupe per recipient ---------------------------------------------------
insert into public.notifications (id, user_id, type, title, event_kind, source_event_key)
values (pg_temp.mu(1321), pg_temp.mu(1311), 'info', 'Typed A', 'dispute.opened', 't13-rules-dup');
select throws_ok(
  $$insert into public.notifications (user_id, type, title, event_kind, source_event_key) values (pg_temp.mu(1311), 'info', 'Again', 'dispute.verdict', 't13-rules-dup')$$,
  '23505', null, 'the same source_event_key for the same recipient is refused');
select lives_ok(
  $$insert into public.notifications (id, user_id, type, title, event_kind, source_event_key) values (pg_temp.mu(1322), pg_temp.mu(1312), 'info', 'Typed B', 'dispute.opened', 't13-rules-dup')$$,
  'the same source_event_key for another recipient is accepted');
select lives_ok(
  $$insert into public.notifications (user_id, type, title) values (pg_temp.mu(1311), 'info', 'Untyped'), (pg_temp.mu(1311), 'info', 'Untyped')$$,
  'rows without a source_event_key are never deduped');

-- 4. Owner policies ---------------------------------------------------------
select set_config('request.jwt.claims',
  json_build_object('sub', pg_temp.mu(1311), 'role', 'authenticated')::text, true);
set local role authenticated;
select is(
  (select count(*) from public.notifications where user_id in (pg_temp.mu(1311), pg_temp.mu(1312))),
  5::bigint, 'a user sees their own notifications');
select is(
  (select count(*) from public.notifications where user_id = pg_temp.mu(1312)),
  0::bigint, 'a user sees no notification of another user');
select is(
  (select count(*) from public.notifications where user_id <> pg_temp.mu(1311)),
  0::bigint, 'a user sees nothing but their own rows');

update public.notifications set read = true, deleted_at = now() where id = pg_temp.mu(1322);
update public.notifications set read = true where id = pg_temp.mu(1321);
reset role;
select is(
  (select read::text || ':' || coalesce(deleted_at::text, 'kept') from public.notifications where id = pg_temp.mu(1322)),
  'false:kept', 'updating another user''s notification changes nothing');
select is((select read from public.notifications where id = pg_temp.mu(1321)), true,
  'a user marks their own notification as read');

select set_config('request.jwt.claims',
  json_build_object('sub', pg_temp.mu(1311), 'role', 'authenticated')::text, true);
set local role authenticated;
update public.notifications set deleted_at = now() where id = pg_temp.mu(1321);
reset role;
select isnt((select deleted_at from public.notifications where id = pg_temp.mu(1321)), null,
  'a user deletes their own notification (soft delete)');

select set_config('request.jwt.claims',
  json_build_object('sub', pg_temp.mu(1312), 'role', 'authenticated')::text, true);
set local role authenticated;
select is(
  (select count(*) from public.notifications where user_id in (pg_temp.mu(1311), pg_temp.mu(1312))),
  1::bigint, 'the other user sees only their own row');
reset role;

select * from finish();
rollback;
