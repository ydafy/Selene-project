// Admin home "Necesita atención" against the LOCAL Supabase stack
// (odd/tasks/admin-home-inbox.md S1, S2, S10): real login, real
// get-admin-attention-counts, and each count compared with the screen its row
// opens, which reads the same source with the same filter.
//
//   supabase start
//   bun run functions:serve   (other terminal, right before the specs; it exits about 60 s after the last request)
//   bun run test:e2e:local
//
// The counts include whatever the stack already holds, so the spec compares the
// home with each screen instead of expecting fixed numbers. Each run adds one item
// to three queues with rows of its own: a seller created for the run, one listing in
// review (Verificación), one open dispute (Disputas) and one shipment completed 40
// days ago whose seller cannot be paid yet (Pagos vencidos). afterAll deletes every
// row it created; none of them gets history that refuses DELETE. The home must not
// read admin_connect_payout_release_view, which admin-web has no grant on (#178).

import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page } from '@playwright/test';
import { ownerExec, readLocalStack, sqlText } from './local-stack';

const stack = readLocalStack();
const db = createClient(stack.apiUrl, stack.secretKey, {
  auth: { persistSession: false },
});

const buyerId = '00000000-0000-4000-8000-000000000005';
const run = randomUUID().slice(0, 8);
const sellerName = `e2e_home_${run}`;
const productId = randomUUID();
const productName = `E2E Home RX 6800 ${run}`;
const overdueOrderId = randomUUID();
const overdueShipmentId = randomUUID();
const disputeOrderId = randomUUID();
const disputeShipmentId = randomUUID();
const disputeId = randomUUID();

let sellerId = '';
const created = { product: false, orders: false, dispute: false };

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

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();

test.beforeAll(async () => {
  // Fail fast with a clear message when the functions are not being served.
  for (const name of [
    'get-admin-attention-counts',
    'get-connect-payout-release-queue',
  ]) {
    const probe = await fetch(`${stack.apiUrl}/functions/v1/${name}`, {
      method: 'OPTIONS',
    }).catch(() => null);
    if (!probe || probe.status >= 500 || probe.status === 404)
      throw new Error('FUNCTIONS_NOT_SERVED: run `bun run functions:serve`.');
  }

  const { user } = await ok(
    db.auth.admin.createUser({
      email: `${sellerName}@example.invalid`,
      password: randomUUID(),
      email_confirm: true,
      user_metadata: { username: sellerName },
    }),
    `user ${sellerName}`,
  );
  sellerId = user.id;
  // A Stripe account still onboarding: its payout is held, so a shipment
  // completed 30 or more days ago is overdue.
  await ok(
    db
      .from('profiles_private')
      .update({
        stripe_account_id: `acct_local_e2e_home_${run}`,
        stripe_onboarding_status: 'pending',
      })
      .eq('id', sellerId),
    'seller account',
  );

  // Verificación: a listing in review with its open attempt. Publication
  // economics follow validate_product_publication_economics, as the seed does.
  ownerExec(
    stack,
    `INSERT INTO public.products (
       id, name, description, price_cents, category, condition, usage, status,
       seller_id, shipping_cost_cents, origin_zip, package_preset,
       publication_shipping_reserve_cents, publication_commission_rate,
       publication_insurance_rate
     )
     SELECT ${sqlText(productId)}::uuid, ${sqlText(productName)},
       'Tarjeta usada para la prueba de la página de inicio.', 650000, 'GPU',
       'used', 'gaming', 'in_review', ${sqlText(sellerId)}::uuid, 18000, '06600',
       'gpu_1',
       18000 + s.shipping_buffer_cents + ceil(650000::numeric * s.insurance_rate)::bigint,
       s.service_fee_pct, s.insurance_rate
     FROM public.system_settings s
     WHERE s.id = 1`,
  );
  created.product = true;
  ownerExec(
    stack,
    `INSERT INTO public.product_verifications (product_id, submitted_by, submitted_at)
     VALUES (${sqlText(productId)}::uuid, ${sqlText(sellerId)}::uuid, now() - interval '2 hours')`,
  );

  // Pagos vencidos and Disputas: one order each, so the dispute never touches
  // the overdue shipment.
  const address = {
    street: 'Av. Reforma 1',
    city: 'Ciudad de México',
    zip: '06500',
  };
  created.orders = true;
  await ok(
    db.from('orders').insert([
      {
        id: overdueOrderId,
        buyer_id: buyerId,
        total_amount_cents: 10000,
        shipping_address: address,
        status: 'completed',
      },
      {
        id: disputeOrderId,
        buyer_id: buyerId,
        total_amount_cents: 12000,
        shipping_address: address,
        status: 'delivered',
      },
    ]),
    'orders',
  );
  await ok(
    db.from('shipments').insert([
      {
        id: overdueShipmentId,
        order_id: overdueOrderId,
        seller_id: sellerId,
        status: 'completed',
        delivered_at: daysAgo(40),
        completed_at: daysAgo(40),
        stripe_payment_intent_id: `pi_e2e_home_overdue_${run}`,
      },
      {
        id: disputeShipmentId,
        order_id: disputeOrderId,
        seller_id: sellerId,
        status: 'delivered',
        delivered_at: daysAgo(1),
        stripe_payment_intent_id: `pi_e2e_home_dispute_${run}`,
      },
    ]),
    'shipments',
  );
  // fn_notify_dispute_opened accepts only service-role inserts of open disputes.
  created.dispute = true;
  await ok(
    db.from('disputes').insert({
      id: disputeId,
      order_id: disputeOrderId,
      shipment_id: disputeShipmentId,
      buyer_id: buyerId,
      seller_id: sellerId,
      reason: 'damaged',
      description: `E2E home dispute ${run}`,
      status: 'open',
    }),
    'dispute',
  );
});

