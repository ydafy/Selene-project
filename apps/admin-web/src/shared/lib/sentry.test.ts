import { describe, expect, it, mock } from 'bun:test';
import {
  createSentryReporting,
  filterEvent,
  scrubBreadcrumb,
  stripPersonalData,
  type FilterableEvent,
  type SentrySdk,
} from './sentry';
import { markReported } from './query-error-reporting';

const DSN = 'https://public@o0.ingest.sentry.io/1';

const fakeSdk = (eventId = 'evt-1') => {
  const init = mock<SentrySdk['init']>(() => undefined);
  const captureException = mock<SentrySdk['captureException']>(() => eventId);
  return {
    sdk: { init, captureException } satisfies SentrySdk,
    init,
    captureException,
  };
};

describe('createSentryReporting().init', () => {
  it.each(['staging', 'production'])(
    'reports in %s with a DSN',
    (environment) => {
      const { sdk, init } = fakeSdk();
      expect(createSentryReporting(sdk).init({ dsn: DSN, environment })).toBe(
        true,
      );
      expect(init).toHaveBeenCalledTimes(1);
      const options = init.mock.calls[0][0];
      expect(options).toMatchObject({
        dsn: DSN,
        environment,
        sendDefaultPii: false,
      });
      expect(options.beforeSend).toBe(filterEvent);
      expect(options.beforeBreadcrumb).toBe(scrubBreadcrumb);
    },
  );

  it.each([undefined, '', 'development', 'Staging', 'production ', 'preview'])(
    'never reports with environment %p',
    (environment) => {
      const { sdk, init } = fakeSdk();
      expect(createSentryReporting(sdk).init({ dsn: DSN, environment })).toBe(
        false,
      );
      expect(init).not.toHaveBeenCalled();
    },
  );

  it('never reports without a DSN', () => {
    const { sdk, init } = fakeSdk();
    expect(
      createSentryReporting(sdk).init({ dsn: '', environment: 'staging' }),
    ).toBe(false);
    expect(init).not.toHaveBeenCalled();
  });

  it('initializes once', () => {
    const { sdk, init } = fakeSdk();
    const reporting = createSentryReporting(sdk);
    reporting.init({ dsn: DSN, environment: 'staging' });
    expect(reporting.init({ dsn: DSN, environment: 'staging' })).toBe(true);
    expect(init).toHaveBeenCalledTimes(1);
  });

  it('never throws when the SDK fails to initialize', () => {
    const { sdk, init, captureException } = fakeSdk();
    init.mockImplementation(() => {
      throw new Error('boom');
    });
    const reporting = createSentryReporting(sdk);
    expect(reporting.init({ dsn: DSN, environment: 'staging' })).toBe(false);
    expect(reporting.captureError(new Error('x'))).toBeNull();
    expect(captureException).not.toHaveBeenCalled();
  });
});

describe('createSentryReporting().captureError', () => {
  it('returns null and sends nothing when reporting is off', () => {
    const { sdk, captureException } = fakeSdk();
    expect(createSentryReporting(sdk).captureError(new Error('x'))).toBeNull();
    expect(captureException).not.toHaveBeenCalled();
  });

  it('returns the event id and passes the fingerprint', () => {
    const { sdk, captureException } = fakeSdk('evt-42');
    const reporting = createSentryReporting(sdk);
    reporting.init({ dsn: DSN, environment: 'production' });
    const error = new Error('x');
    expect(
      reporting.captureError(error, { fingerprint: ['rpc', '42501'] }),
    ).toBe('evt-42');
    expect(captureException).toHaveBeenCalledWith(error, {
      fingerprint: ['rpc', '42501'],
    });
  });

  it('returns null when the SDK throws', () => {
    const { sdk, captureException } = fakeSdk();
    captureException.mockImplementation(() => {
      throw new Error('boom');
    });
    const reporting = createSentryReporting(sdk);
    reporting.init({ dsn: DSN, environment: 'staging' });
    expect(reporting.captureError(new Error('x'))).toBeNull();
  });
});

