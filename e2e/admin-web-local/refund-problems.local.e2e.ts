// Admin "Necesita atención" -> "Reembolsos" against the LOCAL Supabase stack: real login,
// real list-shipment-refund-problems / resolve-shipment-refund functions, real SQL.
//
//   supabase start
//   bun run functions:serve   (other terminal, right before the specs; it exits about 60 s after the last request)
//   bun run test:e2e:local
//
// Expects the seeded local database (`supabase db reset`) with no other refund problems.
// afterAll removes the notifications and the audit rows, also when the test fails. The
// failed shipment's refund and resolution and the other shipment's escalation are money
// history that is never deleted, so both operations, their shipments and the order stay
// until the next `supabase db reset` (see deleteCancellationOperations).

import { createClient } from '@supabase/supabase-js';
import { expect, test } from '@playwright/test';
import {
  deleteCancellationOperations,
  fixtureLeftover,
  ownerQuery,
  readLocalStack,
  sqlText,
} from './local-stack';

const stack = readLocalStack();
const db = createClient(stack.apiUrl, stack.secretKey, {
  auth: { persistSession: false },
});

const adminId = '00000000-0000-4000-8000-000000000001';
const sellerId = '00000000-0000-4000-8000-000000000002';
const buyerId = '00000000-0000-4000-8000-000000000003';
const orderId = 'e2e10000-0000-4000-8000-000000000001';
const failed = {
  shipment: 'e2e10000-0000-4000-8000-0000000000a1',
  amount: 123456,
  paymentIntent: 'pi_e2e_failed',
};
const escalated = {
  shipment: 'e2e10000-0000-4000-8000-0000000000a2',
  amount: 98765,
  paymentIntent: 'pi_e2e_escalated',
};
const shipmentIds = [failed.shipment, escalated.shipment];
const reference = 'SPEI-E2E-0001';

async function ok<
  R extends { data: unknown; error: { message: string } | null },
