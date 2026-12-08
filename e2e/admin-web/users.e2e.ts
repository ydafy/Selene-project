import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const mockOrigin = 'https://payments-e2e.invalid';
const adminId = '00000000-0000-4000-8000-000000000001';
const sellerId = '00000000-0000-4000-8000-000000000006';
const stripeAccountId = 'acct_1E2EFIXTURE';

const profile = (id: string, username: string, role: string) => ({
  id,
  role,
  username,
  email: `${id}@example.invalid`,
  avatar_url: null,
  status: 'active',
  is_verified_seller: false,
  created_at: '2026-01-01T00:00:00.000Z',
});
const profiles = [
  profile(adminId, 'Admin Fixture', 'admin'),
  profile(sellerId, 'vendedora_e2e', 'user'),
];

type Table = { rows: unknown[]; total?: number; status?: number };

/** What each PR 1 read of the user detail answers for the seller. */
const sellerTables = (): Record<string, Table> => ({
  products: {
    rows: [
      {
        id: 'product-1',
        name: 'RTX 3080 Founders',
        images: [],
        price_cents: 1250000,
        status: 'verified',
        created_at: '2026-11-01T10:00:00.000Z',
      },
    ],
    total: 57,
  },
  reviews: {
    rows: [
      {
        id: 'review-1',
        rating: 4,
        comment: 'Llegó perfecto y bien empacada',
        created_at: '2026-11-02T10:00:00.000Z',
        reviewer: { username: 'compradora' },
      },
    ],
    total: 31,
  },
  profiles: { rows: [{ average_rating: 4.3 }] },
  profiles_private: {
    rows: [
      {
        stripe_account_id: stripeAccountId,
        stripe_onboarding_status: 'complete',
        phone_number: '5512345678',
        last_sign_in_at: null,
      },
    ],
  },
  seller_trust_stats: { rows: [{ processed_count: 4, verified_count: 3 }] },
  addresses: {
    rows: [
      {
        id: 'address-1',
        label: 'Taller',
        is_default: true,
        street_line1: 'Av. Reforma 222',
        street_line2: null,
        district: 'Juárez',
        city: 'CDMX',
        state: 'CDMX',
        country: 'MX',
        zip_code: '06600',
        phone: '5587654321',
      },
    ],
  },
  admin_user_notes: {
    rows: [
      {
        id: 'note-1',
        content: 'Revisar la próxima publicación a mano',
        created_at: '2026-11-04T10:00:00.000Z',
        admin: { username: 'Admin Fixture' },
      },
    ],
  },
  admin_audit_logs: {
    rows: [
      {
        id: 'log-1',
        action_type: 'USER_STATUS_UPDATE',
        created_at: '2026-11-03T10:00:00.000Z',
        admin: { username: 'Admin Fixture' },
      },
    ],
  },
  reports: {
    rows: [
      {
        id: 'report-1',
        created_at: '2026-11-17T10:00:00.000Z',
        reason: 'spam',
        details: 'Publica el mismo anuncio diez veces',
        status: 'open',
        outcome: null,
        resolved_at: null,
        reporter: { username: 'compradora' },
      },
    ],
  },
});

