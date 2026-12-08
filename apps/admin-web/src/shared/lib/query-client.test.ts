import { beforeEach, expect, it, mock } from 'bun:test';

const captureError = mock<
  (error: unknown, options?: { fingerprint?: string[] }) => string | null
>(() => 'evt-1');
// bun shares module mocks across test files: keep every real export.
const sentry = await import('@/shared/lib/sentry');
mock.module('@/shared/lib/sentry', () => ({ ...sentry, captureError }));

const { queryClient } = await import('./query-client');
const { wasReported } = await import('./query-error-reporting');

const rpcError = (code: string) => ({
  code,
  message: 'm',
  details: 'Key (email)=(ana@example.com)',
  hint: '',
});

beforeEach(() => {
  captureError.mockClear();
  queryClient.clear();
});

it('reports a failing query through the QueryCache with its key name', async () => {
  const error = rpcError('42501');
  await queryClient
    .fetchQuery({
      queryKey: ['admin-product-counts'],
      queryFn: () => Promise.reject(error),
      retry: false,
    })
    .catch(() => undefined);
  expect(captureError).toHaveBeenCalledTimes(1);
  const [sent, options] = captureError.mock.calls[0];
  expect((sent as Error).message).toBe('RPC 42501 in admin-product-counts');
  expect(options).toEqual({
    fingerprint: ['rpc', '42501', 'admin-product-counts'],
  });
  expect(wasReported(error)).toBe(true);
});

it('reports a failing mutation through the MutationCache with its key name', async () => {
  const error = rpcError('XX000');
  const mutation = queryClient.getMutationCache().build(queryClient, {
    mutationKey: ['restore-product'],
    mutationFn: () => Promise.reject(error),
  });
  await mutation.execute(undefined).catch(() => undefined);
  expect(captureError).toHaveBeenCalledTimes(1);
  expect(captureError.mock.calls[0][1]).toEqual({
    fingerprint: ['rpc', 'XX000', 'restore-product'],
  });
  expect(wasReported(error)).toBe(true);
});

it('does not report or mark a domain error', async () => {
  const error = rpcError('P0001');
  await queryClient
    .fetchQuery({
      queryKey: ['users'],
      queryFn: () => Promise.reject(error),
      retry: false,
    })
    .catch(() => undefined);
  expect(captureError).not.toHaveBeenCalled();
  expect(wasReported(error)).toBe(false);
});
