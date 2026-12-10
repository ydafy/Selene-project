// Admin home "Necesita atención" against a mocked backend (odd/tasks/admin-home-inbox.md
// S1, S11-S14, S7): the queues come from the get-admin-attention-counts Edge Function and
// sit in three fixed area panels, Dinero, Confianza and Envíos (S12, L16), every queue in
// its slot even at 0; each queue and area explains itself behind an info button (S11, L17);
// a queue without a reading says "Sin dato" (never 0); a failed request keeps the feed; and
// the recent activity strip asks PostgREST to leave DISPUTE_LOCK_RENEWED out before its
// 4-row limit, and fits below the panels at 1440x900 without scrolling (L22, L23).

import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';

const mockOrigin = 'https://payments-e2e.invalid';
const adminId = '00000000-0000-4000-8000-000000000001';
// A second admin, so the feed can show one block per admin (artboard 04).
const otherAdminId = '00000000-0000-4000-8000-000000000002';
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

// Nine keys in the order of the function README; the screen lays them out by area.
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
    admin_id: otherAdminId,
    admin: { username: 'Beto', avatar_url: null },
  },
  {
    id: 'log-4',
    action_type: 'SHIPMENT_REFUND_RESOLVED',
    details: {},
    created_at: ago(40 * 60_000),
    admin_id: otherAdminId,
    admin: { username: 'Beto', avatar_url: null },
  },
  {
    id: 'log-5',
    action_type: 'PRODUCT_REJECT',
    details: {},
    created_at: ago(26 * HOUR_MS),
    admin_id: adminId,
    admin: { username: 'Ana', avatar_url: null },
  },
  {
    id: 'log-6',
    action_type: 'USER_STATUS_UPDATE',
    details: {},
    created_at: ago(27 * HOUR_MS),
    admin_id: otherAdminId,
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
    // Pagos reads the emergency payout pause (#777) on load; it is off here.
    // Its change, fn_admin_set_payouts_pause, stays unexpected.
    if (
      request.method() === 'POST' &&
      url.pathname === '/rest/v1/rpc/fn_admin_get_payouts_pause'
    )
      return route.fulfill({
        headers: cors,
        json: [
          {
            paused: false,
            reason: null,
            paused_at: null,
            paused_by: null,
            paused_by_username: null,
          },
        ],
      });
    if (
      request.method() === 'GET' &&
      url.pathname === '/rest/v1/admin_audit_logs'
    ) {
      backend.feedQueries.push(url.searchParams);
      const hidden = /^not\.in\.\((.*)\)$/
        .exec(url.searchParams.get('action_type') ?? '')?.[1]
        ?.split(',');
      const limit = Number(url.searchParams.get('limit') ?? Infinity);
      return route.fulfill({
        headers: cors,
        json: auditRows()
          .filter((row) => !hidden?.includes(row.action_type))
          .slice(0, limit),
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

const AREAS = ['Dinero', 'Confianza', 'Envíos'];

// Every queue in its area slot (S12, L16), whatever its count.
const SLOTS = [
  'Reembolsos con problema',
  'Pagos con error o detenidos',
  'Pagos vencidos',
  'Pagos listos para liberar',
  'Disputas abiertas',
  'Productos en revisión',
  'Cancelaciones por revisar',
  'Guías sin confirmar',
  'Paquetes que se movieron después de cancelar',
];

const LION = 'rgb(189, 159, 101)';
const BLUE_TEXT = 'rgb(125, 145, 173)';
const BLUE_LIGHT = 'rgb(111, 131, 159)';

const lists = (page: Page) =>
  page.getByRole('region', { name: 'Listas de pendientes' });
const area = (page: Page, title: string) =>
  lists(page).getByRole('region', { name: title, exact: true });
const links = (page: Page) => lists(page).getByRole('link');
const rowLink = (page: Page, label: string) =>
  lists(page).getByRole('link', { name: new RegExp(`^${label}[,:]`) });
const row = (page: Page, label: string) =>
  lists(page)
    .locator('li')
    .filter({
      has: page.getByRole('link', { name: new RegExp(`^${label}[,:]`) }),
    });
const feed = (page: Page) =>
  page.getByRole('complementary', { name: 'Actividad reciente' });
const cards = (page: Page) => feed(page).getByRole('listitem');

/**
 * How far each info button sits from the end of its label's last line, and
 * whether it shares that line (L21). The label is the element before the
 * button's wrapper.
 */
function infoGaps(page: Page) {
  return lists(page)
    .getByRole('button', { name: /^Qué (es|cubre) / })
    .evaluateAll((buttons) =>
      buttons.map((button) => {
        const label = button.parentElement!.previousElementSibling!;
        const range = document.createRange();
        range.selectNodeContents(label);
        const lines = [...range.getClientRects()].filter((r) => r.width > 0);
        const last = lines.at(-1)!;
        const box = button.getBoundingClientRect();
        const middle = box.top + box.height / 2;
        return {
          name: button.getAttribute('aria-label'),
          gap: Math.round(box.left - last.right),
          sameLine: middle > last.top && middle < last.bottom,
        };
      }),
    );
}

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
  // Past 2 days the age line is bold, with no extra words on screen (L25).
  const age = locator.getByText(`El más antiguo: ${expected.oldest}`, {
    exact: true,
  });
  await expect(age).toBeVisible();
  await expect(age).toHaveCSS('font-weight', expected.stale ? '700' : '400');
  // Bold, but in the secondary blue so it does not compete with the white queue name (L27).
  await expect(age).toHaveCSS('color', BLUE_TEXT);
  expect(await locator.innerText()).not.toContain('más de 2 días');
  // The destination is only in the link's name, not on screen (L24).
  await expect(locator).not.toContainText('Abrir en');
  await expect(locator.getByText('Urgente', { exact: true })).toHaveCount(
    expected.urgent ? 1 : 0,
  );
}

test('the admin lands on three area panels with every queue in its slot, ages and links', async ({
  page,
  context,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const backend = await openHome(page, context, baseURL!, {
    status: 200,
    queues: busyQueues(),
  });
  await expect(page).toHaveURL(/\/$/);

  // S12 (L16): Dinero, Confianza, Envíos, each with its short status.
  const titles = await lists(page)
    .getByRole('heading', { level: 2 })
    .allInnerTexts();
  expect(titles.map((title) => title.trim())).toEqual([
    'Listas de pendientes',
    ...AREAS,
  ]);
  await expect(
    area(page, 'Dinero').getByText('3 de 4 con pendientes'),
  ).toBeVisible();
  await expect(
    area(page, 'Confianza').getByText('2 de 2 con pendientes'),
  ).toBeVisible();
  await expect(
    area(page, 'Envíos').getByText('1 de 3 con pendientes'),
  ).toBeVisible();

  // Every slot is visible, zeros included, in the fixed order.
  await expect(links(page)).toHaveCount(9);
  const names = await links(page).evaluateAll((all) =>
    all.map((link) => link.getAttribute('aria-label')?.split(/[,:]/)[0]),
  );
  expect(names).toEqual(SLOTS);
  for (const label of SLOTS) await expect(row(page, label)).toBeVisible();
  for (const label of ['Pagos con error o detenidos', 'Guías sin confirmar'])
    await expect(
      row(page, label).getByText('Sin pendientes', { exact: true }),
    ).toBeVisible();
  await expect(
    rowLink(page, 'Pagos con error o detenidos'),
  ).toHaveAccessibleName(
    'Pagos con error o detenidos: sin pendientes. Abrir en Pagos › Necesita atención',
  );
  await expect(lists(page).locator('details')).toHaveCount(0);
  await expect(lists(page).getByText(/Abrir en/)).toHaveCount(0);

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
  await expectRow(row(page, 'Pagos listos para liberar'), {
    count: '6',
    unit: 'pagos',
    oldest: 'hace 10 días',
    stale: true,
    urgent: false,
  });
  await expectRow(row(page, 'Disputas abiertas'), {
    count: '3',
    unit: 'disputas',
    oldest: 'hace 5 horas',
    stale: false,
    urgent: false,
  });
  await expectRow(row(page, 'Productos en revisión'), {
    count: '4',
    unit: 'productos',
    oldest: 'hace 2 horas',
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
  await expect(links(page).first()).toHaveAccessibleName(
    'Reembolsos con problema, urgente: 2 reembolsos. El más antiguo: hace 3 días, lleva más de 2 días esperando. Abrir en Pagos › Necesita atención › Reembolsos',
  );

  // Lion only on the three area titles: no bar, count or other text (L21, L26).
  const lionInLists = await lists(page)
    .locator('*')
    .evaluateAll(
      (all, lion) =>
        all
          .filter((element) =>
            [element, '::before'].some((pseudo) => {
              const style =
                pseudo === element
                  ? getComputedStyle(element)
                  : getComputedStyle(element, '::before');
              return [style.color, style.backgroundColor].includes(lion);
            }),
          )
          .map((element) => `${element.tagName} ${element.textContent}`),
      LION,
    );
  expect(lionInLists).toEqual(AREAS.map((title) => `H2 ${title}`));
  for (const title of AREAS) {
    await expect(area(page, title).locator('h2 svg')).toHaveCSS(
      'color',
      BLUE_LIGHT,
    );
    await expect(area(page, title).locator('header p')).not.toHaveCSS(
      'color',
      LION,
    );
  }

  // The stale age carries a text-sized clock with an alert mark, on its line (L23).
  const ageIcons = await lists(page)
    .locator('p')
    .filter({ hasText: /^El más antiguo:/ })
    .evaluateAll((lines) =>
      lines.map((line) => {
        const icon = line.querySelector('svg')!;
        const box = icon.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(line.lastChild!);
        const first = range.getClientRects()[0];
        return {
          kind: icon.getAttribute('class'),
          size: Math.round(box.height),
          offset: Math.abs(
            box.top + box.height / 2 - (first.top + first.height / 2),
          ),
        };
      }),
    );
  expect(
    ageIcons.filter(({ kind }) => kind?.includes('clock-alert')),
  ).toHaveLength(3);
  for (const icon of ageIcons) {
    expect(icon.kind).not.toContain('hourglass');
    expect(icon.size).toBe(14);
    expect(icon.offset).toBeLessThanOrEqual(2);
  }

  // Each info button sits right after its label, on the label's last line (L21).
  for (const width of [1440, 1180, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const gap of await infoGaps(page)) {
      expect(gap.sameLine, `${width}: ${gap.name}`).toBe(true);
      expect(gap.gap, `${width}: ${gap.name}`).toBeGreaterThanOrEqual(0);
      expect(gap.gap, `${width}: ${gap.name}`).toBeLessThanOrEqual(8);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // A queue whose source failed says "Sin dato", never 0.
  const cancel = row(page, 'Cancelaciones por revisar');
  await expect(cancel.getByText('Sin dato', { exact: true })).toBeVisible();
  await expect(
    cancel.getByText('No pudimos leer esta lista. Ábrela para revisarla.'),
  ).toBeVisible();
  await expect(cancel.getByText('0', { exact: true })).toHaveCount(0);
  await expect(rowLink(page, 'Cancelaciones por revisar')).toHaveAccessibleName(
    'Cancelaciones por revisar: no se pudo cargar. Abrir en Envíos',
  );

  // Each row leads to the screen where the admin acts; Pagos rows open a tab and chip.
  expect(
    await links(page).evaluateAll((all) =>
      all.map((link) => link.getAttribute('href')),
    ),
  ).toEqual([
    '/payments?tab=action-required&view=refunds',
    '/payments?tab=action-required&view=payouts',
    '/payments?tab=overdue',
    '/payments?tab=ready',
    '/disputes',
    '/verify',
    '/shipments',
    '/shipments',
    '/shipments',
  ]);

  // The explanations stay behind the info buttons (S11, L17).
  await expect(
    lists(page).getByRole('button', { name: /^Qué es / }),
  ).toHaveCount(9);
  await expect(
    lists(page).getByRole('button', { name: /^Qué cubre / }),
  ).toHaveCount(3);
  await expect(page.getByRole('tooltip')).toHaveCount(0);

  // The recent activity is a strip of the latest 4 actions, one card each,
  // without day groups (L22).
  expect(backend.feedQueries.at(-1)?.get('action_type')).toBe(
    'not.in.(DISPUTE_LOCK_RENEWED)',
  );
  expect(backend.feedQueries.at(-1)?.get('limit')).toBe('4');
  await expect(cards(page)).toHaveCount(4);
  await expect(feed(page).getByText('Hoy', { exact: true })).toHaveCount(0);
  await expect(cards(page).nth(0)).toContainText('Ana');
  await expect(cards(page).nth(0)).toContainText(
    'aprobó una publicaciónRTX 3080 Fixture · @vendedor_uno',
  );
  for (const [index, [name, action]] of [
    ['Beto', 'anotó por qué sigue retenido un pago al vendedor'],
    ['Beto', 'resolvió un problema con un reembolso'],
    ['Ana', 'rechazó una publicación'],
  ].entries()) {
    await expect(cards(page).nth(index + 1)).toContainText(name);
    await expect(cards(page).nth(index + 1)).toContainText(action);
  }
  await expect(feed(page).locator('time')).toHaveCount(4);
  // Relative today; "ayer, HH:MM" when the run crosses midnight.
  await expect(feed(page).locator('time').first()).toHaveText(
    /^(hace \d+ minutos|ayer, \d\d:\d\d)$/,
  );
  await expect(feed(page).locator('time').first()).toHaveCSS(
    'font-variant-numeric',
    'tabular-nums',
  );
  await expect(feed(page)).not.toContainText('hizo un cambio en el panel');

  // Secondary text on the cards is blue-text; icons stay blue-light (L20).
  await expect(
    row(page, 'Disputas abiertas').getByText('El más antiguo: hace 5 horas'),
  ).toHaveCSS('color', BLUE_TEXT);
  await expect(feed(page).locator('time').first()).toHaveCSS(
    'color',
    BLUE_TEXT,
  );
  await expect(area(page, 'Dinero').locator('h2 svg')).toHaveCSS(
    'color',
    BLUE_LIGHT,
  );

  // L19, L22: at 1440 and 1920 px the three panels share one row and the
  // activity strip spans the content column below them, its 4 cards side by
  // side. With this busy day (every Dinero row long) the strip starts on the
  // first screen; how far the page scrolls is recorded in the annotations.
  for (const width of [1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await expectWideLayout(page, width);
    const fit = await pageFit(page);
    test.info().annotations.push({
      type: `fit ${width}x900`,
      description: JSON.stringify(fit),
    });
    const top = (await feed(page).boundingBox())!.y;
    expect(top, `${width}: strip top`).toBeLessThan(fit.viewport);
  }

  // With the feed below, an explanation of Dinero's last row stays on top and
  // inside its panel's width.
  await page.setViewportSize({ width: 1440, height: 900 });
  await lists(page)
    .getByRole('button', { name: 'Qué es Pagos listos para liberar' })
    .click();
  await expect(page.getByRole('tooltip')).toBeVisible();
  expect(await tooltipOnTop(page)).toBe(true);
  const tip = (await page.getByRole('tooltip').boundingBox())!;
  const dinero = (await area(page, 'Dinero').boundingBox())!;
  expect(tip.x).toBeGreaterThanOrEqual(dinero.x);
  expect(tip.x + tip.width).toBeLessThanOrEqual(dinero.x + dinero.width);
  await page.keyboard.press('Escape');

  expect(backend.unexpected).toEqual([]);
});

async function expectWideLayout(page: Page, width: number) {
  const boxes = await Promise.all(
    AREAS.map(async (title) => (await area(page, title).boundingBox())!),
  );
  const list = (await lists(page).boundingBox())!;
  for (const [index, box] of boxes.entries()) {
    expect(box.y, `${width}: ${AREAS[index]} top`).toBe(boxes[0].y);
    expect(box.width, `${width}: ${AREAS[index]} width`).toBeCloseTo(
      boxes[0].width,
      0,
    );
    expect(box.width).toBeGreaterThan(list.width / 4);
  }
  expect(boxes[1].x).toBeGreaterThan(boxes[0].x + boxes[0].width);
  expect(boxes[2].x).toBeGreaterThan(boxes[1].x + boxes[1].width);
  const aside = (await feed(page).boundingBox())!;
  expect(aside.y, `${width}: feed below`).toBeGreaterThanOrEqual(
    list.y + list.height,
  );
  expect(aside.x).toBeCloseTo(list.x, 0);
  expect(aside.width).toBeCloseTo(list.width, 0);
  const strip = await Promise.all(
    [0, 1, 2, 3].map(
      async (index) => (await cards(page).nth(index).boundingBox())!,
    ),
  );
  for (const [index, card] of strip.entries()) {
    expect(card.y, `${width}: card ${index} top`).toBe(strip[0].y);
    if (index > 0)
      expect(card.x, `${width}: card ${index} beside`).toBeGreaterThan(
        strip[index - 1].x + strip[index - 1].width,
      );
  }
}

/**
 * Where the activity strip ends against the visible height of the page and
 * how far the scrolling main area overflows, in px.
 */
function pageFit(page: Page) {
  return feed(page).evaluate((aside) => {
    const main = aside.closest('main')!;
    const widths = (selector: string) =>
      [...document.querySelectorAll(selector)].map((element) =>
        Math.round(element.getBoundingClientRect().width),
      );
    return {
      viewport: window.innerHeight,
      stripBottom: Math.round(aside.getBoundingClientRect().bottom),
      overflow: main.scrollHeight - main.clientHeight,
      panels: widths('section[aria-labelledby^="area-"]'),
      cards: widths('aside li'),
    };
  });
}

/** The open explanation is the topmost element at its center and corners. */
function tooltipOnTop(page: Page) {
  return page.getByRole('tooltip').evaluate((element) => {
    const box = element.getBoundingClientRect();
    const points = [
      [box.left + box.width / 2, box.top + box.height / 2],
      [box.left + 4, box.bottom - 4],
      [box.right - 4, box.bottom - 4],
    ];
    return points.every(([x, y]) =>
      element.contains(document.elementFromPoint(x, y)),
    );
  });
}

test('an info button explains its queue or area on hover, focus and click, and never navigates', async ({
  page,
  context,
  baseURL,
}) => {
  const backend = await openHome(page, context, baseURL!, {
    status: 200,
    queues: busyQueues(),
  });
  const hint =
    'Pagos a vendedores que ya pasaron su fecha límite. Revísalos hoy para decidir qué hacer. Si algo lleva más de 2 días esperando, la línea de antigüedad se marca en negrita.';
  const info = lists(page).getByRole('button', {
    name: 'Qué es Pagos vencidos',
  });
  await expect(info).toHaveAccessibleDescription(hint);
  const tip = page.getByRole('tooltip');
  await expect(tip).toHaveCount(0);

  // Hover opens it, leaving closes it.
  await info.hover();
  await expect(tip).toHaveText(hint);
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);

  // Keyboard focus that arrives while the pointer rests on the button keeps
  // it open once the pointer leaves; it closes when focus leaves too.
  await info.hover();
  await info.focus();
  await page.mouse.move(0, 0);
  await expect(tip).toHaveText(hint);
  await info.blur();
  await expect(tip).toHaveCount(0);

  // Keyboard focus opens it, Escape closes it.
  await info.focus();
  await expect(tip).toHaveText(hint);
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await expect(info).toBeFocused();

  // A click opens it without following the row link; the next click closes it.
  await info.click();
  await expect(tip).toHaveText(hint);
  await expect(page).toHaveURL(/\/$/);
  await info.click();
  await expect(tip).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  // Clicking the open explanation, which covers the rows below, stays too.
  await info.click();
  await tip.click();
  await expect(page).toHaveURL(/\/$/);

  // The area title has one too.
  const areaInfo = area(page, 'Dinero').getByRole('button', {
    name: 'Qué cubre Dinero',
  });
  await areaInfo.click();
  await expect(tip).toHaveText(
    'Pagos a vendedores y reembolsos a compradores que esperan una decisión.',
  );
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);

  // A press anywhere outside closes a click-opened explanation: Safari and
  // Firefox on macOS never focus the button, so no blur would close it. A
  // dispatched click opens it the same way, without focus.
  await info.dispatchEvent('click');
  await expect(tip).toHaveText(hint);
  await expect(info).not.toBeFocused();
  await page.getByRole('heading', { name: 'Necesita atención' }).click();
  await expect(tip).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);

  // Opening one explanation closes any other: only one is open at a time.
  await info.click();
  await expect(tip).toHaveText(hint);
  await lists(page)
    .getByRole('button', { name: 'Qué es Disputas abiertas' })
    .hover();
  await expect(tip).toHaveCount(1);
  await expect(tip).toContainText('Un comprador reportó un problema');
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);

  // The row itself still opens its screen.
  await rowLink(page, 'Pagos vencidos').click();
  await expect(page).toHaveURL(/\/payments\?tab=overdue$/);
  expect(
    backend.unexpected.every((call) =>
      call.endsWith('/functions/v1/get-connect-payout-release-queue'),
    ),
  ).toBe(true);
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
  await rowLink(page, 'Pagos vencidos').click();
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
for (const { label, query, chip, other } of [
  {
    label: 'Reembolsos con problema',
    query: 'tab=action-required&view=refunds',
    chip: 'Reembolsos',
    other: 'Dispersiones',
  },
  {
    label: 'Pagos con error o detenidos',
    query: 'tab=action-required&view=payouts',
    chip: 'Dispersiones',
    other: 'Reembolsos',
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
    await rowLink(page, label).click();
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

test('a failed request offers a retry, shows "Sin dato" in every slot, and keeps the feed', async ({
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
  await expect(links(page)).toHaveCount(9);
  // Nine rows and three panel headers.
  await expect(lists(page).getByText('Sin dato', { exact: true })).toHaveCount(
    12,
  );
  await expect(lists(page).getByText('0', { exact: true })).toHaveCount(0);
  await expect(
    page.getByText(/^No se pudo actualizar · último intento a las \d\d:\d\d$/),
  ).toBeVisible();
  await expect(feed(page).locator('time')).toHaveCount(4);
  // The retry is the page's single primary action, in lion.
  await expect(
    alert.getByRole('button', { name: 'Intentar de nuevo' }),
  ).toHaveCSS('background-color', LION);

  backend.counts = { status: 200, queues: busyQueues() };
  const readsBefore = backend.countReads;
  await alert.getByRole('button', { name: 'Intentar de nuevo' }).click();
  await expect(alert).toBeHidden();
  await expect(links(page)).toHaveCount(9);
  await expect(
    row(page, 'Disputas abiertas').getByText('3', { exact: true }),
  ).toBeVisible();
  expect(backend.countReads).toBeGreaterThan(readsBefore);
  expect(backend.unexpected).toEqual([]);
});

test('with nothing pending every panel says Al día and the page says so once', async ({
  page,
  context,
  baseURL,
}) => {
  const backend = await openHome(page, context, baseURL!, {
    status: 200,
    queues: clearQueues(),
  });
  await expect(page.getByRole('status')).toHaveText(
    'Todo al día. No hay nada pendiente.',
  );
  for (const title of AREAS)
    await expect(
      area(page, title).getByText('Al día', { exact: true }),
    ).toBeVisible();
  await expect(links(page)).toHaveCount(9);
  await expect(
    lists(page).getByText('Sin pendientes', { exact: true }),
  ).toHaveCount(9);
  await expect(page.getByText('Urgente', { exact: true })).toHaveCount(0);
  expect(backend.unexpected).toEqual([]);
});

test('at 320 px a panel status that does not fit beside its title moves below it', async ({
  page,
  context,
  baseURL,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const backend = await openHome(page, context, baseURL!, {
    status: 200,
    queues: busyQueues(),
  });
  await expect(links(page)).toHaveCount(9);
  for (const title of AREAS) {
    const header = area(page, title).locator('header');
    const layout = await header.evaluate((element) => {
      const rect = (node: Element) => node.getBoundingClientRect();
      const box = rect(element);
      const style = getComputedStyle(element);
      const inner = {
        left: box.left + parseFloat(style.paddingLeft),
        right: box.right - parseFloat(style.paddingRight),
      };
      const heading = rect(element.querySelector('h2')!);
      const button = rect(element.querySelector('button')!);
      const status = rect(element.querySelector('p')!);
      const overlaps = (a: DOMRect, b: DOMRect) =>
        a.left < b.right &&
        b.left < a.right &&
        a.top < b.bottom &&
        b.top < a.bottom;
      const middle = button.top + button.height / 2;
      return {
        titleInside: heading.right <= inner.right + 0.5,
        buttonInside: button.right <= inner.right + 0.5,
        statusInside:
          status.left >= inner.left - 0.5 && status.right <= inner.right + 0.5,
        clear: !overlaps(heading, status) && !overlaps(button, status),
        buttonOnTitleLine: middle > heading.top && middle < heading.bottom,
      };
    });
    expect(layout, title).toEqual({
      titleInside: true,
      buttonInside: true,
      statusInside: true,
      clear: true,
      buttonOnTitleLine: true,
    });
  }
  expect(backend.unexpected).toEqual([]);
});

test('at 390 px the panels stack and the activity cards stay below them in one column', async ({
  page,
  context,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const backend = await openHome(page, context, baseURL!, {
    status: 200,
    queues: busyQueues(),
  });
  await expect(links(page)).toHaveCount(9);
  await expect(feed(page).locator('time')).toHaveCount(4);
  const boxes = await Promise.all(
    AREAS.map(async (title) => (await area(page, title).boundingBox())!),
  );
  expect(boxes[1].y).toBeGreaterThanOrEqual(boxes[0].y + boxes[0].height);
  expect(boxes[2].y).toBeGreaterThanOrEqual(boxes[1].y + boxes[1].height);
  const list = (await lists(page).boundingBox())!;
  const aside = (await feed(page).boundingBox())!;
  expect(aside.y).toBeGreaterThanOrEqual(list.y + list.height);
  expect(aside.x).toBeLessThan(list.x + list.width);
  const first = (await cards(page).nth(0).boundingBox())!;
  const second = (await cards(page).nth(1).boundingBox())!;
  expect(second.x).toBe(first.x);
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  test.info().annotations.push({
    type: 'fit 390x844',
    description: JSON.stringify(await pageFit(page)),
  });
  // An open explanation stays inside the screen; nothing scrolls sideways.
  await lists(page)
    .getByRole('button', {
      name: 'Qué es Paquetes que se movieron después de cancelar',
    })
    .click();
  await expect(page.getByRole('tooltip')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const tip = (await page.getByRole('tooltip').boundingBox())!;
  const envios = (await area(page, 'Envíos').boundingBox())!;
  expect(tip.x).toBeGreaterThanOrEqual(envios.x);
  expect(tip.x + tip.width).toBeLessThanOrEqual(envios.x + envios.width);
  await page.keyboard.press('Escape');

  // The explanation of Dinero's last row opens over the Confianza panel below
  // it, and stays on top of it (and of the feed below the last panel).
  for (const label of [
    'Pagos listos para liberar',
    'Paquetes que se movieron después de cancelar',
  ]) {
    await lists(page)
      .getByRole('button', { name: `Qué es ${label}` })
      .click();
    const open = page.getByRole('tooltip');
    await expect(open).toBeVisible();
    await open.scrollIntoViewIfNeeded();
    expect(await tooltipOnTop(page), label).toBe(true);
    await page.keyboard.press('Escape');
  }
  // One column: Dinero is as wide as Envíos.
  const dinero = (await area(page, 'Dinero').boundingBox())!;
  expect(dinero.width).toBe(envios.width);
  expect(backend.unexpected).toEqual([]);
});
