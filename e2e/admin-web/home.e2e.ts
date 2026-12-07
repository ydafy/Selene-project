// Admin home "Necesita atención" against a mocked backend (odd/tasks/admin-home-inbox.md
// S1, S11-S13, S7): the queues come from the get-admin-attention-counts Edge Function,
// queues with items keep the fixed severity order above the "Al día" group, a queue
// without a reading says "Sin dato" (never 0), a failed request keeps the feed, and the
// audit feed asks PostgREST to leave DISPUTE_LOCK_RENEWED out before its 20-row limit.

import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';

const mockOrigin = 'https://payments-e2e.invalid';
const adminId = '00000000-0000-4000-8000-000000000001';
const HOUR_MS = 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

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

type Queue = {
  key: string;
  count: number | null;
  oldest_at: string | null;
  error?: string;
};

// Nine keys in the order of the function README, which is also the S12 order.
const busyQueues = (): Queue[] => [
  { key: 'refunds', count: 2, oldest_at: ago(3 * 24 * HOUR_MS + HOUR_MS) },
  { key: 'failed', count: 0, oldest_at: null },
  { key: 'overdue', count: 1, oldest_at: ago(25 * HOUR_MS) },
  { key: 'disputes', count: 3, oldest_at: ago(5 * HOUR_MS + 60_000) },
  { key: 'cancel', count: null, oldest_at: null, error: 'SOURCE_FAILED' },
  { key: 'labels', count: 0, oldest_at: null },
  { key: 'late', count: 1, oldest_at: ago(4 * 24 * HOUR_MS + HOUR_MS) },
  { key: 'verify', count: 4, oldest_at: ago(2 * HOUR_MS + 60_000) },
  { key: 'ready', count: 6, oldest_at: ago(10 * 24 * HOUR_MS + HOUR_MS) },
];

const clearQueues = (): Queue[] =>
  busyQueues().map(({ key }) => ({ key, count: 0, oldest_at: null }));

// The feed rows the database holds; the mock applies the request's
// `action_type=not.in.(...)` filter as PostgREST would.
const auditRows = () => [
  {
    id: 'log-1',
    action_type: 'PRODUCT_APPROVE',
    details: { product_name: 'RTX 3080 Fixture', seller_name: 'vendedor_uno' },
    created_at: ago(12 * 60_000),
    admin_id: adminId,
    admin: { username: 'Ana', avatar_url: null },
  },
  {
    id: 'log-2',
    action_type: 'DISPUTE_LOCK_RENEWED',
    details: {},
    created_at: ago(20 * 60_000),
    admin_id: adminId,
    admin: { username: 'Ana', avatar_url: null },
  },
  {
    id: 'log-3',
    action_type: 'PAYOUT_HOLD_NOTED',
    details: {},
    created_at: ago(30 * 60_000),
    admin_id: adminId,
    admin: { username: 'Beto', avatar_url: null },
  },
  {
    id: 'log-4',
    action_type: 'SHIPMENT_REFUND_RESOLVED',
    details: {},
    created_at: ago(40 * 60_000),
    admin_id: adminId,
    admin: { username: 'Beto', avatar_url: null },
  },
];

interface Backend {
  /** Answer of the next count reads: queues, or an HTTP failure. */
  counts: { status: number; queues?: Queue[] };
  countReads: number;
  feedQueries: URLSearchParams[];
  unexpected: string[];
}

async function openHome(
  page: Page,
  context: BrowserContext,
  baseURL: string,
  counts: Backend['counts'],
): Promise<Backend> {
  const backend: Backend = {
    counts,
    countReads: 0,
    feedQueries: [],
    unexpected: [],
  };
  const cors = {
    'access-control-allow-origin': baseURL,
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'content-type': 'application/json',
  };
  // Deny by default, installed before navigation.
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === baseURL && request.method() === 'GET')
      return route.continue();
    if (url.origin !== mockOrigin) {
      if (!['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname))
        backend.unexpected.push(
          `${request.method()} ${url.origin}${url.pathname}`,
        );
      return route.abort('blockedbyclient');
    }
    if (request.method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers: cors });
    if (
      request.method() === 'GET' &&
      url.pathname === '/rest/v1/admin_user_directory_view'
    )
      return route.fulfill({ headers: cors, json: adminProfile });
    if (
      request.method() === 'GET' &&
      url.pathname === '/functions/v1/get-admin-attention-counts'
    ) {
      backend.countReads += 1;
      const { status, queues } = backend.counts;
      return route.fulfill({
        status,
        headers: cors,
        json:
          status === 200 ? { queues } : { error: 'SIMULATED_COUNTS_FAILURE' },
      });
    }
    if (
      request.method() === 'GET' &&
      url.pathname === '/rest/v1/admin_audit_logs'
    ) {
      backend.feedQueries.push(url.searchParams);
      const hidden = /^not\.in\.\((.*)\)$/
        .exec(url.searchParams.get('action_type') ?? '')?.[1]
        ?.split(',');
      return route.fulfill({
        headers: cors,
        json: auditRows().filter((row) => !hidden?.includes(row.action_type)),
      });
    }
    backend.unexpected.push(`${request.method()} ${url.pathname}`);
    return route.abort('blockedbyclient');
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
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Necesita atención', level: 1 }),
  ).toBeVisible();
  return backend;
}