describe('stripPersonalData', () => {
  it('drops the user and the request, which carries the page URL and its query', () => {
    const event: { message: string; user?: unknown; request?: unknown } = {
      message: 'boom',
      user: { email: 'ana@example.com', ip_address: '1.2.3.4' },
      request: { url: 'https://admin.example/users?q=ana@example.com' },
    };
    const sent = stripPersonalData(event);
    expect(sent).toEqual({ message: 'boom' });
    expect(JSON.stringify(sent)).not.toContain('ana@example.com');
  });
});

/** An event as the SDK builds it for an unhandled promise rejection of a plain object. */
const rejectionEvent = (): FilterableEvent => ({
  exception: {
    values: [
      {
        type: 'UnhandledRejection',
        value:
          'Object captured as promise rejection with keys: code, details, hint, message',
        mechanism: {
          type: 'auto.browser.global_handlers.onunhandledrejection',
        },
      },
    ],
  },
  extra: {
    __serialized__: { details: 'Key (email)=(ana@example.com)' },
  },
  user: { email: 'ana@example.com' },
});

const rpcRejection = (code: string) => ({
  code,
  message: 'm',
  details: 'Key (email)=(ana@example.com)',
  hint: '',
});

describe('filterEvent', () => {
  it('drops the serialized payload of a non-Error exception', () => {
    const event: FilterableEvent = {
      exception: { values: [{ type: 'Error', value: 'x' }] },
      extra: { __serialized__: { details: 'ana@example.com' }, other: 1 },
    };
    const sent = filterEvent(event, {});
    expect(sent).not.toBeNull();
    expect(JSON.stringify(sent)).not.toContain('ana@example.com');
    expect(sent?.extra).toBeUndefined();
  });

  it('drops an unhandled rejection the query rule does not report', () => {
    expect(
      filterEvent(rejectionEvent(), {
        originalException: rpcRejection('P0001'),
      }),
    ).toBeNull();
    expect(
      filterEvent(rejectionEvent(), {
        originalException: new Error('La cola cambió'),
      }),
    ).toBeNull();
  });

  it('sends a reported RPC rejection as an RpcError with its code only', () => {
    const sent = filterEvent(rejectionEvent(), {
      originalException: rpcRejection('42501'),
    });
    expect(sent?.exception?.values?.[0]).toMatchObject({
      type: 'RpcError',
      value: 'RPC 42501',
    });
    expect(sent?.fingerprint).toEqual(['rpc', '42501']);
    expect(JSON.stringify(sent)).not.toContain('ana@example.com');
  });

  it('keeps an unhandled rejection that is a programming error', () => {
    const sent = filterEvent(rejectionEvent(), {
      originalException: new TypeError('x is undefined'),
    });
    expect(sent).not.toBeNull();
    expect(sent?.user).toBeUndefined();
  });

  it('keeps errors from other mechanisms, such as window.onerror', () => {
    const event = {
      exception: {
        values: [
          {
            type: 'Error',
            value: 'boom',
            mechanism: { type: 'auto.browser.global_handlers.onerror' },
          },
        ],
      },
    };
    expect(filterEvent(event, { originalException: new Error('boom') })).toBe(
      event,
    );
  });
});

