// Productos screen with every backend call mocked (#866, S1, S3, S4, S6). The mock
// keeps product state, so a hide or restore moves the row between tabs the way
// PostgREST would after the RPC commits.

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const mockOrigin = 'https://payments-e2e.invalid';
const adminId = '00000000-0000-4000-8000-000000000001';
const verifiedId = '00000000-0000-4000-8000-0000000000a1';
const reservedId = '00000000-0000-4000-8000-0000000000a2';
const soldId = '00000000-0000-4000-8000-0000000000a3';
const staleId = '00000000-0000-4000-8000-0000000000a4';
const reason = 'Fotos robadas de otra publicación';

interface MockProduct {
  id: string;
  name: string;
  status: string;
  deleted_at: string | null;
  created_at: string;
}

const product = (
  id: string,
  name: string,
  status: string,
  created_at: string,
): MockProduct => ({ id, name, status, deleted_at: null, created_at });

const adminProfile = {
  id: adminId,
  role: 'admin',
  username: 'Admin Fixture',
  email: `${adminId}@example.invalid`,
  avatar_url: null,
  status: 'active',
  is_verified_seller: false,
  created_at: '2026-01-01T00:00:00.000Z',
  sold_count: 0,
  verified_count: 0,
  processed_count: 0,
};

// PostgREST answers a RAISE EXCEPTION from the RPC with this shape.
const postgrestError = (message: string) => ({
  code: 'P0001',
  message,
  details: null,
  hint: null,
});

// Every backend call is mocked; anything outside the mock origin fails the test.
async function openProducts(
  page: Page,
  context: BrowserContext,
  baseURL: string,
  products: MockProduct[],
  refuseHide: Record<string, { error: string; becomes: string }> = {},
) {
  const unexpected: string[] = [];
  const rpcCalls: { name: string; body: unknown }[] = [];
  const countRequests: string[] = [];
  const cors = {
    'access-control-allow-origin': baseURL,
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, HEAD, POST, PATCH, OPTIONS',
    'access-control-expose-headers': 'content-range',
    'content-type': 'application/json',
  };
  const row = (p: MockProduct) => ({
    ...p,
    price_cents: 750000,
    category: 'GPU',
    condition: 'used',
    seller_id: '00000000-0000-4000-8000-000000000002',
    seller: { username: 'vendedor_fixture' },
  });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === baseURL && request.method() === 'GET')
      return route.continue();
    if (url.origin !== mockOrigin) {
      if (
        !['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname)
      ) {
        unexpected.push(`${request.method()} ${url.origin}${url.pathname}`);
      }
      return route.abort('blockedbyclient');
    }
    if (request.method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers: cors });
    const single = (await request.headerValue('accept'))?.includes(
      'vnd.pgrst.object',
    );
    if (url.pathname === '/rest/v1/admin_user_directory_view') {
      if (single) return route.fulfill({ headers: cors, json: adminProfile });
      return route.fulfill({
        headers: { ...cors, 'content-range': '0-0/1' },
        json: [adminProfile],
      });
    }
    if (url.pathname === '/rest/v1/products') {
      // Mirrors PostgREST: status=in.(a,b,c) filters, offset/limit pages.
      const statuses = (url.searchParams.get('status') ?? '')
        .replace(/^in\.\(|\)$/g, '')
        .split(',');
      const matches = products
        .filter((p) => statuses.includes(p.status))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      if (request.method() === 'HEAD') {
        countRequests.push(statuses.join(','));
        return route.fulfill({
          headers: { ...cors, 'content-range': `*/${matches.length}` },
        });
      }
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? matches.length);
      const pageRows = matches.slice(offset, offset + limit).map(row);
      return route.fulfill({
        headers: {
          ...cors,
          'content-range': pageRows.length
            ? `${offset}-${offset + pageRows.length - 1}/${matches.length}`
            : `*/${matches.length}`,
        },
        json: pageRows,
      });
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const name = url.pathname.slice('/rest/v1/rpc/'.length);
      const body = request.postDataJSON() as Record<string, string>;
      rpcCalls.push({ name, body });
      const target = products.find((p) => p.id === body.p_product_id);
      if (name === 'fn_admin_soft_delete_product' && target) {
        const refusal = refuseHide[target.id];
        if (refusal) {
          target.status = refusal.becomes;
          return route.fulfill({
            status: 400,
            headers: cors,
            json: postgrestError(refusal.error),
          });
        }
        (target as MockProduct & { previous?: string }).previous =
          target.status;
        target.status = 'hidden';
        target.deleted_at = '2026-12-06T12:00:00.000Z';
        return route.fulfill({ headers: cors, json: true });
      }
      if (name === 'fn_admin_restore_product' && target) {
        target.status =
          (target as MockProduct & { previous?: string }).previous ??
          'pending_verification';
        target.deleted_at = null;
        return route.fulfill({ headers: cors, json: true });
      }
      unexpected.push(`RPC ${name} ${JSON.stringify(body)}`);
      return route.fulfill({
        status: 500,
        headers: cors,
        json: postgrestError('UNEXPECTED_RPC'),
      });
    }
    return route.fulfill({ headers: cors, json: single ? null : [] });
  });
  await context.routeWebSocket('**/*', (socket) => socket.close());
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const token = `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: adminId, role: 'authenticated', exp: expiresAt })).toString('base64url')}.fake-signature`;
  await context.addInitScript(
    ({ adminId, token, expiresAt }) => {
      localStorage.setItem(
        'sb-payments-e2e-auth-token',
        JSON.stringify({
          access_token: token,
          refresh_token: 'fake-refresh-token',
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: expiresAt,
          user: {
            id: adminId,
            aud: 'authenticated',
            role: 'authenticated',
            email: 'fixture@example.invalid',
            app_metadata: {},
            user_metadata: {},
            created_at: '2026-01-01T00:00:00.000Z',
          },
        }),
      );
    },
    { adminId, token, expiresAt },
  );
  await page.goto('/products');
  return { unexpected, rpcCalls, countRequests };
}

