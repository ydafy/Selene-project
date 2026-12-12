// Emergency payout pause against the LOCAL Supabase stack (#777, S3, S5, S7):
// real login, the real fn_admin_set_payouts_pause and fn_admin_get_payouts_pause
// RPCs, and release-connect-payout refusing every release while the pause is on.
// A resume names the pause it ends: one confirmed for a pause that changed
// meanwhile is refused and changes nothing.
//
//   supabase start
//   bun run functions:serve   (right before the specs)
//   bun run test:e2e:local
//
// Expects the seeded local database (`supabase db reset`). The pause is global, so
// afterAll turns it off and deletes this run's audit rows.

import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { expect, test } from '@playwright/test';
import { readLocalStack } from './local-stack';

const stack = readLocalStack();
const db = createClient(stack.apiUrl, stack.secretKey, {
  auth: { persistSession: false },
});

const run = randomUUID().slice(0, 8);
const reason = `Monto equivocado en la liberación ${run}`;

async function pauseRow() {
  const { data, error } = await db
    .from('system_settings')
    .select(
      'payouts_paused, payouts_paused_reason, payouts_paused_at, payouts_paused_by',
    )
    .eq('id', 1)
    .single();
  if (error) throw new Error(`system_settings: ${error.message}`);
  return data;
}

async function auditRows() {
  const { data, error } = await db
    .from('admin_audit_logs')
    .select('action_type, details')
    .in('action_type', ['PAYOUTS_PAUSED', 'PAYOUTS_RESUMED'])
    .or(`details->>reason.eq.${reason},details->>previous_reason.eq.${reason}`)
    .order('created_at');
  if (error) throw new Error(`admin_audit_logs: ${error.message}`);
  return data;
}

test.beforeAll(async () => {
  expect((await pauseRow()).payouts_paused).toBe(false);
});

test.afterAll(async () => {
  await db
    .from('system_settings')
    .update({
      payouts_paused: false,
      payouts_paused_reason: null,
      payouts_paused_at: null,
      payouts_paused_by: null,
    })
    .eq('id', 1);
  await db
    .from('admin_audit_logs')
    .delete()
    .in('action_type', ['PAYOUTS_PAUSED', 'PAYOUTS_RESUMED'])
    .or(`details->>reason.eq.${reason},details->>previous_reason.eq.${reason}`);
});

test('an admin pauses payouts, a release is refused, and the admin resumes them', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByRole('textbox').first().fill('admin@selene.local');
  await page.locator('input[type="password"]').fill('password123');
  await page
    .getByRole('button', { name: 'Entrar al Sistema', exact: true })
    .click();
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto('/payments');
  const panel = page.getByRole('region', {
    name: 'Pausa de pagos a vendedores',
  });
  await expect(panel.getByText('Pagos a vendedores activos')).toBeVisible();
  await panel.getByRole('button', { name: 'Pausar pagos' }).click();
  await panel.getByRole('textbox', { name: 'Motivo de la pausa' }).fill(reason);
  await panel.getByRole('button', { name: 'Confirmar pausa' }).click();

  const paused = page.getByRole('alert').filter({
    hasText: 'Pagos a vendedores pausados',
  });
  await expect(paused.getByText(reason)).toBeVisible();
  await expect(paused.getByText(/@selene_admin/)).toBeVisible();
  const row = await pauseRow();
  expect(row.payouts_paused).toBe(true);
  expect(row.payouts_paused_reason).toBe(reason);
  expect(row.payouts_paused_by).toBe('00000000-0000-4000-8000-000000000001');

  // The real Edge Function refuses a release before any run or Stripe call. It
  // runs with the admin session the page signed in with (the local stack needs a
  // CAPTCHA token for a password sign-in).
  const accessToken = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) =>
      k.endsWith('-auth-token'),
    );
    return key
      ? (JSON.parse(localStorage.getItem(key)!) as { access_token: string })
          .access_token
      : null;
  });
  expect(accessToken).toBeTruthy();
  const admin = createClient(stack.apiUrl, stack.publishableKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
  const { data: release, error: releaseError } = await admin.functions.invoke(
    'release-connect-payout',
    {
      body: {
        sellerId: '00000000-0000-4000-8000-000000000002',
        shipmentIds: [randomUUID()],
        idempotencyKey: `e2e-pause-${run}`,
      },
    },
  );
  expect(releaseError).toBeNull();
  expect(release).toEqual({
    success: false,
    error: 'PAYOUTS_PAUSED',
    code: 'payouts_paused',
    retryable: true,
  });
  const { count: runs } = await db
    .from('connect_payout_runs')
    .select('id', { count: 'exact', head: true })
    .eq('idempotency_key', `e2e-pause-${run}`);
  expect(runs).toBe(0);

  // The pause changes while the admin confirms the resume (as when another
  // admin resumes it and pauses again): the real RPC refuses the resume.
  await paused.getByRole('button', { name: 'Reanudar pagos' }).click();
  const changedAt = new Date(
    Date.parse(row.payouts_paused_at!) + 1000,
  ).toISOString();
  const { error: changeError } = await db
    .from('system_settings')
    .update({ payouts_paused_at: changedAt })
    .eq('id', 1);
  expect(changeError).toBeNull();
  await paused.getByRole('button', { name: 'Confirmar: reanudar' }).click();
  await expect(
    page.getByText(
      'La pausa cambió mientras confirmabas; revisa el estado antes de reanudar.',
    ),
  ).toBeVisible();
  await expect(
    paused.getByRole('button', { name: 'Reanudar pagos' }),
  ).toBeVisible();
  const kept = await pauseRow();
  expect(kept.payouts_paused).toBe(true);
  expect(Date.parse(kept.payouts_paused_at!)).toBe(Date.parse(changedAt));
  expect((await auditRows()).map((r) => r.action_type)).toEqual([
    'PAYOUTS_PAUSED',
  ]);

  // Confirmed again for the pause now shown, the resume goes through.
  await paused.getByRole('button', { name: 'Reanudar pagos' }).click();
  await paused.getByRole('button', { name: 'Confirmar: reanudar' }).click();
  await expect(panel.getByText('Pagos a vendedores activos')).toBeVisible();
  expect(await pauseRow()).toEqual({
    payouts_paused: false,
    payouts_paused_reason: null,
    payouts_paused_at: null,
    payouts_paused_by: null,
  });
  expect((await auditRows()).map((r) => r.action_type)).toEqual([
    'PAYOUTS_PAUSED',
    'PAYOUTS_RESUMED',
  ]);
});