const lists = (page: Page) =>
  page.getByRole('region', { name: 'Listas de pendientes' });
// The main list is the section's first <ul>; the "Al día" list sits in <details>.
const mainRows = (page: Page) => lists(page).locator(':scope > ul > li > a');
const quietRows = (page: Page) => lists(page).locator('details li > a');
const feed = (page: Page) =>
  page.getByRole('complementary', { name: 'Actividad reciente' });
const row = (page: Page, label: string) =>
  mainRows(page).filter({ hasText: label });

async function expectRow(
  locator: Locator,
  expected: {
    count: string;
    unit: string;
    oldest: string;
    stale: boolean;
    urgent: boolean;
  },
) {
  await expect(
    locator.getByText(expected.count, { exact: true }),
  ).toBeVisible();
  await expect(locator.getByText(expected.unit, { exact: true })).toBeVisible();
  await expect(
    locator.getByText(
      `El más antiguo: ${expected.oldest}${expected.stale ? ' · lleva más de 2 días esperando' : ''}`,
      { exact: true },
    ),
  ).toBeVisible();
  if (!expected.stale)
    await expect(locator).not.toContainText('lleva más de 2 días');
  await expect(locator.getByText('Urgente', { exact: true })).toHaveCount(
    expected.urgent ? 1 : 0,
  );
}

