import { expect, it, mock } from 'bun:test';

// Keep query mocks out of the shared Bun module cache.
if (process.env.AUDIT_LOGS_HOOK_CHILD !== '1') {
  it('checks the audit logs hook in an isolated process', () => {
    const result = Bun.spawnSync({
      cmd: [process.execPath, 'test', import.meta.filename],
      env: { ...process.env, AUDIT_LOGS_HOOK_CHILD: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const output = new TextDecoder().decode(result.stderr);
    console.info(output);
    expect(result.exitCode, output).toBe(0);
  });
} else {
  type QueryOptions = { queryFn: () => Promise<unknown> };
  let options: QueryOptions | undefined;
  const calls: [string, ...unknown[]][] = [];

  const builder: Record<string, (...args: unknown[]) => unknown> = {};
  for (const name of ['select', 'not', 'order', 'limit']) {
    builder[name] = (...args: unknown[]) => {
      calls.push([name, ...args]);
      return name === 'limit'
        ? Promise.resolve({ data: [], error: null })
        : builder;
    };
  }

  mock.module('@tanstack/react-query', () => ({
    useQuery: (next: QueryOptions) => {
      options = next;
      return {};
    },
  }));
  mock.module('@/shared/lib/supabase', () => ({
    supabase: {
      from: (table: string) => {
        calls.push(['from', table]);
        return builder;
      },
    },
  }));
  const { useAuditLogs } = await import('./use-audit-logs');

  it('leaves dispute lock renewals out before taking the latest 20', async () => {
    useAuditLogs();
    expect(await options?.queryFn()).toEqual([]);
    const names = calls.map(([name]) => name);
    expect(names.indexOf('not')).toBeGreaterThan(-1);
    expect(names.indexOf('not')).toBeLessThan(names.indexOf('limit'));
    expect(calls.find(([name]) => name === 'not')).toEqual([
      'not',
      'action_type',
      'in',
      '(DISPUTE_LOCK_RENEWED)',
    ]);
    expect(calls.find(([name]) => name === 'limit')).toEqual(['limit', 20]);
  });
}