const tab = (page: Page, name: 'Activos' | 'Historial') =>
  page.getByRole('tab', { name: new RegExp(`^${name}`) });

test('admin hides a verified product with a reason and restores it; both tabs and counts follow', async ({
  page,
  context,
  baseURL,
}) => {
  const products = [
    product(
      verifiedId,
      'RTX 3080 Founders',
      'verified',
      '2026-12-05T10:00:00Z',
    ),
    product(reservedId, 'Ryzen 7 5800X', 'reserved', '2026-12-04T10:00:00Z'),
    product(soldId, 'Corsair 32GB DDR4', 'sold', '2026-12-03T10:00:00Z'),
  ];
  const audit = await openProducts(page, context, baseURL!, products);

  // Counts come from the HEAD count requests, one per tab.
  await expect(tab(page, 'Activos')).toHaveText('Activos2');
  await expect(tab(page, 'Historial')).toHaveText('Historial1');
  expect(audit.countRequests.sort()).toEqual([
    'sold,rejected,hidden',
    'verified,reserved,in_dispute',
  ]);

  // A reserved product is in a money flow: no hide button (S3).
  await expect(
    page.getByRole('cell', { name: 'Ryzen 7 5800X', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Ocultar producto Ryzen 7 5800X' }),
  ).toHaveCount(0);

  await page
    .getByRole('button', { name: 'Ocultar producto RTX 3080 Founders' })
    .click();
  await page.getByPlaceholder('Motivo de la ocultación').fill(reason);
  await page
    .getByRole('button', { name: 'Ocultar Producto', exact: true })
    .click();

  await expect(
    page.getByText('Producto ocultado correctamente.'),
  ).toBeVisible();
  expect(audit.rpcCalls).toEqual([
    {
      name: 'fn_admin_soft_delete_product',
      body: { p_product_id: verifiedId, p_reason: reason },
    },
  ]);
  // Both counts refetch after the hide (S4).
  await expect(tab(page, 'Activos')).toHaveText('Activos1');
  await expect(tab(page, 'Historial')).toHaveText('Historial2');
  await expect(
    page.getByRole('button', { name: 'Ocultar producto RTX 3080 Founders' }),
  ).toHaveCount(0);

  await tab(page, 'Historial').click();
  const hiddenRow = page.getByRole('row').filter({ hasText: 'RTX 3080' });
  await expect(hiddenRow.getByText('Oculto', { exact: true })).toBeVisible();
  // A sold product is a money flow too: no action in Historial (S3).
  await expect(
    page.getByRole('cell', { name: 'Corsair 32GB DDR4', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Ocultar producto Corsair 32GB DDR4' }),
  ).toHaveCount(0);

  await page
    .getByRole('button', { name: 'Restaurar producto RTX 3080 Founders' })
    .click();
  await expect(
    page.getByText('Producto restaurado correctamente.'),
  ).toBeVisible();
  expect(audit.rpcCalls[1]).toEqual({
    name: 'fn_admin_restore_product',
    body: { p_product_id: verifiedId },
  });
  await expect(tab(page, 'Activos')).toHaveText('Activos2');
  await expect(tab(page, 'Historial')).toHaveText('Historial1');
  await expect(
    page.getByRole('cell', { name: 'RTX 3080 Founders', exact: true }),
  ).toHaveCount(0);

  await tab(page, 'Activos').click();
  await expect(
    page.getByRole('button', { name: 'Ocultar producto RTX 3080 Founders' }),
  ).toBeVisible();
  expect(audit.rpcCalls).toHaveLength(2);
  expect(audit.unexpected).toEqual([]);
});

test('a hide the server refuses shows the plain Spanish reason and refreshes the stale row', async ({
  page,
  context,
  baseURL,
}) => {
  // The list still says verified, but a buyer reserved it meanwhile.
  const products = [
    product(staleId, 'RX 6700 XT', 'verified', '2026-12-05T10:00:00Z'),
  ];
  const audit = await openProducts(page, context, baseURL!, products, {
    [staleId]: { error: 'PRODUCT_IN_MONEY_FLOW', becomes: 'reserved' },
  });

  await page
    .getByRole('button', { name: 'Ocultar producto RX 6700 XT' })
    .click();
  await page.getByPlaceholder('Motivo de la ocultación').fill(reason);
  await page
    .getByRole('button', { name: 'Ocultar Producto', exact: true })
    .click();

  await expect(
    page.getByText(
      'Este producto está en un pedido, una disputa o ya se vendió; no se puede ocultar.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByText('PRODUCT_IN_MONEY_FLOW')).toHaveCount(0);
  expect(audit.rpcCalls).toEqual([
    {
      name: 'fn_admin_soft_delete_product',
      body: { p_product_id: staleId, p_reason: reason },
    },
  ]);
  // The refusal refetches the list too, so the row loses its button (S4).
  await expect(
    page.getByRole('button', { name: 'Ocultar producto RX 6700 XT' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('cell', { name: 'RX 6700 XT', exact: true }),
  ).toBeVisible();
  expect(audit.unexpected).toEqual([]);
});
