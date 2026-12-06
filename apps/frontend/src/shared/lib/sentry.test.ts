import { beforeEach, describe, expect, it, mock } from 'bun:test';

// The SDK entry point loads React Native, which Bun cannot run; tests pass a fake SDK.
mock.module('@sentry/react-native', () => ({
  init: () => undefined,
  captureException: () => '',
  wrap: (component: unknown) => component,
}));

const {
  createSentryReporting,
  dropConsoleBreadcrumbs,
  scrubBreadcrumb,
  stripPersonalData,
} = await import('./sentry');

type InitOptions = {
  dsn?: string;
  environment?: string;
  sendDefaultPii?: boolean;
  beforeSend?: unknown;
  beforeBreadcrumb?: unknown;
};

const DSN = 'https://public@o1.ingest.sentry.io/2';

const fakeSdk = () => {
  const inits: InitOptions[] = [];
  const captured: unknown[] = [];
  const sdk = {
    init: mock((options: InitOptions) => {
      inits.push(options);
    }),
    captureException: mock((error: unknown) => {
      captured.push(error);
      return 'event-id-1';
    }),
  };
  return { sdk, inits, captured };
};

describe('Sentry gating (docs/observability.md: only staging and production report)', () => {
  let fake: ReturnType<typeof fakeSdk>;
  beforeEach(() => {
    fake = fakeSdk();
  });

  for (const environment of ['staging', 'production']) {
    it(`initializes for ${environment} with a DSN, without personal data`, () => {
      const reporting = createSentryReporting(fake.sdk);

      expect(reporting.init({ dsn: DSN, environment })).toBe(true);

      expect(fake.inits).toHaveLength(1);
      expect(fake.inits[0]).toMatchObject({
        dsn: DSN,
        environment,
        sendDefaultPii: false,
        beforeSend: stripPersonalData,
        beforeBreadcrumb: scrubBreadcrumb,
      });
    });
  }

  for (const environment of [
    undefined,
    '',
    'development',
    'local',
    'Staging',
    'production ',
  ]) {
    it(`does not initialize for environment ${JSON.stringify(environment)}`, () => {
      const reporting = createSentryReporting(fake.sdk);

      expect(reporting.init({ dsn: DSN, environment })).toBe(false);
      expect(fake.inits).toHaveLength(0);
    });
  }

  for (const dsn of [undefined, '']) {
    it(`does not initialize without a DSN (${JSON.stringify(dsn)})`, () => {
      const reporting = createSentryReporting(fake.sdk);

      expect(reporting.init({ dsn, environment: 'production' })).toBe(false);
      expect(fake.inits).toHaveLength(0);
    });
  }

  it('initializes only once', () => {
    const reporting = createSentryReporting(fake.sdk);

    reporting.init({ dsn: DSN, environment: 'staging' });
    reporting.init({ dsn: DSN, environment: 'staging' });

    expect(fake.inits).toHaveLength(1);
  });

  it('never throws when the SDK fails to initialize, and stays off', () => {
    const sdk = {
      init: () => {
        throw new Error('native module missing');
      },
      captureException: mock(() => 'event-id-1'),
    };
    const reporting = createSentryReporting(sdk);

    expect(reporting.init({ dsn: DSN, environment: 'staging' })).toBe(false);
    expect(reporting.captureError(new Error('boom'))).toBeNull();
    expect(sdk.captureException).not.toHaveBeenCalled();
  });
});