test('the admin lands on the queues in severity order, with ages and links', async ({
  page,
  context,
  baseURL,
}) => {
  const backend = await openHome(page, context, baseURL!, {
    status: 200,
    queues: busyQueues(),
  });
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByText(
      'Tienes pendientes en 6 de 9 listas. Empieza por la de arriba.',
    ),
  ).toBeVisible();

  // S12: queues with items (and the one without a reading) keep the fixed order.
  await expect(mainRows(page)).toHaveCount(7);
  const names = await mainRows(page).evaluateAll((links) =>
    links.map((link) => link.getAttribute('aria-label')?.split(/[,:]/)[0]),
  );
  expect(names).toEqual([
    'Reembolsos con problema',
    'Pagos vencidos',
    'Disputas abiertas',
    'Cancelaciones por revisar',
    'Paquetes que se movieron después de cancelar',
    'Productos en revisión',
    'Pagos listos para liberar',
  ]);

  // Count, unit, oldest age, >2-day emphasis; "Urgente" only on stuck money.
  await expectRow(row(page, 'Reembolsos con problema'), {
    count: '2',
    unit: 'reembolsos',
    oldest: 'hace 3 días',
    stale: true,
    urgent: true,
  });
  await expectRow(row(page, 'Pagos vencidos'), {
    count: '1',
    unit: 'pago',
    oldest: 'hace 1 día',
    stale: false,
    urgent: true,
  });
  await expectRow(row(page, 'Disputas abiertas'), {
    count: '3',
    unit: 'disputas',
    oldest: 'hace 5 horas',
    stale: false,
    urgent: false,
  });
  await expectRow(row(page, 'Paquetes que se movieron después de cancelar'), {
    count: '1',
    unit: 'envío',
    oldest: 'hace 4 días',
    stale: true,
    urgent: false,
  });
  await expectRow(row(page, 'Productos en revisión'), {
    count: '4',
    unit: 'productos',
    oldest: 'hace 2 horas',
    stale: false,
    urgent: false,
  });
  await expectRow(row(page, 'Pagos listos para liberar'), {
    count: '6',
    unit: 'pagos',
    oldest: 'hace 10 días',
    stale: true,
    urgent: false,
  });
  await expect(mainRows(page).first()).toHaveAccessibleName(
    'Reembolsos con problema, urgente: 2 reembolsos. El más antiguo: hace 3 días, lleva más de 2 días esperando. Abrir en Pagos › Necesita atención › Reembolsos',
  );

  // A queue whose source failed says "Sin dato", never 0.
  const cancel = row(page, 'Cancelaciones por revisar');
  await expect(cancel.getByText('Sin dato', { exact: true })).toBeVisible();
  await expect(
    cancel.getByText('No pudimos leer esta lista. Ábrela para revisarla.'),
  ).toBeVisible();
  await expect(cancel.getByText('0', { exact: true })).toHaveCount(0);
  await expect(cancel).toHaveAccessibleName(
    'Cancelaciones por revisar: no se pudo cargar. Abrir en Envíos',
  );

  // The zeros fold below into "Al día", in the same order.
  const upToDate = page.getByText('Al día · 2 listas sin pendientes');
  await expect(upToDate).toBeVisible();
  await expect(quietRows(page).first()).toBeHidden();
  await upToDate.click();
  await expect(quietRows(page)).toHaveCount(2);
  await expect(quietRows(page).nth(0)).toHaveAccessibleName(
    'Pagos con error o detenidos: sin pendientes. Abrir en Pagos › Necesita atención',
  );
  await expect(quietRows(page).nth(1)).toHaveAccessibleName(
    'Guías sin confirmar: sin pendientes. Abrir en Envíos',
  );
  const mainBottom = (await mainRows(page).last().boundingBox())!;
  const quietTop = (await quietRows(page).first().boundingBox())!;
  expect(quietTop.y).toBeGreaterThan(mainBottom.y);

  // Each row leads to the screen where the admin acts; Pagos rows open a tab.
  const hrefs = async (rows: Locator) =>
    rows.evaluateAll((links) => links.map((link) => link.getAttribute('href')));
  expect(await hrefs(mainRows(page))).toEqual([
    '/payments?tab=action-required&view=refunds',
    '/payments?tab=overdue',
    '/disputes',
    '/shipments',
    '/shipments',
    '/verify',
    '/payments?tab=ready',
  ]);
  expect(await hrefs(quietRows(page))).toEqual([
    '/payments?tab=action-required&view=payouts',
    '/shipments',
  ]);

  // The feed shows labelled actions and never the lock renewal.
  expect(backend.feedQueries.at(-1)?.get('action_type')).toBe(
    'not.in.(DISPUTE_LOCK_RENEWED)',
  );
  expect(backend.feedQueries.at(-1)?.get('limit')).toBe('20');
  await expect(feed(page).locator('li')).toHaveCount(3);
  await expect(feed(page).locator('li').nth(0)).toContainText(
    'Ana aprobó la publicación RTX 3080 Fixture de @vendedor_uno',
  );
  await expect(feed(page).locator('li').nth(1)).toContainText(
    'Beto anotó por qué sigue retenido un pago al vendedor',
  );
  await expect(feed(page).locator('li').nth(2)).toContainText(
    'Beto resolvió un problema con un reembolso',
  );
  await expect(feed(page)).not.toContainText('hizo un cambio en el panel');

  // At 1440 px the feed is a side column.
  await page.setViewportSize({ width: 1440, height: 900 });
  const wideList = (await lists(page).boundingBox())!;
  const wideFeed = (await feed(page).boundingBox())!;
  expect(wideFeed.x).toBeGreaterThanOrEqual(wideList.x + wideList.width);
  expect(wideFeed.y).toBeLessThan(wideList.y + wideList.height);

  expect(backend.unexpected).toEqual([]);
});

test('a Pagos row opens the screen on its tab', async ({
  page,
  context,
  baseURL,
}) => {
  const backend = await openHome(page, context, baseURL!, {
    status: 200,
    queues: busyQueues(),
  });
  await row(page, 'Pagos vencidos').click();
  await expect(page).toHaveURL(/\/payments\?tab=overdue$/);
  await expect(
    page.getByRole('tab', { name: /Pagos vencidos/ }),
  ).toHaveAttribute('aria-selected', 'true');
  // The Pagos queue read is denied by the mock: only the tab matters here.
  expect(
    backend.unexpected.every((call) =>
      call.endsWith('/functions/v1/get-connect-payout-release-queue'),
    ),
  ).toBe(true);
});

