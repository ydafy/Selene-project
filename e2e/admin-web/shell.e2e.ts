// Admin shell (#865): an unknown path inside the protected layout shows a 404
// screen with a link home, the sidebar stays, and the nav and screen titles are
// Spanish. Every backend call is mocked; a signed-out visit keeps the login redirect.

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const mockOrigin = 'https://payments-e2e.invalid';
const adminId = '00000000-0000-4000-8000-000000000001';

const adminProfile = {
  id: adminId,
  role: 'admin',
  username: 'Admin Fixture',
  email: 'fixture@example.invalid',
  avatar_url: null,
  status: 'active',
  is_verified_seller: false,
  created_at: '2026-01-01T00:00:00.000Z',
};

const NAV_LABELS = [
  'Inicio',
  'Verificación',
  'Usuarios',
  'Disputas',
  'Productos',
  'Pagos',
  'Envíos',
  'Alta de vendedores',
];

/** Mocks the backend; returns the requests nobody expected. */
async function mockBackend(context: BrowserContext, baseURL: string) {
  const unexpected: string[] = [];
  const cors = {
    'access-control-allow-origin': baseURL,
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'content-type': 'application/json',
  };
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === baseURL && request.method() === 'GET')
      return route.continue();
    if (url.origin !== mockOrigin) {
      if (!['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname))
        unexpected.push(`${request.method()} ${url.origin}${url.pathname}`);
      return route.abort('blockedbyclient');
    }
    if (request.method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers: cors });
    if (url.pathname === '/rest/v1/admin_user_directory_view')
      return route.fulfill({ headers: cors, json: adminProfile });
    if (url.pathname === '/functions/v1/get-admin-attention-counts')
      return route.fulfill({ headers: cors, json: { queues: [] } });
    if (url.pathname === '/rest/v1/admin_audit_logs')
      return route.fulfill({ headers: cors, json: [] });
    if (url.pathname === '/functions/v1/get-seller-onboarding')
      return route.fulfill({
        headers: cors,
        json: { success: true, rows: [] },
      });
    unexpected.push(`${request.method()} ${url.pathname}`);
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket('**/*', (socket) => socket.close());
  return unexpected;
}

async function signIn(context: BrowserContext) {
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
}

const nav = (page: Page) => page.getByRole('navigation').first();

test('an unknown path shows the 404 screen inside the layout, with a link home', async ({
  page,
  context,
  baseURL,
}) => {
  const unexpected = await mockBackend(context, baseURL!);
  await signIn(context);
  await page.goto('/esta-ruta-no-existe');

  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('No encontramos esta página');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  await expect(page).toHaveURL('/esta-ruta-no-existe');
  // The sidebar stays.
  await expect(
    nav(page).getByRole('button', { name: 'Inicio', exact: true }),
  ).toBeVisible();

  const home = page.getByRole('link', {
    name: 'Volver al inicio',
    exact: true,
  });
  await expect(home).toHaveAttribute('href', '/');
  await home.click();
  await expect(page).toHaveURL('/');
  await expect(
    page.getByRole('heading', { name: 'Necesita atención', level: 1 }),
  ).toBeVisible();
  expect(unexpected).toEqual([]);
});

test('a signed-out visit to an unknown path still goes to the login', async ({
  page,
  context,
  baseURL,
}) => {
  const unexpected = await mockBackend(context, baseURL!);
  await page.goto('/esta-ruta-no-existe');

  await expect(page).toHaveURL('/login');
  await expect(
    page.getByRole('button', { name: 'Entrar al Sistema', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('No encontramos esta página')).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test('the nav and the seller accounts title are in Spanish', async ({
  page,
  context,
  baseURL,
}) => {
  const unexpected = await mockBackend(context, baseURL!);
  await signIn(context);
  await page.goto('/');

  await expect(nav(page).getByRole('button')).toHaveText(NAV_LABELS);
  const caption = page.getByText('Panel de administración');
  await expect(caption).toBeVisible();
  // The longer Spanish caption fits the sidebar on one line.
  expect(
    await caption.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth &&
        el.getBoundingClientRect().height < 20,
    ),
  ).toBe(true);

  await nav(page)
    .getByRole('button', { name: 'Alta de vendedores', exact: true })
    .click();
  await expect(page).toHaveURL('/seller-onboarding');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Alta de vendedores en Stripe',
  );
  await expect(page.getByRole('columnheader')).toHaveText([
    'Vendedor',
    'Cuenta de Stripe',
    'Estado',
    '¿Puede cobrar?',
    'Acciones',
  ]);
  await expect(
    page.getByRole('cell', {
      name: 'Todavía no hay vendedores con cuenta de Stripe.',
      exact: true,
    }),
  ).toBeVisible();
  expect(unexpected).toEqual([]);
});
