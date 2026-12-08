/**
 * Error reporting for admin-web (odd/tasks/admin-web-sentry.md, S2-S3).
 * Reports only when `VITE_SENTRY_ENVIRONMENT` is exactly `staging` or
 * `production` and `VITE_SENTRY_DSN` is set, so local dev and Playwright never
 * report (docs/observability.md). Keeps personal data out: `sendDefaultPii:
 * false`, `beforeSend` drops the user, request and extras and masks emails,
 * uuids and long digit runs in messages, and breadcrumbs lose console
 * messages, element labels, URL queries, uuids and Storage object paths. Free
 * text such as a name cannot be detected, so code never puts personal data in
 * an `Error` message. Same rules as the mobile app
 * (apps/frontend/src/shared/lib/sentry.ts). Never throws: Sentry must not
 * break the dashboard.
 */
import * as Sentry from '@sentry/react';
import { classifyQueryError, wasReported } from './query-error-reporting';

/** The only environments that report. Any other value, or none, never reports. */
const REPORTING_ENVIRONMENTS: ReadonlySet<string> = new Set([
  'staging',
  'production',
]);

export interface SentryConfig {
  dsn: string | undefined;
  environment: string | undefined;
}

export interface CaptureOptions {
  /** Identifiers only (codes, statuses), never message text or row ids. */
  fingerprint?: string[];
}

/** The subset of `@sentry/react` this module uses. */
export interface SentrySdk {
  init(options: {
    dsn: string;
    environment: string;
    sendDefaultPii: false;
    beforeSend: typeof filterEvent;
    beforeBreadcrumb: typeof scrubBreadcrumb;
  }): unknown;
  /** Returns the event id. */
  captureException(error: unknown, context?: CaptureOptions): string;
}

/** Removes the user and request data (page URL with its query) from an event before it is sent. */
export const stripPersonalData = <
  T extends { user?: unknown; request?: unknown },
>(
  event: T,
): T => {
  delete event.user;
  delete event.request;
  return event;
};

const UNHANDLED_REJECTION = 'auto.browser.global_handlers.onunhandledrejection';

export interface FilterableEvent {
  user?: unknown;
  request?: unknown;
  extra?: { [key: string]: unknown };
  fingerprint?: string[];
  message?: string;
  exception?: {
    values?: { type?: string; value?: string; mechanism?: { type?: string } }[];
  };
}

/** Emails in free text: an error message can quote a Postgres detail such as `Key (email)=(...)`. */
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;

/** Row and user ids. */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Phone numbers and other long numbers; short ones (a row count, a status) stay. */
const LONG_NUMBER = /\d{7,}/g;

/** Masks the personal data a free-text message can quote. */
const maskPersonalData = (text: string) =>
  text
    .replace(EMAIL, '[email]')
    .replace(UUID, '[id]')
    .replace(LONG_NUMBER, '[number]');

/**
 * `beforeSend`: strips personal data, masks emails, uuids and long digit
 * runs in the message and the exception values, drops every extra (the SDK's `__serialized__` copy of a
 * PostgREST error object, or a wrapped listener's arguments),
 * and runs unhandled promise rejections through the query rule
 * (`classifyQueryError`). A rejection the React Query `onError` already sent
 * is dropped, so one fault opens one Sentry issue; otherwise a reported RPC
 * code becomes an `RpcError` with the code only, and everything else is
 * dropped. Linked causes come first in `exception.values`, so every value is
 * checked for the rejection mechanism.
 */