// Every backend call is mocked; anything outside the mock origin fails the test.
async function openAdmin(
  page: Page,
  context: BrowserContext,
  baseURL: string,
  path: string,
  tables: Record<string, Table> = {},
) {
  const unexpected: string[] = [];
  const requests: URL[] = [];
  const cors = {
    'access-control-allow-origin': baseURL,
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
    'access-control-expose-headers': 'content-range',
    'content-type': 'application/json',
  };
  const answer = (rows: unknown[], single: boolean, total = rows.length) => ({
    headers: {
      ...cors,
      'content-range': rows.length
        ? `0-${rows.length - 1}/${total}`
        : `*/${total}`,
    },
    json: single ? (rows[0] ?? null) : rows,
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
    requests.push(url);
    const single = !!(await request.headerValue('accept'))?.includes(
      'vnd.pgrst.object',
    );
    const table = url.pathname.replace('/rest/v1/', '');
    if (table === 'admin_user_directory_view') {
      const id = url.searchParams.get('id')?.replace('eq.', '');
      return route.fulfill(
        answer(id ? profiles.filter((r) => r.id === id) : profiles, single),
      );
    }
    const mocked = tables[table];
    if (mocked?.status) {
      return route.fulfill({
        status: mocked.status,
        headers: cors,
        json: {
          code: '42501',
          message: `permission denied for table ${table}`,
          details: null,
          hint: null,
        },
      });
    }
    if (mocked) return route.fulfill(answer(mocked.rows, single, mocked.total));
    return route.fulfill(answer([], single));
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
  await page.goto(path);
  return { unexpected, requests };
}

const ERROR = 'No se pudo cargar esta sección.';

test('the user search sends PostgREST and LIKE characters escaped', async ({
  page,
  context,
  baseURL,
}) => {
  const audit = await openAdmin(page, context, baseURL!, '/users');
  await expect(page.getByText('@vendedora_e2e')).toBeVisible();

  const search = page.waitForRequest((request) =>
    new URL(request.url()).searchParams.has('or'),
  );
  await page
    .getByPlaceholder('Buscar por nombre, email o ID...')
    .fill('a,b.c:(d)%_"\\');
  const filter = new URL((await search).url()).searchParams.get('or');

  const pattern = String.raw`"%a,b.c:(d)\\%\\_\"\\\\%"`;
  expect(filter).toBe(`(username.ilike.${pattern},email.ilike.${pattern})`);
  expect(audit.unexpected).toEqual([]);
});

test('each kept tab of the user detail shows its data and Finanzas hides the Stripe id', async ({
  page,
  context,
  baseURL,
}) => {
  const audit = await openAdmin(
    page,
    context,
    baseURL!,
    `/users/${sellerId}`,
    sellerTables(),
  );

  // Resumen: inventory total from the count, reviews total and profile average.
  await expect(page.getByText('RTX 3080 Founders')).toBeVisible();
  await expect(page.getByText('1 de 57 publicados')).toBeVisible();
  await expect(page.getByText('31 comentarios totales')).toBeVisible();
  await expect(page.getByText('Llegó perfecto y bien empacada')).toBeVisible();
  await expect(
    page
      .getByText('Rating Promedio', { exact: true })
      .locator('xpath=following-sibling::p[1]'),
  ).toHaveText('4.3');
  await expect(
    page
      .getByText('Reportes Recibidos', { exact: true })
      .locator('xpath=following-sibling::p[1]'),
  ).toHaveText('1');

  // Finanzas: onboarding status and addresses, never the raw account id.
  await page.getByRole('button', { name: 'Finanzas y Pagos' }).click();
  await expect(page.getByText('Lista para cobrar')).toBeVisible();
  await expect(page.getByText('Av. Reforma 222')).toBeVisible();
  await expect(page.getByText('5587654321')).toBeVisible();
  await expect(page.getByText(stripeAccountId)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Copiar' })).toHaveCount(0);
  expect(await page.content()).not.toContain(stripeAccountId);

  // Seguridad: reports, audit log and internal notes.
  await page.getByRole('button', { name: 'Seguridad e historial' }).click();
  await expect(
    page.getByText('Publica el mismo anuncio diez veces'),
  ).toBeVisible();
  await expect(page.getByText('cambió el estatus de la cuenta')).toBeVisible();
  await expect(
    page.getByText('Revisar la próxima publicación a mano'),
  ).toBeVisible();
  await expect(page.getByText(ERROR)).toHaveCount(0);

  // Every PR 1 read names its columns.
  for (const table of Object.keys(sellerTables())) {
    const reads = audit.requests.filter(
      (url) => url.pathname === `/rest/v1/${table}`,
    );
    expect(reads, table).toHaveLength(1);
    expect(reads[0].searchParams.get('select'), table).not.toContain('*');
  }
  expect(audit.unexpected).toEqual([]);
});

test('a failed section shows its error and the rest of the page keeps working', async ({
  page,
  context,
  baseURL,
}) => {
  const tables = sellerTables();
  tables.addresses = { rows: [], status: 403 };
  tables.reports = { rows: [], status: 403 };
  const audit = await openAdmin(
    page,
    context,
    baseURL!,
    `/users/${sellerId}`,
    tables,
  );

  await expect(page.getByText('1 de 57 publicados')).toBeVisible();
  await expect(
    page
      .getByText('Reportes Recibidos', { exact: true })
      .locator('xpath=following-sibling::p[1]'),
  ).toHaveText('—');

  await page.getByRole('button', { name: 'Finanzas y Pagos' }).click();
  await expect(page.getByText('Lista para cobrar')).toBeVisible();
  await expect(page.getByText(ERROR)).toBeVisible();
  await expect(page.getByText('No hay direcciones registradas')).toHaveCount(0);

  await page.getByRole('button', { name: 'Seguridad e historial' }).click();
  await expect(page.getByText(ERROR)).toBeVisible();
  await expect(page.getByText('0 reportes')).toHaveCount(0);
  await expect(page.getByText('cambió el estatus de la cuenta')).toBeVisible();
  expect(audit.unexpected).toEqual([]);
});
