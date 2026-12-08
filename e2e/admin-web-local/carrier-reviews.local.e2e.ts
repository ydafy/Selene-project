// Admin "Envíos" -> "Cancelaciones con la paquetería" against the LOCAL Supabase stack: real login,
// real list-shipment-operation-reviews / resolve-shipment-operation-review functions, real SQL.
//
//   supabase start
//   bun run functions:serve   (other terminal, right before the specs; it exits about 60 s after the last request)
//   bun run test:e2e:local
//
// Expects the seeded local database (`supabase db reset`). afterAll removes the
// notifications and audit rows, also when the test fails. The review is cancellation
// history that is never deleted, so the operation, its shipment and its order stay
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
const orderId = 'e2e20000-0000-4000-8000-000000000001';
const shipmentId = 'e2e20000-0000-4000-8000-0000000000b1';
const paymentIntent = 'pi_e2e_carrier_review';
const trackingNumber = 'TRK-E2E-B44D';
const labelCostCents = 8900;
const note = 'El carrier confirmó que el paquete ya viaja';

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
    db.from('admin_audit_logs').delete().eq('target_id', shipmentId),
    'admin_audit_logs',
  );
  const kept = deleteCancellationOperations(stack, [shipmentId]);
  if (kept.length > 0) return kept;
  await ok(db.from('shipments').delete().eq('id', shipmentId), 'shipments');
  await ok(db.from('orders').delete().eq('id', orderId), 'orders');
  return kept;
}

test.beforeAll(async () => {
  // Fail fast with a clear message when the functions are not being served.
  for (const name of [
    'list-shipment-operation-reviews',
    'resolve-shipment-operation-review',
  ]) {
    const probe = await fetch(`${stack.apiUrl}/functions/v1/${name}`, {
      method: 'OPTIONS',
    }).catch(() => null);
    if (!probe || probe.status >= 500 || probe.status === 404) {
      throw new Error('FUNCTIONS_NOT_SERVED: run `bun run functions:serve`.');
    }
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
      // Its own PaymentIntent: refund-problems.local.e2e.ts keeps an order with pi_e2e_order.
      stripe_payment_intent_id: 'pi_e2e_carrier_review_order',
      actual_stripe_fee_cents: 500,
    }),
    'order',
  );
  await ok(
    db.from('shipments').insert({
      id: shipmentId,
      order_id: orderId,
      seller_id: sellerId,
      status: 'preparing',
      stripe_payment_intent_id: paymentIntent,
      label_generation_state: 'generated',
      label_provider_cost_cents: labelCostCents,
      tracking_number: trackingNumber,
      carrier: 'estafeta',
    }),
    'shipment',
  );

  // The preparing cron claims the shipment and, with a refused carrier cancellation, marks the review.
  const claim = await ok(
    db.rpc('fn_claim_shipment_cancellation', {
      p_shipment_id: shipmentId,
      p_order_id: orderId,
      p_actor_id: null,
      p_source: 'preparing_timeout',
      p_reason: 'preparing_timeout e2e',
    }),
    'claim',
  );
  await ok(
    db.rpc('fn_mark_shipment_cancellation_review', {
      p_shipment_id: shipmentId,
      p_claim_token: (claim as { claim_token: string }).claim_token,
      p_reason: 'carrier_refused',
    }),
    'mark review',
  );
});

test.afterAll(async () => {
  await cleanup();
});

test('admin sees the pending carrier review and closes it without refund against the local stack', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByRole('textbox').first().fill('admin@selene.local');
  await page.locator('input[type="password"]').fill('password123');
  await page
    .getByRole('button', { name: 'Entrar al Sistema', exact: true })
    .click();

  await expect(page).not.toHaveURL(/\/login/);
  await page.getByRole('button', { name: 'Envíos', exact: true }).click();
  await expect(page).toHaveURL(/\/shipments$/);
  await expect(
    page.getByRole('heading', { name: 'Cancelaciones con la paquetería' }),
  ).toBeVisible();

  const row = page.getByRole('article').filter({ hasText: trackingNumber });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('La paquetería rechazó la cancelación');
  await expect(row).toContainText('estafeta');
  await expect(row).toContainText('$89');
  await expect(row).toContainText('Esperando');

  await row.getByRole('button', { name: 'Cerrar sin reembolso' }).click();
  await page.getByLabel('Nota para el registro').fill(note);
  await page.getByRole('button', { name: 'Confirmar cierre' }).click();

  await expect(row).toHaveCount(0, { timeout: 30_000 });

  // The review record (#648); the shipment was marked for review once.
  const reviews = ownerQuery<{
    reason: string;
    resolution: string | null;
    resolved_by: string | null;
    resolution_note: string | null;
    resolved_at: string | null;
  }>(
    stack,
    `SELECT reason, resolution, resolved_by, resolution_note, resolved_at
       FROM public.shipment_cancellation_reviews WHERE shipment_id = ${sqlText(shipmentId)}`,
  );
  expect(reviews).toHaveLength(1);
  const [review] = reviews;
  expect(review.reason).toBe('carrier_refused');
  expect(review.resolution).toBe('closed_no_refund');
  expect(review.resolved_by).toBe(adminId);
  expect(review.resolution_note).toBe(note);
  expect(review.resolved_at).not.toBeNull();

  const shipment = await ok(
    db.from('shipments').select('status').eq('id', shipmentId).single(),
    'shipment',
  );
  expect(shipment.status).toBe('preparing');
});