export const filterEvent = <T extends FilterableEvent>(
  event: T,
  hint: { originalException?: unknown },
): T | null => {
  stripPersonalData(event);
  // admin-web sets no extras; the SDK's are copies of the raw exception
  // (`__serialized__`) or of a wrapped listener's arguments, such as the
  // clicked element with its `aria-label`.
  delete event.extra;
  if (typeof event.message === 'string')
    event.message = maskPersonalData(event.message);
  const values = event.exception?.values ?? [];
  for (const value of values) {
    if (typeof value.value === 'string')
      value.value = maskPersonalData(value.value);
  }
  const rejection = values.find(
    (value) => value.mechanism?.type === UNHANDLED_REJECTION,
  );
  if (!rejection) return event;
  if (wasReported(hint.originalException)) return null;
  const decision = classifyQueryError(hint.originalException);
  if (!decision) return null;
  if (decision.code !== null) {
    rejection.type = 'RpcError';
    rejection.value = `RPC ${decision.code}`;
    event.fingerprint = ['rpc', decision.code];
  }
  return event;
};

/** Breadcrumb data keys that hold a URL or path, per category. */
const URL_KEYS: Readonly<Record<string, readonly string[]>> = {
  fetch: ['url'],
  xhr: ['url'],
  navigation: ['from', 'to'],
};

/** Storage URLs keep their bucket; the object path starts with the uploader's user id. */
const STORAGE_OBJECT =
  /(\/storage\/v1\/object\/(?:sign|public|authenticated)\/[^/]+)\/.*/;

/** Cuts the query and fragment, the Storage object path, and replaces uuids with `:id`. */
const scrubUrl = (url: string) =>
  url.split(/[?#]/)[0].replace(STORAGE_OBJECT, '$1').replace(UUID, ':id');

/**
 * Breadcrumb filter passed to Sentry: drops console breadcrumbs (logs can carry
 * row ids and user text). In request and navigation URLs it cuts the query and
 * fragment, where PostgREST filters and screen searches put emails, ids and
 * amounts; replaces uuids in the path (`/users/<id>`) with `:id`; and cuts
 * Storage URLs after the bucket, since object paths start with a user id. DOM breadcrumbs (`ui.click`, `ui.input`) keep only their
 * category: the SDK builds their message from element attributes such as
 * `aria-label`, which screens fill with seller names.
 */
export const scrubBreadcrumb = <
  T extends {
    category?: string;
    message?: string;
    data?: { [key: string]: unknown };
  },
>(
  breadcrumb: T,
): T | null => {
  if (breadcrumb.category === 'console') return null;
  if (breadcrumb.category?.startsWith('ui.')) {
    const kept = { ...breadcrumb };
    delete kept.message;
    return kept;
  }
  const keys = URL_KEYS[breadcrumb.category ?? ''];
  if (!keys || !breadcrumb.data) return breadcrumb;
  const data = { ...breadcrumb.data };
  for (const key of keys) {
    const value = data[key];
    if (typeof value === 'string') data[key] = scrubUrl(value);
  }
  return { ...breadcrumb, data };
};

export function createSentryReporting(sdk: SentrySdk) {
  let initialized = false;

  /** Initializes the SDK once when the config allows reporting. Returns whether reporting is on. */
  const init = ({ dsn, environment }: SentryConfig): boolean => {
    if (initialized) return true;
    if (!dsn || !environment || !REPORTING_ENVIRONMENTS.has(environment))
      return false;
    try {
      sdk.init({
        dsn,
        environment,
        sendDefaultPii: false,
        beforeSend: filterEvent,
        beforeBreadcrumb: scrubBreadcrumb,
      });
      initialized = true;
    } catch {
      // Reporting must never break the dashboard.
    }
    return initialized;
  };

  /** Reports the error and returns its Sentry event id; null when reporting is off or fails. */
  const captureError = (
    error: unknown,
    options?: CaptureOptions,
  ): string | null => {
    if (!initialized) return null;
    try {
      return (
        (options
          ? sdk.captureException(error, options)
          : sdk.captureException(error)) || null
      );
    } catch {
      return null;
    }
  };

  return { init, captureError };
}

const reporting = createSentryReporting(Sentry);

/** Initializes Sentry from the build's public env variables. */
export const initSentry = (): boolean =>
  reporting.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT,
  });

/** Reports the error and returns its Sentry event id; null when Sentry is off or fails. */
export const captureError = reporting.captureError;
