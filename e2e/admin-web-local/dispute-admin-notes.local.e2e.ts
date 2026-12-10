// Admin "Disputas" -> resolved dispute detail against the LOCAL Supabase stack: real
// login, the real column-scoped `disputes` select, and the real admin-only RPC
// `fn_get_dispute_admin_notes`. `authenticated` has no SELECT on `disputes.admin_notes`,
// so the verdict notes reach the page only through that RPC
// (odd/tasks/dispute-admin-notes.md, S3).
//
//   supabase start
//   bun run test:e2e:local
//
// The page calls no Edge Function, so `bun run functions:serve` is not needed here.
// Expects the seeded local database (`supabase db reset`). Seeded rows are removed in
// afterAll, also when the test fails.

import { createClient } from '@supabase/supabase-js';
import { expect, test } from '@playwright/test';
import { readLocalStack } from './local-stack';

const stack = readLocalStack();
const db = createClient(stack.apiUrl, stack.secretKey, {
  auth: { persistSession: false },
});

const adminId = '00000000-0000-4000-8000-000000000001';
const sellerId = '00000000-0000-4000-8000-000000000002';
const buyerId = '00000000-0000-4000-8000-000000000003';
const orderId = 'e2e70000-0000-4000-8000-000000000001';
const shipmentId = 'e2e70000-0000-4000-8000-0000000000c1';
const disputeId = 'e2e70000-0000-4000-8000-0000000000d1';
const adminNotes =
  'Fotos de empaque confirman daño en tránsito; reembolso total';

async function ok<T>(
  promise: PromiseLike<{ data: T; error: { message: string } | null }>,
  what: string,
): Promise<T> {
  const { data, error } = await promise;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

async function cleanup() {
  await ok(
    db.from('notifications').delete().eq('event_payload->>order_id', orderId),
    'notifications',
  );
  await ok(db.from('disputes').delete().eq('id', disputeId), 'disputes');
  await ok(db.from('shipments').delete().eq('id', shipmentId), 'shipments');
  await ok(db.from('orders').delete().eq('id', orderId), 'orders');
}

test.beforeAll(async () => {
  await cleanup();
  await ok(
    db.from('orders').insert({
      id: orderId,
      buyer_id: buyerId,
      total_amount_cents: 50000,
      shipping_address: {},
      status: 'paid',
      stripe_payment_intent_id: 'pi_e2e_dispute_notes_order',
      actual_stripe_fee_cents: 500,
    }),
    'order',
  );
  await ok(
    db.from('shipments').insert({
      id: shipmentId,
      order_id: orderId,
      seller_id: sellerId,
      status: 'delivered',
      stripe_payment_intent_id: 'pi_e2e_dispute_notes_shipment',
      label_generation_state: 'generated',
      tracking_number: 'TRK-E2E-NOTES',
      carrier: 'estafeta',
    }),
    'shipment',
  );
  await ok(
    db.from('disputes').insert({
      id: disputeId,
      order_id: orderId,
      shipment_id: shipmentId,
      buyer_id: buyerId,
      seller_id: sellerId,
      reason: 'damaged',
      description: 'La tarjeta llegó con el disipador roto',
      status: 'open',
    }),
    'dispute',
  );
  // The dispute-opened trigger accepts only an open dispute, so resolve it afterwards.
  await ok(
    db
      .from('disputes')
      .update({
        status: 'resolved',
        resolution_type: 'buyer',
        resolved_by: adminId,
        admin_notes: adminNotes,
      })
      .eq('id', disputeId),
    'resolve dispute',
  );
});

test.afterAll(async () => {
  await cleanup();
});

test('admin reads a resolved dispute verdict through the admin notes RPC against the local stack', async ({
  page,
}) => {
  const detailSelect = page.waitForRequest(
    (request) =>
      request.method() === 'GET' &&
      request.url().includes('/rest/v1/disputes?') &&
      request.url().includes(disputeId),
  );
  const notesRpc = page.waitForResponse((response) =>
    response.url().includes('/rest/v1/rpc/fn_get_dispute_admin_notes'),
  );

  await page.goto('/login');
  await page.getByRole('textbox').first().fill('admin@selene.local');
  await page.locator('input[type="password"]').fill('password123');
  await page
    .getByRole('button', { name: 'Entrar al Sistema', exact: true })
    .click();
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto(`/disputes/${disputeId}`);
  await expect(page.getByText(`ID: ${disputeId}`)).toBeVisible();

  // The detail select names its columns and never asks for admin_notes.
  const selectUrl = decodeURIComponent((await detailSelect).url());
  expect(selectUrl).not.toContain('admin_notes');
  expect(selectUrl).not.toMatch(/select=\*/);

  // The real RPC answers 200 with the notes for an admin.
  const rpc = await notesRpc;
  expect(rpc.status()).toBe(200);
  expect(await rpc.json()).toBe(adminNotes);

  await expect(page.getByText('Sentencia de Mediación')).toBeVisible();
  await expect(page.getByText(`"${adminNotes}"`)).toBeVisible();
});
