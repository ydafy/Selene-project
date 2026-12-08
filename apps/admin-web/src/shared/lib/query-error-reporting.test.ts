import { describe, expect, it, mock } from 'bun:test';
import { classifyQueryError, reportQueryError } from './query-error-reporting';

/** The shape supabase-js returns (and hooks throw) for a failed RPC or table query. */
const rpcError = (code: string, details = 'Key (email)=(ana@example.com)') => ({
  message: `rpc failed ${code}`,
  details,
  hint: '',
  code,
});

describe('classifyQueryError', () => {
  it.each([
    '42501', // permission denied: a missing grant
    '42883', // function does not exist: schema drift
    '42P01', // table does not exist
    '42703', // column does not exist
    'PGRST202', // function not in the schema cache
    'PGRST000', // PostgREST cannot reach the database
    'PGRSTX00', // PostgREST internal error
    '09000', // triggered action exception
    'PGRST111', // invalid response header set by the database
    'PGRST112', // invalid status code set by the database
    'PGRST121', // the database answered a raw media type PostgREST cannot parse
    'PGRST300', // the server has no JWT secret
    'XX000', // Postgres internal error
    '57014', // statement timeout
    '53300', // too many connections
    '40P01', // deadlock
    'P0002', // no_data_found raised by plpgsql
  ])('reports RPC code %s with a code-only fingerprint', (code) => {
    expect(classifyQueryError(rpcError(code))).toEqual({ code });
  });

  it.each([
    'P0001', // our domain errors (raise exception 'CODE')
    '22023', // invalid parameter
    '22P02', // invalid text representation
    '23505', // unique violation
    '23503', // foreign key violation
    '28000', // invalid authorization
    'PGRST116', // no rows for .single()
    'PGRST301', // expired JWT
    '', // network failure: supabase-js returns an empty code
  ])('does not report RPC code %p', (code) => {
    expect(classifyQueryError(rpcError(code))).toBeNull();
  });

  it.each([
    new TypeError('x is undefined'),
    new RangeError('bad'),
    new ReferenceError('y'),
  ])('reports programming errors (%p)', (error) => {
    expect(classifyQueryError(error)).toEqual({ code: null });
  });

  it.each([
    new Error('La cola cambió; revisa las condiciones actuales.'),
    new Error('CONNECT_PAYOUT_RELEASE_QUEUE_FAILED'),
    Object.assign(new Error('Edge failed'), {
      name: 'EdgeFunctionError',
      code: 'X',
    }),
    new TypeError('Failed to fetch'),
    new TypeError('NetworkError when attempting to fetch resource.'),
    new TypeError('Load failed'),
    'a string',
    null,
  ])(
    'does not report domain, Edge Function or network errors (%p)',
    (error) => {
      expect(classifyQueryError(error)).toBeNull();
    },
  );
});

it('does not treat an object without details and hint as an RPC error', () => {
  expect(classifyQueryError({ code: '42501', message: 'x' })).toBeNull();
});

describe('reportQueryError', () => {
  it('sends an RPC error with its code and key only, never its message or details', () => {
    const capture =
      mock<(error: unknown, options?: { fingerprint?: string[] }) => unknown>();
    reportQueryError(
      rpcError('42501'),
      ['admin-product-counts', 'ana@example.com'],
      capture,
    );
    expect(capture).toHaveBeenCalledTimes(1);
    const [sent, options] = capture.mock.calls[0];
    expect(sent).toBeInstanceOf(Error);
    expect((sent as Error).name).toBe('RpcError');
    expect((sent as Error).message).toBe('RPC 42501 in admin-product-counts');
    expect(options).toEqual({
      fingerprint: ['rpc', '42501', 'admin-product-counts'],
    });
    expect(JSON.stringify({ sent: String(sent), options })).not.toContain(
      'ana@example.com',
    );
  });

  it('leaves the key out when it is not a plain name', () => {
    const capture =
      mock<(error: unknown, options?: { fingerprint?: string[] }) => unknown>();
    reportQueryError(rpcError('XX000'), ['ana@example.com'], capture);
    reportQueryError(rpcError('XX000'), undefined, capture);
    for (const [sent, options] of capture.mock.calls) {
      expect((sent as Error).message).toBe('RPC XX000');
      expect(options).toEqual({ fingerprint: ['rpc', 'XX000'] });
    }
  });

  it('sends a programming error as is, grouped by its stack', () => {
    const capture =
      mock<(error: unknown, options?: { fingerprint?: string[] }) => unknown>();
    const error = new TypeError('x is undefined');
    reportQueryError(error, ['users'], capture);
    expect(capture).toHaveBeenCalledWith(error);
  });

  it('sends nothing for errors it does not report', () => {
    const capture =
      mock<(error: unknown, options?: { fingerprint?: string[] }) => unknown>();
    reportQueryError(rpcError('P0001'), ['users'], capture);
    reportQueryError(new Error('domain'), ['users'], capture);
    expect(capture).not.toHaveBeenCalled();
  });
});
