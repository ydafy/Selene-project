import { expect, it, mock } from 'bun:test';
import type { AdminUser } from '@selene/types';

// The card renders UserAvatar, which builds the Supabase client: mock it in a
// child process so the mock stays out of the shared Bun module cache.
if (process.env.USER_CARD_CHILD !== '1') {
  it('checks the user card in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, USER_CARD_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = new TextDecoder().decode(result.stderr);
    console.info(output);
    expect(result.exitCode, output).toBe(0);
  });
} else {
  mock.module('@/shared/lib/supabase', () => ({ supabase: {} }));
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { UserCard } = await import('./user-card');

  const seller: AdminUser = {
    id: 'user-1',
    username: 'vendedora',
    email: 'vendedora@test.local',
    role: 'user',
    status: 'active',
    avatar_url: null,
    available_balance: null,
    pending_balance: null,
    sold_count: null,
    verified_count: null,
    processed_count: null,
    total_listings: null,
    phone_number: null,
    last_sign_in_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
    is_verified_seller: false,
  };

  const render = (counts: Partial<AdminUser>) =>
    renderToStaticMarkup(
      <UserCard user={{ ...seller, ...counts }} onClick={() => undefined} />,
    );

  it('ranks a seller from the sold, verified and processed counts of the directory', () => {
    const html = render({
      sold_count: 12,
      verified_count: 9,
      processed_count: 10,
    });
    expect(html).toContain('Elite');
    expect(html).not.toContain('Novato');
  });

  it('flags a seller whose verified ratio is under the quality floor', () => {
    const html = render({
      sold_count: 5,
      verified_count: 1,
      processed_count: 4,
    });
    expect(html).toContain('En Observación');
  });

  it('shows the first rank when the counts are null', () => {
    expect(render({})).toContain('Novato');
  });
}
