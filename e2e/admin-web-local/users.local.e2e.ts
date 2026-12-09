// Admin Usuarios list against the LOCAL Supabase stack (odd/tasks/admin-users-hardening.md
// S3, S9, S11): real login, the real admin_user_directory_view read through PostgREST.
// The search must match `_`, `%` and the PostgREST reserved characters literally, and
// "Más ventas" must sort by sold_count without an error. No Edge Function involved.
//
//   supabase start
//   bun run test:e2e:local
//
// Expects the seeded local database (`supabase db reset`). Each run creates four users
// whose usernames differ only where a LIKE wildcard would match (`a_b` vs `axb`,
// `50%off` vs `50xoff`), so a search that leaves `_` or `%` unescaped lists both.
// afterAll deletes the users.

import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { expect, test, type Page, type Response } from '@playwright/test';
import { readLocalStack } from './local-stack';

const stack = readLocalStack();
const db = createClient(stack.apiUrl, stack.secretKey, {
  auth: { persistSession: false },
});

const run = randomUUID().slice(0, 8);
const underscoreName = `a_b${run}`;
const underscoreTwin = `axb${run}`;
const percentName = `50%off${run}`;
const percentTwin = `50xoff${run}`;
const reservedSearch = 'a,b(x).y:z';

const userIds: string[] = [];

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

// The email holds no part of the username, so only the username can match a search.
async function createUser(username: string, index: number): Promise<void> {
  const { user } = await ok(
    db.auth.admin.createUser({
      email: `e2e.users.${index}.${run}@example.invalid`,
      password: randomUUID(),
      email_confirm: true,
      user_metadata: { username },
    }),
    `user ${username}`,
  );
  userIds.push(user.id);
}

test.beforeAll(async () => {
  const names = [underscoreName, underscoreTwin, percentName, percentTwin];
  for (const [index, name] of names.entries()) await createUser(name, index);
});

test.afterAll(async () => {
  for (const id of userIds)
    await ok(db.auth.admin.deleteUser(id), `delete user ${id}`);
});

const isDirectoryRead = (response: Response) =>
  new URL(response.url()).pathname === '/rest/v1/admin_user_directory_view';

async function openUsers(page: Page) {
  await page.goto('/login');
  await page.getByRole('textbox').first().fill('admin@selene.local');
  await page.locator('input[type="password"]').fill('password123');
  await page
    .getByRole('button', { name: 'Entrar al Sistema', exact: true })
    .click();
  await expect(page).not.toHaveURL(/\/login/);
  const firstRead = page.waitForResponse(isDirectoryRead);
  await page.goto('/users');
  expect((await firstRead).status()).toBe(200);
  await expect(
    page.getByRole('heading', { name: 'Comunidad Selene', level: 1 }),
  ).toBeVisible();
}

// Types the search and returns the directory response whose filter holds `marker`
// (the escaped filter no longer holds `_` or `%` as typed).
async function search(
  page: Page,
  text: string,
  marker = text,
): Promise<Response> {
  const read = page.waitForResponse(
    (response) =>
      isDirectoryRead(response) &&
      (new URL(response.url()).searchParams.get('or') ?? '').includes(marker),
  );
  await page.getByPlaceholder('Buscar por nombre, email o ID...').fill(text);
  return read;
}

const cards = (page: Page) => page.getByRole('heading', { level: 4 });
const errorState = (page: Page) =>
  page.getByRole('heading', { name: 'Error de Conexión' });

test('the user search matches `_` literally against the local stack', async ({
  page,
}) => {
  await openUsers(page);
  const response = await search(page, underscoreName, run);
  expect(response.status()).toBe(200);
  await expect(cards(page)).toHaveText([`@${underscoreName}`]);
  await expect(errorState(page)).toHaveCount(0);
});

test('the user search matches `%` literally against the local stack', async ({
  page,
}) => {
  await openUsers(page);
  const response = await search(page, percentName, run);
  expect(response.status()).toBe(200);
  await expect(cards(page)).toHaveText([`@${percentName}`]);
  await expect(errorState(page)).toHaveCount(0);
});

test('a search with PostgREST reserved characters returns an empty list, not an error', async ({
  page,
}) => {
  await openUsers(page);
  const response = await search(page, reservedSearch);
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual([]);
  await expect(
    page.getByText('No se encontraron usuarios que coincidan con tu búsqueda.'),
  ).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  await expect(errorState(page)).toHaveCount(0);
});

test('"Más ventas" loads the list sorted by sold_count', async ({ page }) => {
  await openUsers(page);
  const read = page.waitForResponse(
    (response) =>
      isDirectoryRead(response) &&
      (new URL(response.url()).searchParams.get('order') ?? '').startsWith(
        'sold_count.desc',
      ),
  );
  await page.getByRole('combobox').selectOption({ label: 'Más ventas' });
  const response = await read;
  expect(response.status()).toBe(200);
  const rows = (await response.json()) as { sold_count: number | null }[];
  expect(rows.length).toBeGreaterThan(0);
  const sold = rows.map((row) => row.sold_count);
  expect(sold.every((count) => typeof count === 'number')).toBe(true);
  expect(sold).toEqual([...sold].sort((a, b) => b! - a!));
  await expect(cards(page).first()).toBeVisible();
  await expect(errorState(page)).toHaveCount(0);
});
