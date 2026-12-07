// Admin Productos screen against the LOCAL Supabase stack (#866, S1, S3, S6): real
// login, the real products reads, and hide and restore through
// fn_admin_soft_delete_product and fn_admin_restore_product. No Edge Function involved.
//
//   supabase start
//   bun run test:e2e:local
//
// Expects the seeded local database (`supabase db reset`). Each run creates two
// listings for the seed seller: a verified one the admin hides and restores, and a
// reserved one that offers no hide button. afterAll deletes their audit rows and
// the listings.

import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { expect, test } from '@playwright/test';
import { ownerExec, readLocalStack, sqlText } from './local-stack';

const stack = readLocalStack();
const db = createClient(stack.apiUrl, stack.secretKey, {
  auth: { persistSession: false },
});

const adminId = '00000000-0000-4000-8000-000000000001';
const sellerId = '00000000-0000-4000-8000-000000000002';
const run = randomUUID().slice(0, 8);
const verifiedId = randomUUID();
const verifiedName = `E2E RTX 3080 ${run}`;
const reservedId = randomUUID();
const reservedName = `E2E Ryzen 7 ${run}`;
const reason = `Fotos copiadas de otra publicación ${run}`;
const createdIds: string[] = [];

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

// Publication economics follow validate_product_publication_economics, as the
// seed computes them.
function insertProduct(id: string, name: string, status: string) {
  ownerExec(
    stack,
    `INSERT INTO public.products (
       id, name, description, price_cents, category, condition, usage, status,
       seller_id, shipping_cost_cents, origin_zip, package_preset,
       publication_shipping_reserve_cents, publication_commission_rate,
       publication_insurance_rate
     )
     SELECT ${sqlText(id)}::uuid, ${sqlText(name)},
       'Listado de la prueba de Productos.', 750000, 'GPU', 'used',
       'gaming', ${sqlText(status)}, ${sqlText(sellerId)}::uuid, 18000, '06600', 'gpu_1',
       18000 + s.shipping_buffer_cents + ceil(750000::numeric * s.insurance_rate)::bigint,
       s.service_fee_pct, s.insurance_rate
     FROM public.system_settings s
     WHERE s.id = 1`,
  );
  createdIds.push(id);
}

const readProduct = (id: string) =>
  ok(
    db.from('products').select('status, deleted_at').eq('id', id).single(),
    `product ${id}`,
  );

const readAudit = (id: string, action: string) =>
  ok(
    db
      .from('admin_audit_logs')
      .select('admin_id, details')
      .eq('target_id', id)
      .eq('action_type', action),
    `audit ${action}`,
  );

test.beforeAll(() => {
  insertProduct(verifiedId, verifiedName, 'verified');
  insertProduct(reservedId, reservedName, 'reserved');
});

test.afterAll(async () => {
  if (createdIds.length === 0) return;
  await ok(
    db.from('admin_audit_logs').delete().in('target_id', createdIds),
    'admin_audit_logs',
  );
  await ok(db.from('products').delete().in('id', createdIds), 'products');
});

test('admin hides a verified product with a reason and restores it against the local stack', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByRole('textbox').first().fill('admin@selene.local');
  await page.locator('input[type="password"]').fill('password123');
  await page
    .getByRole('button', { name: 'Entrar al Sistema', exact: true })
    .click();
  await expect(page).not.toHaveURL(/\/login/);

  await page.goto('/products');
  const activeTab = page.getByRole('tab', { name: /^Activos/ });
  const historyTab = page.getByRole('tab', { name: /^Historial/ });

  // A reserved product is in a money flow: no hide button (S3).
  await expect(
    page.getByRole('cell', { name: reservedName, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: `Ocultar producto ${reservedName}` }),
  ).toHaveCount(0);

  await page
    .getByRole('button', { name: `Ocultar producto ${verifiedName}` })
    .click();
  await page.getByPlaceholder('Motivo de la ocultación').fill(reason);
  await page
    .getByRole('button', { name: 'Ocultar Producto', exact: true })
    .click();
  await expect(
    page.getByText('Producto ocultado correctamente.'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: `Ocultar producto ${verifiedName}` }),
  ).toHaveCount(0);

  const hidden = await readProduct(verifiedId);
  expect(hidden.status).toBe('hidden');
  expect(hidden.deleted_at).not.toBeNull();
  expect(await readAudit(verifiedId, 'PRODUCT_SOFT_DELETE')).toEqual([
    {
      admin_id: adminId,
      details: { reason, previous_status: 'verified' },
    },
  ]);

  await historyTab.click();
  const hiddenRow = page.getByRole('row').filter({ hasText: verifiedName });
  await expect(hiddenRow.getByText('Oculto', { exact: true })).toBeVisible();
  await page
    .getByRole('button', { name: `Restaurar producto ${verifiedName}` })
    .click();
  await expect(
    page.getByText('Producto restaurado correctamente.'),
  ).toBeVisible();
  await expect(hiddenRow).toHaveCount(0);

  const restored = await readProduct(verifiedId);
  expect(restored.status).toBe('verified');
  expect(restored.deleted_at).toBeNull();
  expect(await readAudit(verifiedId, 'PRODUCT_RESTORE')).toEqual([
    { admin_id: adminId, details: { restored_status: 'verified' } },
  ]);

  await activeTab.click();
  await expect(
    page.getByRole('button', { name: `Ocultar producto ${verifiedName}` }),
  ).toBeVisible();
});
