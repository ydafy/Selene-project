-- Emergency pause for outgoing money (#777, odd/tasks/payout-emergency-pause.md
-- S2-S4). system_settings holds the pause and its details, which clients
-- cannot read. Any active admin turns it on (with a reason) or off through
-- fn_admin_set_payouts_pause, which writes one admin_audit_logs row per change
-- and nothing when the state is already the one asked for. A plain user, a
-- suspended admin and anon are refused and nothing changes. A missing settings
-- row is refused, never created. A resume names the pause it ends by its
-- payouts_paused_at; another or a missing one is refused (PAYOUTS_PAUSE_CHANGED)
-- and changes nothing.
-- Runs against the local database only: `supabase start`, then `bun run test:db`.
begin;
select plan(56);

\ir ../fixtures/money.psql

-- The settings row this file works on, without depending on the seed's values.
insert into public.system_settings (
  id, service_fee_pct, insurance_rate, shipping_buffer_cents, return_label_fee_cents
) values (1, 0.1, 0.05, 0, 0)
on conflict (id) do nothing;
update public.system_settings
set payouts_paused = false, payouts_paused_reason = null,
    payouts_paused_at = null, payouts_paused_by = null
where id = 1;

-- Users: 7771 admin, 7772 plain user, 7773 suspended admin.
select pg_temp.money_user(7771, 'admin');
select pg_temp.money_user(7772);
select pg_temp.money_user(7773, 'admin');
update public.profiles_private set status = 'suspended' where id = pg_temp.mu(7773);

create function pg_temp.as_user(p_n integer) returns void language sql as $$
  select set_config('request.jwt.claims',
    format('{"sub": "%s", "role": "authenticated"}', pg_temp.mu(p_n)), true)
$$;

create function pg_temp.pause_state() returns text language sql as $$
  select coalesce(
    (select format('%s|%s|%s|%s', payouts_paused, coalesce(payouts_paused_reason, '-'),
       (payouts_paused_at is not null), coalesce(payouts_paused_by::text, '-'))
     from public.system_settings where id = 1),
    'missing')
$$;

create function pg_temp.audit_count(p_action text) returns bigint language sql as $$
  select count(*) from public.admin_audit_logs where action_type = p_action
$$;

grant execute on function pg_temp.pause_state() to anon, authenticated;
grant execute on function pg_temp.audit_count(text) to authenticated;

-- Columns -------------------------------------------------------------------------
select col_type_is('public', 'system_settings', 'payouts_paused', 'boolean',
  'payouts_paused is boolean');
select col_not_null('public', 'system_settings', 'payouts_paused',
  'payouts_paused is NOT NULL');
select col_default_is('public', 'system_settings', 'payouts_paused', 'false',
  'payouts_paused defaults to false');
select col_type_is('public', 'system_settings', 'payouts_paused_reason', 'text',
  'payouts_paused_reason is text');
select col_type_is('public', 'system_settings', 'payouts_paused_at',
  'timestamp with time zone', 'payouts_paused_at is timestamptz');
select col_type_is('public', 'system_settings', 'payouts_paused_by', 'uuid',
  'payouts_paused_by is uuid');
select fk_ok('public', 'system_settings', 'payouts_paused_by', 'public', 'profiles', 'id',
  'payouts_paused_by references profiles');

-- CHECK: the details are all set while paused and all null while not paused.
select throws_ok(
  $$update public.system_settings set payouts_paused = true where id = 1$$,
  '23514', null, 'pausing without the reason, date and author is refused');
select throws_ok(
  format($$update public.system_settings
           set payouts_paused = true, payouts_paused_reason = 'x',
               payouts_paused_at = now(), payouts_paused_by = null
           where id = 1$$),
  '23514', null, 'pausing without the author is refused');
select throws_ok(
  $$update public.system_settings set payouts_paused_reason = 'stale' where id = 1$$,
  '23514', null, 'a reason without a pause is refused');

-- Clients cannot read the pause columns.
select ok(
  not exists (
    select 1
    from unnest(array['anon', 'authenticated']) r(role_name)
    cross join unnest(array['payouts_paused', 'payouts_paused_reason',
      'payouts_paused_at', 'payouts_paused_by']) c(column_name)
    where has_column_privilege(r.role_name, 'public.system_settings', c.column_name, 'SELECT')
       or has_column_privilege(r.role_name, 'public.system_settings', c.column_name, 'UPDATE')
  ),
  'anon and authenticated neither read nor write the pause columns');

-- Function contract ---------------------------------------------------------------
select is_definer('public', 'fn_admin_set_payouts_pause',
  array['boolean', 'text', 'timestamp with time zone'],
  'fn_admin_set_payouts_pause is SECURITY DEFINER');
select is_definer('public', 'fn_admin_get_payouts_pause', array[]::text[],
  'fn_admin_get_payouts_pause is SECURITY DEFINER');