describe('captureError', () => {
  it('returns no event id and reports nothing when Sentry is not initialized', () => {
    const fake = fakeSdk();
    const reporting = createSentryReporting(fake.sdk);
    reporting.init({ dsn: DSN, environment: 'local' });

    expect(reporting.captureError(new Error('boom'))).toBeNull();
    expect(fake.captured).toHaveLength(0);
  });

  it('reports the error and returns the Sentry event id once initialized', () => {
    const fake = fakeSdk();
    const reporting = createSentryReporting(fake.sdk);
    reporting.init({ dsn: DSN, environment: 'production' });
    const error = new Error('boom');

    expect(reporting.captureError(error)).toBe('event-id-1');
    expect(fake.captured).toEqual([error]);
  });

  it('never throws when the SDK fails to capture', () => {
    const reporting = createSentryReporting({
      init: () => undefined,
      captureException: () => {
        throw new Error('transport down');
      },
    });
    reporting.init({ dsn: DSN, environment: 'staging' });

    expect(reporting.captureError(new Error('boom'))).toBeNull();
  });
});

describe('stripPersonalData (same rule as supabase/functions/_shared/sentry.ts)', () => {
  it('removes the user and request data and keeps the rest of the event', () => {
    const event: Record<string, unknown> = {
      event_id: 'abc',
      message: 'boom',
      user: { id: 'u1', email: 'a@b.mx', ip_address: '1.2.3.4' },
      request: { url: 'https://x', headers: { authorization: 'Bearer t' } },
      tags: { screen: 'home' },
    };

    const result = stripPersonalData(event);

    expect(result).toEqual({
      event_id: 'abc',
      message: 'boom',
      tags: { screen: 'home' },
    });
  });
});

describe('dropConsoleBreadcrumbs (console output can carry ids and user text)', () => {
  it('drops console breadcrumbs', () => {
    expect(
      dropConsoleBreadcrumbs({
        category: 'console',
        message: 'Review payload {"reviewer_id":"u1","comment":"text"}',
      }),
    ).toBeNull();
  });

  it('drops console breadcrumbs of every level', () => {
    for (const level of ['log', 'info', 'warning', 'error', 'debug']) {
      expect(
        dropConsoleBreadcrumbs({ category: 'console', level, message: 'x' }),
      ).toBeNull();
    }
  });

  it('keeps the other breadcrumbs unchanged', () => {
    const navigation = { category: 'navigation', data: { to: '/home' } };
    expect(dropConsoleBreadcrumbs(navigation)).toBe(navigation);
    const noCategory: { category?: string; message: string } = {
      message: 'no category',
    };
    expect(dropConsoleBreadcrumbs(noCategory)).toBe(noCategory);
  });
});

describe('scrubBreadcrumb (request URLs carry row ids and search text in the query)', () => {
  for (const category of ['xhr', 'fetch']) {
    it(`removes the query and fragment of a ${category} URL and keeps the rest`, () => {
      const crumb = {
        category,
        type: 'http',
        data: {
          method: 'GET',
          url: 'https://acoiclkeymgtlwcxilun.supabase.co/rest/v1/products?select=*&seller_id=eq.0b7c-uuid#x',
          status_code: 500,
        },
      };

      expect(scrubBreadcrumb(crumb)).toEqual({
        category,
        type: 'http',
        data: {
          method: 'GET',
          url: 'https://acoiclkeymgtlwcxilun.supabase.co/rest/v1/products',
          status_code: 500,
        },
      });
    });
  }

  it('drops console breadcrumbs', () => {
    expect(
      scrubBreadcrumb({ category: 'console', message: 'payload' }),
    ).toBeNull();
  });

  it('keeps a request breadcrumb without data or with a non-string URL unchanged', () => {
    const noData: { category: string; data?: { [key: string]: unknown } } = {
      category: 'xhr',
    };
    expect(scrubBreadcrumb(noData)).toBe(noData);
    const oddUrl = { category: 'fetch', data: { url: 42 } };
    expect(scrubBreadcrumb(oddUrl)).toBe(oddUrl);
  });

  it('keeps a request URL without a query and other breadcrumbs unchanged', () => {
    const plain = {
      category: 'fetch',
      data: { url: 'https://x.mx/rest/v1/orders' },
    };
    expect(scrubBreadcrumb(plain)).toEqual(plain);
    const navigation = { category: 'navigation', data: { to: '/home' } };
    expect(scrubBreadcrumb(navigation)).toBe(navigation);
  });
});
