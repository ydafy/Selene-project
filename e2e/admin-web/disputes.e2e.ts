import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const mockOrigin = 'https://payments-e2e.invalid';
const adminId = '00000000-0000-4000-8000-000000000001';
const disputeId = '00000000-0000-4000-8000-000000000101';

const admin = {
  id: adminId,
  role: 'admin',
  username: 'Admin Fixture',
  email: `${adminId}@example.invalid`,
  avatar_url: null,
  status: 'active',
  is_verified_seller: false,
  created_at: '2026-01-01T00:00:00.000Z',
};
const dispute = {
  dispute_id: disputeId,
  dispute_status: 'open',
  dispute_date: '2026-11-20T10:00:00.000Z',
  dispute_description_preview: 'item_not_as_described',
  order_id: '00000000-0000-4000-8000-000000000201',
  order_status: 'dispute',
  total_amount_cents: 1250000,
  buyer_id: '00000000-0000-4000-8000-000000000301',
  buyer_username: 'compradora_e2e',
  seller_id: '00000000-0000-4000-8000-000000000401',
  seller_username: 'vendedora_e2e',
  resolution_type: null,
  resolved_at: null,
};

// Every backend call is mocked; anything outside the mock origin fails the test.
async function openDisputes(
  page: Page,
  context: BrowserContext,
  baseURL: string,
) {
  const unexpected: string[] = [];
  const cors = {
    'access-control-allow-origin': baseURL,
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
    'access-control-expose-headers': 'content-range',
    'content-type': 'application/json',
  };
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
    const single = !!(await request.headerValue('accept'))?.includes(
      'vnd.pgrst.object',
    );
    const table = url.pathname.replace('/rest/v1/', '');
    const rows =
      table === 'admin_user_directory_view'
        ? [admin]
        : table === 'admin_disputes_monitor_view'
          ? [dispute]
          : [];
    return route.fulfill({
      headers: {
        ...cors,
        'content-range': rows.length
          ? `0-${rows.length - 1}/${rows.length}`
          : '*/0',
      },
      json: single ? (rows[0] ?? null) : rows,
    });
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
  await page.goto('/disputes');
  await expect(page.getByText('@compradora_e2e')).toBeVisible();
  return { unexpected };
}

async function searchFilter(page: Page, text: string) {
  const search = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname ===
        '/rest/v1/admin_disputes_monitor_view' &&
      new URL(request.url()).searchParams.has('or'),
  );
  await page
    .getByPlaceholder('Buscar por ID, Comprador o Vendedor...')
    .fill(text);
  return new URL((await search).url()).searchParams.get('or');
}

test('the dispute search sends PostgREST and LIKE characters escaped', async ({
  page,
  context,
  baseURL,
}) => {
  const audit = await openDisputes(page, context, baseURL!);

  const filter = await searchFilter(page, 'a,b.c:(d)%_"\\');

  const pattern = String.raw`"%a,b.c:(d)\\%\\_\"\\\\%"`;
  expect(filter).toBe(
    `(buyer_username.ilike.${pattern},seller_username.ilike.${pattern})`,
  );
  expect(audit.unexpected).toEqual([]);
});

test('a UUID dispute search matches the dispute or order id', async ({
  page,
  context,
  baseURL,
}) => {
  const audit = await openDisputes(page, context, baseURL!);

  const filter = await searchFilter(page, disputeId);

  expect(filter).toBe(`(dispute_id.eq.${disputeId},order_id.eq.${disputeId})`);
  expect(audit.unexpected).toEqual([]);
});