select is(
  (select string_agg(p.proname || ':' || array_to_string(p.proconfig, ','), ' ' order by p.proname)
   from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('fn_admin_get_payouts_pause', 'fn_admin_set_payouts_pause')),
  'fn_admin_get_payouts_pause:search_path=public, pg_temp fn_admin_set_payouts_pause:search_path=public, pg_temp',
  'both pin search_path public, pg_temp');

-- Anon ------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok(
  $$select public.fn_admin_set_payouts_pause(true, 'anon pause')$$,
  '42501', null, 'anon cannot pause');
select throws_ok(
  $$select * from public.fn_admin_get_payouts_pause()$$,
  '42501', null, 'anon cannot read the pause');
reset role;

-- Plain user ---------------------------------------------------------------------
select pg_temp.as_user(7772);
set local role authenticated;
select throws_ok(
  $$select public.fn_admin_set_payouts_pause(true, 'user pause')$$,
  '42501', 'ADMIN_REQUIRED', 'a plain user cannot pause');
select throws_ok(
  $$select * from public.fn_admin_get_payouts_pause()$$,
  '42501', 'ADMIN_REQUIRED', 'a plain user cannot read the pause');
reset role;

-- Suspended admin ----------------------------------------------------------------
select pg_temp.as_user(7773);
set local role authenticated;
select throws_ok(
  $$select public.fn_admin_set_payouts_pause(true, 'suspended pause')$$,
  '42501', 'ADMIN_REQUIRED', 'a suspended admin cannot pause');
reset role;

select is(pg_temp.pause_state(), 'f|-|f|-',
  'refused callers change nothing');
select is(pg_temp.audit_count('PAYOUTS_PAUSED'), 0::bigint,
  'refused callers write no audit row');

-- Active admin: reason rules -------------------------------------------------------
select pg_temp.as_user(7771);
set local role authenticated;
select throws_ok(
  $$select public.fn_admin_set_payouts_pause(true, null)$$,
  '22023', 'PAUSE_REASON_REQUIRED', 'pausing without a reason is refused');
select throws_ok(
  $$select public.fn_admin_set_payouts_pause(true, '   ')$$,
  '22023', 'PAUSE_REASON_REQUIRED', 'a blank reason is refused');
select throws_ok(
  $$select public.fn_admin_set_payouts_pause(true, E'\t\n ')$$,
  '22023', 'PAUSE_REASON_REQUIRED', 'a reason of tabs and newlines is blank');
select throws_ok(
  format($$select public.fn_admin_set_payouts_pause(true, %L)$$, repeat('x', 501)),
  '22023', 'PAUSE_REASON_TOO_LONG', 'a reason over 500 characters is refused');
select throws_ok(
  $$select public.fn_admin_set_payouts_pause(null, 'x')$$,
  '22023', 'PAUSED_REQUIRED', 'a null state is refused');
reset role;
select is(pg_temp.pause_state(), 'f|-|f|-',
  'refused reasons change nothing');

-- Active admin: pause --------------------------------------------------------------
select pg_temp.as_user(7771);
set local role authenticated;
select is(
  (select format('%s|%s|%s|%s', paused, reason, paused_by = pg_temp.mu(7771), paused_by_username)
   from public.fn_admin_set_payouts_pause(true, E'\n  fraud check \t')),
  't|fraud check|t|money_7771',
  'an admin pauses with a trimmed reason and the call returns the new state');
select is(
  (select format('%s|%s|%s', paused, reason, paused_at is not null)
   from public.fn_admin_get_payouts_pause()),
  't|fraud check|t',
  'an admin reads the pause');
select is(
  (select format('%s|%s', paused, reason)
   from public.fn_admin_set_payouts_pause(true, 'another reason')),
  't|fraud check',
  'pausing again keeps the first reason and returns the current state');
select is(
  (select format('%s|%s', paused, reason)
   from public.fn_admin_set_payouts_pause(true, repeat('x', 501))),
  't|fraud check',
  'pausing again does not validate a new reason it will not store');
reset role;
select is(pg_temp.pause_state(),
  format('t|fraud check|t|%s', pg_temp.mu(7771)),
  'the row holds the pause, its date and its author');
select is(pg_temp.audit_count('PAYOUTS_PAUSED'), 1::bigint,
  'one audit row for the pause, none for the repeated call');
select is(
  (select format('%s|%s|%s', admin_id = pg_temp.mu(7771), target_id is null, details->>'reason')
   from public.admin_audit_logs where action_type = 'PAYOUTS_PAUSED'),
  't|t|fraud check',
  'the audit row names the admin and the reason');

-- The pause start an admin confirms when resuming.
create table pg_temp.confirmed as
  select payouts_paused_at as paused_at from public.system_settings where id = 1;
grant select on pg_temp.confirmed to anon, authenticated;

-- Refused callers cannot resume while paused (resuming re-enables money out),
-- even when they name the stored pause --------------------------------------------
select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok(
  format($$select public.fn_admin_set_payouts_pause(false, null, %L)$$, (select paused_at from pg_temp.confirmed)),
  '42501', null, 'anon cannot resume');