// The two Necesita atención queues open the same tab on different chips.
for (const { label, query, chip, other, quiet } of [
  {
    label: 'Reembolsos con problema',
    query: 'tab=action-required&view=refunds',
    chip: 'Reembolsos',
    other: 'Dispersiones',
    quiet: false,
  },
  {
    label: 'Pagos con error o detenidos',
    query: 'tab=action-required&view=payouts',
    chip: 'Dispersiones',
    other: 'Reembolsos',
    quiet: true,
  },
]) {
  test(`"${label}" opens Necesita atención on the ${chip} chip`, async ({
    page,
    context,
    baseURL,
  }) => {
    const backend = await openHome(page, context, baseURL!, {
      status: 200,
      queues: busyQueues(),
    });
    if (quiet) await page.getByText('Al día · 2 listas sin pendientes').click();
    await (quiet ? quietRows(page) : mainRows(page))
      .filter({ hasText: label })
      .click();
    await expect(page).toHaveURL(new RegExp(`/payments\\?${query}$`));
    await expect(
      page.getByRole('tab', { name: /Necesita atención/ }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(
      page.getByRole('button', { name: new RegExp(`^${chip} \\(`) }),
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      page.getByRole('button', { name: new RegExp(`^${other} \\(`) }),
    ).toHaveAttribute('aria-pressed', 'false');
    // The Pagos reads are denied by the mock: only the tab and chip matter here.
    expect(
      backend.unexpected.every((call) =>
        [
          '/functions/v1/get-connect-payout-release-queue',
          '/functions/v1/list-shipment-refund-problems',
        ].some((path) => call.endsWith(path)),
      ),
    ).toBe(true);
  });
}

test('a failed request offers a retry, shows "Sin dato" on every list, and keeps the feed', async ({
  page,
  context,
  baseURL,
}) => {
  const backend = await openHome(page, context, baseURL!, { status: 500 });
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('No pudimos cargar los pendientes.');
  await expect(alert).toContainText(
    'Esto no quiere decir que no haya nada que hacer.',
  );
  await expect(mainRows(page)).toHaveCount(9);
  await expect(lists(page).getByText('Sin dato', { exact: true })).toHaveCount(
    9,
  );
  await expect(lists(page).getByText('0', { exact: true })).toHaveCount(0);
  await expect(
    page.getByText(/^No se pudo actualizar · último intento a las \d\d:\d\d$/),
  ).toBeVisible();
  await expect(feed(page).locator('li')).toHaveCount(3);

  backend.counts = { status: 200, queues: busyQueues() };
  const readsBefore = backend.countReads;
  await alert.getByRole('button', { name: 'Intentar de nuevo' }).click();
  await expect(alert).toBeHidden();
  await expect(mainRows(page)).toHaveCount(7);
  await expect(
    row(page, 'Disputas abiertas').getByText('3', { exact: true }),
  ).toBeVisible();
  expect(backend.countReads).toBeGreaterThan(readsBefore);
  expect(backend.unexpected).toEqual([]);
});

test('with nothing pending the admin sees the all-clear state', async ({
  page,
  context,
  baseURL,
}) => {
  const backend = await openHome(page, context, baseURL!, {
    status: 200,
    queues: clearQueues(),
  });
  await expect(page.getByRole('status')).toContainText('Todo al día.');
  await expect(page.getByRole('status')).toContainText(
    'No hay nada pendiente.',
  );
  await expect(mainRows(page)).toHaveCount(0);
  await expect(page.getByText(/^Tienes pendientes/)).toHaveCount(0);
  await expect(
    page.getByText('Al día · 9 listas sin pendientes'),
  ).toBeVisible();
  // The group opens by itself when everything is clear.
  await expect(quietRows(page)).toHaveCount(9);
  await expect(quietRows(page).first()).toBeVisible();
  await expect(page.getByText('Urgente', { exact: true })).toHaveCount(0);
  expect(backend.unexpected).toEqual([]);
});

test('at 390 px the feed moves below the lists', async ({
  page,
  context,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const backend = await openHome(page, context, baseURL!, {
    status: 200,
    queues: busyQueues(),
  });
  await expect(mainRows(page)).toHaveCount(7);
  await expect(feed(page).locator('li')).toHaveCount(3);
  const list = (await lists(page).boundingBox())!;
  const aside = (await feed(page).boundingBox())!;
  expect(aside.y).toBeGreaterThanOrEqual(list.y + list.height);
  expect(aside.x).toBeLessThan(list.x + list.width);
  // Nothing scrolls sideways.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(backend.unexpected).toEqual([]);
});