describe('filterEvent, review advisories', () => {
  it('masks uuids and long digit runs, such as a phone, in exception values', () => {
    const event: FilterableEvent = {
      exception: {
        values: [
          {
            type: 'Error',
            value:
              'Cliente 0f8fad5b-d9cb-469f-a165-70867728950e, teléfono 5512345678, fila 42',
          },
        ],
      },
    };
    expect(filterEvent(event, {})?.exception?.values?.[0].value).toBe(
      'Cliente [id], teléfono [number], fila 42',
    );
  });

  it('drops every extra, such as the listener arguments the SDK copies on a wrapped handler', () => {
    const event: FilterableEvent = {
      exception: { values: [{ type: 'Error', value: 'x' }] },
      extra: {
        arguments: [
          { target: 'button[aria-label="Ver detalle de Ana Pérez"]' },
        ],
      },
    };
    const sent = filterEvent(event, {});
    expect(sent?.extra).toBeUndefined();
    expect(JSON.stringify(sent)).not.toContain('Ana Pérez');
  });

  it('drops a rejection the React Query onError already reported', () => {
    const original = rpcRejection('42501');
    markReported(original);
    expect(
      filterEvent(rejectionEvent(), { originalException: original }),
    ).toBeNull();
  });

  it('finds the rejection mechanism on any exception value (linked causes come first)', () => {
    const event: FilterableEvent = {
      exception: {
        values: [
          { type: 'Error', value: 'cause', mechanism: { type: 'chained' } },
          {
            type: 'UnhandledRejection',
            value: 'x',
            mechanism: {
              type: 'auto.browser.global_handlers.onunhandledrejection',
            },
          },
        ],
      },
    };
    expect(
      filterEvent(event, { originalException: rpcRejection('P0001') }),
    ).toBeNull();
  });

  it('masks emails in exception values and the message of any event', () => {
    const event: FilterableEvent = {
      message: 'login failed for ana.perez+1@example.com.mx',
      exception: {
        values: [
          {
            type: 'Error',
            value: 'duplicate key (email)=(ana@example.com)',
            mechanism: { type: 'generic' },
          },
        ],
      },
    };
    const sent = filterEvent(event, {});
    expect(sent?.exception?.values?.[0].value).toBe(
      'duplicate key (email)=([email])',
    );
    expect(sent?.message).toBe('login failed for [email]');
  });
});

describe('scrubBreadcrumb', () => {
  it('replaces uuids in navigation paths with :id', () => {
    expect(
      scrubBreadcrumb({
        category: 'navigation',
        data: {
          from: '/users',
          to: '/users/0f8fad5b-d9cb-469f-a165-70867728950e?tab=x',
        },
      }),
    ).toEqual({
      category: 'navigation',
      data: { from: '/users', to: '/users/:id' },
    });
  });

  it('cuts Storage URLs after the bucket, dropping the object path with its user id', () => {
    expect(
      scrubBreadcrumb({
        category: 'fetch',
        data: {
          url: 'https://x.supabase.co/storage/v1/object/sign/evidence/0f8fad5b-d9cb-469f-a165-70867728950e/order-1/photo.jpg',
        },
      }),
    ).toEqual({
      category: 'fetch',
      data: { url: 'https://x.supabase.co/storage/v1/object/sign/evidence' },
    });
  });

  it('drops console breadcrumbs', () => {
    expect(
      scrubBreadcrumb({
        category: 'console',
        message: 'refund 125000 for ana@example.com',
      }),
    ).toBeNull();
  });

  it.each(['fetch', 'xhr'])(
    'cuts the query and fragment from %s URLs',
    (category) => {
      const url =
        'https://x.supabase.co/rest/v1/profiles?email=eq.ana@example.com&amount=eq.125000#top';
      expect(
        scrubBreadcrumb({
          category,
          data: { url, method: 'GET', status_code: 200 },
        }),
      ).toEqual({
        category,
        data: {
          url: 'https://x.supabase.co/rest/v1/profiles',
          method: 'GET',
          status_code: 200,
        },
      });
    },
  );

  it('cuts the query and fragment from navigation from and to', () => {
    expect(
      scrubBreadcrumb({
        category: 'navigation',
        data: {
          from: '/users?q=ana@example.com',
          to: '/payments?amount=125000#x',
        },
      }),
    ).toEqual({
      category: 'navigation',
      data: { from: '/users', to: '/payments' },
    });
  });

  it.each(['ui.click', 'ui.input'])(
    'drops the message of %s breadcrumbs, which copies element labels such as a seller name',
    (category) => {
      const sent: { category?: string; message?: string } | null =
        scrubBreadcrumb({
          category,
          message: 'button[aria-label="Ver detalle de Ana Pérez"]',
        });
      expect(sent).toEqual({ category });
    },
  );

  it('keeps other breadcrumbs unchanged', () => {
    const sentry = { category: 'sentry.event', message: 'evt-1' };
    expect(scrubBreadcrumb(sentry)).toBe(sentry);
  });
});