test.afterAll(async () => {
  const orders = [overdueOrderId, disputeOrderId];
  const shipments = [overdueShipmentId, disputeShipmentId];
  if (created.dispute)
    await ok(db.from('disputes').delete().eq('id', disputeId), 'dispute');
  if (created.orders) {
    await ok(
      db.from('notifications').delete().in('event_payload->>order_id', orders),
      'notifications',
    );
    ownerExec(
      stack,
      `DELETE FROM public.shipment_cancellation_operations WHERE shipment_id IN (${shipments.map(sqlText).join(', ')})`,
    );
    await ok(db.from('shipments').delete().in('id', shipments), 'shipments');
    await ok(db.from('orders').delete().in('id', orders), 'orders');
  }
  if (created.product) {
    ownerExec(
      stack,
      `DELETE FROM public.product_verifications WHERE product_id = ${sqlText(productId)}`,
    );
    await ok(db.from('products').delete().eq('id', productId), 'product');
  }
  if (sellerId)
    await ok(db.auth.admin.deleteUser(sellerId), `delete user ${sellerId}`);
});

// The row's accessible name says its count ("Pagos vencidos, urgente: 1 pago.
// ...") or "sin pendientes"; a queue without a reading fails the spec.
async function homeCount(page: Page, label: string): Promise<number> {
  const lists = page.getByRole('region', { name: 'Listas de pendientes' });
  const link = lists.getByRole('link', { name: new RegExp(`^${label}[,:]`) });
  await expect(link).toHaveAccessibleName(/: (\d+ |sin pendientes)/);
  const name = (await link.getAttribute('aria-label')) ?? '';
  if (name.includes(': sin pendientes')) return 0;
  return Number(/: (\d+) /.exec(name)![1]);
}

async function openRow(page: Page, label: string) {
  await page.goto('/');
  const lists = page.getByRole('region', { name: 'Listas de pendientes' });
  const link = lists.getByRole('link', { name: new RegExp(`^${label}[,:]`) });
  await expect(link).toHaveAccessibleName(/: (\d+ |sin pendientes)/);
  if (!(await link.isVisible()))
    await page.getByText(/^Al día · \d+ listas? sin pendientes$/).click();
  await link.click();
}

test('each home count matches the screen its row opens, and the home never reads the payout release view', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));

  await page.goto('/login');
  await page.getByRole('textbox').first().fill('admin@selene.local');
  await page.locator('input[type="password"]').fill('password123');
  await page
    .getByRole('button', { name: 'Entrar al Sistema', exact: true })
    .click();
  await expect(page).not.toHaveURL(/\/login/);
  const feedRead = page.waitForResponse((response) =>
    response.url().includes('/rest/v1/admin_audit_logs'),
  );
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Necesita atención', level: 1 }),
  ).toBeVisible();

  const home = {
    verify: await homeCount(page, 'Productos en revisión'),
    disputes: await homeCount(page, 'Disputas abiertas'),
    overdue: await homeCount(page, 'Pagos vencidos'),
    refunds: await homeCount(page, 'Reembolsos con problema'),
  };
  expect((await feedRead).ok()).toBe(true);
  // #178: everything the home loaded, counts and feed included.
  expect(
    requests.filter((url) => url.includes('admin_connect_payout_release_view')),
  ).toEqual([]);
  // The seeded items are counted.
  expect(home.verify).toBeGreaterThanOrEqual(1);
  expect(home.disputes).toBeGreaterThanOrEqual(1);
  expect(home.overdue).toBeGreaterThanOrEqual(1);

  // Verificación: the "En Revisión" badge of admin_product_queue_view.
  await openRow(page, 'Productos en revisión');
  await expect(page).toHaveURL(/\/verify$/);
  await expect(
    page.getByRole('button', { name: new RegExp(productName) }),
  ).toBeVisible();
  await expect(
    page.getByText(new RegExp(`^${home.verify} En Revisión$`)),
  ).toBeVisible();

  // Disputas: "Casos en Pantalla" under the default Activos filter.
  await openRow(page, 'Disputas abiertas');
  await expect(page).toHaveURL(/\/disputes$/);
  await expect(
    page.getByRole('button', {
      name: `Ver detalles de la disputa ${disputeId}`,
    }),
  ).toBeVisible();
  await expect(
    page.getByText('Casos en Pantalla').locator('xpath=following-sibling::p'),
  ).toHaveText(String(home.disputes));

  // Pagos vencidos: the tab badge counts seller groups, as the home does.
  await openRow(page, 'Pagos vencidos');
  await expect(page).toHaveURL(/\/payments\?tab=overdue$/);
  await expect(
    page.getByRole('tab', { name: /Pagos vencidos/ }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(
    page.getByLabel(`Vendedores con pagos vencidos: ${home.overdue}`, {
      exact: true,
    }),
  ).toBeVisible();

  // Reembolsos (not seeded: a refund keeps history that refuses DELETE): the row
  // opens Necesita atención on the Reembolsos chip, with the same count.
  await openRow(page, 'Reembolsos con problema');
  await expect(page).toHaveURL(/\/payments\?tab=action-required&view=refunds$/);
  await expect(
    page.getByRole('button', { name: `Reembolsos (${home.refunds})` }),
  ).toHaveAttribute('aria-pressed', 'true');
});