>(
  promise: PromiseLike<R>,
  what: string,
): Promise<Extract<R, { error: null }>['data']> {
  const { data, error } = await promise;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

// Returns the shipment ids whose cancellation history had to stay.
async function cleanup(): Promise<string[]> {
  await ok(
    db.from('notifications').delete().eq('event_payload->>order_id', orderId),
    'notifications',
  );
  await ok(
    db.from('admin_audit_logs').delete().in('target_id', shipmentIds),
    'admin_audit_logs',
  );
  const kept = deleteCancellationOperations(stack, shipmentIds);
  await ok(
    db
      .from('shipments')
      .delete()
      .in(
        'id',
        shipmentIds.filter((id) => !kept.includes(id)),
      ),
    'shipments',
  );
  if (kept.length > 0) return kept;
  await ok(db.from('orders').delete().eq('id', orderId), 'orders');
  return kept;
}

async function start(item: typeof failed) {
  const claim = await ok(
    db.rpc('fn_claim_shipment_cancellation', {
      p_shipment_id: item.shipment,
      p_order_id: orderId,
      p_actor_id: buyerId,
      p_source: 'buyer',
      p_reason: 'Changed my mind',
    }),
    'claim',
  );
  const claimToken = (claim as { claim_token: string }).claim_token;
  await ok(
    db.rpc('fn_start_shipment_cancellation_refund', {
      p_shipment_id: item.shipment,
      p_claim_token: claimToken,
      p_refund_request: {
        payment_intent: item.paymentIntent,
        amount: item.amount,
        reason: 'requested_by_customer',
        metadata: {
          shipment_id: item.shipment,
          order_id: orderId,
          caller_role: 'buyer',
          reason: 'Changed my mind',
          seguro_share_cents: 500,
        },
      },
      p_cancellation_loss_cents: 0,
    }),
    'start',
  );
}

test.beforeAll(async () => {
  // Fail fast with a clear message when the functions are not being served.
  const probe = await fetch(
    `${stack.apiUrl}/functions/v1/list-shipment-refund-problems`,
    {
      method: 'OPTIONS',
    },
  ).catch(() => null);
  if (!probe || probe.status >= 500 || probe.status === 404) {
    throw new Error('FUNCTIONS_NOT_SERVED: run `bun run functions:serve`.');
  }

  const leftover = await cleanup();
  if (leftover.length > 0) throw fixtureLeftover(leftover);
  await ok(
    db.from('orders').insert({
      id: orderId,
      buyer_id: buyerId,
      total_amount_cents: 50000,
      shipping_address: {},
      status: 'paid',
      stripe_payment_intent_id: 'pi_e2e_order',
      actual_stripe_fee_cents: 500,
    }),
    'order',
  );
  await ok(
    db.from('shipments').insert(
      [failed, escalated].map((item) => ({
        id: item.shipment,
        order_id: orderId,
        seller_id: sellerId,
        status: 'paid',
        stripe_payment_intent_id: item.paymentIntent,
      })),
    ),
    'shipments',
  );

  await start(failed);
  const applyArgs = (status: string, reason: string | null) => ({
    p_shipment_id: failed.shipment,
    p_refund_id: 're_e2e_failed',
    p_payment_intent_id: failed.paymentIntent,
    p_amount_cents: failed.amount,
    p_status: status,
    p_failure_reason: reason,
  });
  await ok(
    db.rpc(
      'fn_apply_shipment_cancellation_refund_event',
      applyArgs('pending', null),
    ),
    'pending',
  );
  await ok(
    db.rpc(
      'fn_apply_shipment_cancellation_refund_event',
      applyArgs('failed', 'lost_or_stolen_card'),
    ),
    'failed',
  );

  await start(escalated);
  await ok(
    db.rpc('fn_escalate_shipment_cancellation', {
      p_shipment_id: escalated.shipment,
      p_reason: 'refund_not_found',
    }),
    'escalate',
  );
});

test.afterAll(async () => {
  await cleanup();
});

test('admin lists both refund problems and resolves one against the local stack', async ({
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
  await page.getByRole('tab', { name: /Necesita atención/ }).click();
  const chip = (name: RegExp) => page.getByRole('button', { name });
  await expect(chip(/^Reembolsos \(2\)$/)).toBeVisible();
  await chip(/^Reembolsos/).click();

  const cards = page.getByRole('article');
  await expect(cards).toHaveCount(2);
  const failedCard = cards.filter({ hasText: 'Reembolso fallido' });
  const escalatedCard = cards.filter({ hasText: 'Reembolso no encontrado' });
  await expect(failedCard).toContainText('1,234.56');
  await expect(failedCard).toContainText('re_e2e_failed');
  await expect(failedCard).toContainText('lost or stolen card');
  await expect(escalatedCard).toContainText('987.65');

  await failedCard.getByRole('button', { name: 'Marcar resuelto' }).click();
  await page.getByLabel('Referencia del pago externo').fill(reference);
  await page.getByRole('button', { name: 'Confirmar resolución' }).click();

  await expect(chip(/^Reembolsos \(1\)$/)).toBeVisible({ timeout: 30_000 });
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('Reembolso no encontrado');

  // The resolution record (#648) names the failed refund it settles.
  const resolutions = ownerQuery<{
    resolved_at: string | null;
    resolved_by: string | null;
    reference: string | null;
    stripe_refund_id: string | null;
  }>(
    stack,
    `SELECT x.resolved_at, x.resolved_by, x.reference, r.stripe_refund_id
       FROM public.shipment_refund_resolutions x
       LEFT JOIN public.refunds r ON r.id = x.refund_id
      WHERE x.shipment_id = ${sqlText(failed.shipment)}`,
  );
  expect(resolutions).toHaveLength(1);
  const [resolution] = resolutions;
  expect(resolution.resolved_at).not.toBeNull();
  expect(resolution.resolved_by).toBe(adminId);
  expect(resolution.reference).toBe(reference);
  expect(resolution.stripe_refund_id).toBe('re_e2e_failed');

  const audit = await ok(
    db
      .from('admin_audit_logs')
      .select('admin_id, details')
      .eq('target_id', failed.shipment)
      .eq('action_type', 'SHIPMENT_REFUND_RESOLVED'),
    'audit',
  );
  expect(audit).toHaveLength(1);
  expect(audit[0].admin_id).toBe(adminId);
  expect(audit[0].details).toMatchObject({
    reference,
    amount_owed_cents: failed.amount,
  });

  const shipment = await ok(
    db.from('shipments').select('status').eq('id', failed.shipment).single(),
    'shipment',
  );
  expect(shipment.status).toBe('cancelled');
  const untouched = await ok(
    db.from('shipments').select('status').eq('id', escalated.shipment).single(),
    'escalated',
  );
  expect(untouched.status).toBe('paid');
});