reset role;
select pg_temp.as_user(7772);
set local role authenticated;
select throws_ok(
  format($$select public.fn_admin_set_payouts_pause(false, null, %L)$$, (select paused_at from pg_temp.confirmed)),
  '42501', 'ADMIN_REQUIRED', 'a plain user cannot resume');
reset role;
select pg_temp.as_user(7773);
set local role authenticated;
select throws_ok(
  format($$select public.fn_admin_set_payouts_pause(false, null, %L)$$, (select paused_at from pg_temp.confirmed)),
  '42501', 'ADMIN_REQUIRED', 'a suspended admin cannot resume');
select throws_ok(
  $$select * from public.fn_admin_get_payouts_pause()$$,
  '42501', 'ADMIN_REQUIRED', 'a suspended admin cannot read the pause');
reset role;
select is(pg_temp.pause_state(),
  format('t|fraud check|t|%s', pg_temp.mu(7771)),
  'refused resumes leave the pause on with its details');
select is(pg_temp.audit_count('PAYOUTS_RESUMED'), 0::bigint,
  'refused resumes write no audit row');

-- Active admin: a resume must name the stored pause -------------------------------
select pg_temp.as_user(7771);
set local role authenticated;
select throws_ok(
  $$select public.fn_admin_set_payouts_pause(false, null)$$,
  'P0001', 'PAYOUTS_PAUSE_CHANGED', 'a resume that names no pause is refused');
select throws_ok(
  $$select public.fn_admin_set_payouts_pause(false, null, null)$$,
  'P0001', 'PAYOUTS_PAUSE_CHANGED', 'a resume with a null paused_at is refused');
select throws_ok(
  format($$select public.fn_admin_set_payouts_pause(false, null, %L)$$,
    (select paused_at from pg_temp.confirmed) - interval '1 microsecond'),
  'P0001', 'PAYOUTS_PAUSE_CHANGED', 'a resume that names another pause is refused');
reset role;
select is(pg_temp.pause_state(),
  format('t|fraud check|t|%s', pg_temp.mu(7771)),
  'a resume naming another or no pause leaves the pause on with its details');
select is(pg_temp.audit_count('PAYOUTS_RESUMED'), 0::bigint,
  'a resume naming another or no pause writes no audit row');

-- Pausing ignores the expected paused_at; a repeated pause keeps the stored one.
select pg_temp.as_user(7771);
set local role authenticated;
select is(
  (select format('%s|%s', paused, reason)
   from public.fn_admin_set_payouts_pause(true, 'again', '2000-01-01T00:00:00Z')),
  't|fraud check',
  'pausing again with any paused_at returns the current state');
reset role;
select is(pg_temp.audit_count('PAYOUTS_PAUSED'), 1::bigint,
  'pausing again with a paused_at writes no audit row');

-- Active admin: resume -------------------------------------------------------------
select pg_temp.as_user(7771);
set local role authenticated;
select is(
  (select format('%s|%s|%s|%s', paused, coalesce(reason, '-'), paused_at is null, paused_by is null)
   from public.fn_admin_set_payouts_pause(false, null, (select paused_at from pg_temp.confirmed))),
  'f|-|t|t',
  'an admin resumes payouts by naming the stored pause');
select is(
  (select paused from public.fn_admin_set_payouts_pause(false, 'ignored')),
  false,
  'resuming again returns the current state');
reset role;
select is(pg_temp.pause_state(), 'f|-|f|-',
  'resuming clears the pause details');
select is(pg_temp.audit_count('PAYOUTS_RESUMED'), 1::bigint,
  'one audit row for the resume, none for the repeated call');
select is(
  (select format('%s|%s|%s', admin_id = pg_temp.mu(7771), details->>'previous_reason',
     (details->>'paused_at')::timestamptz = (select paused_at from pg_temp.confirmed))
   from public.admin_audit_logs where action_type = 'PAYOUTS_RESUMED'),
  't|fraud check|t',
  'the resume audit row keeps the reason and start of the pause it ended');

-- Missing settings row ------------------------------------------------------------
delete from public.system_settings where id = 1;
select pg_temp.as_user(7771);
set local role authenticated;
select throws_ok(
  $$select public.fn_admin_set_payouts_pause(true, 'no row')$$,
  'P0002', 'SYSTEM_SETTINGS_NOT_FOUND', 'pausing without a settings row is refused');
select throws_ok(
  $$select * from public.fn_admin_get_payouts_pause()$$,
  'P0002', 'SYSTEM_SETTINGS_NOT_FOUND', 'reading without a settings row is refused');
reset role;
select is(pg_temp.pause_state(), 'missing', 'no settings row is created');
select is(pg_temp.audit_count('PAYOUTS_PAUSED'), 1::bigint,
  'a refused call on a missing row writes no audit row');

select * from finish();
rollback;
