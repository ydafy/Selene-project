/**
 * Crash and error reporting for the mobile app (odd/tasks/sentry-observability.md, S10).
 * Reports only when `EXPO_PUBLIC_SENTRY_ENVIRONMENT` is exactly `staging` or
 * `production` and `EXPO_PUBLIC_SENTRY_DSN` is set, so development builds and
 * local runs never report (docs/observability.md). Never sends personal data:
 * `sendDefaultPii: false`, and `beforeSend` drops the user and request data,
 * the same rule as supabase/functions/_shared/sentry.ts. Never throws: Sentry
 * must not break the app.
 */
import * as Sentry from '@sentry/react-native';

/** The only environments that report. Any other value, or none, never reports. */
const REPORTING_ENVIRONMENTS: ReadonlySet<string> = new Set([
  'staging',
  'production',
]);

export interface SentryConfig {
  dsn: string | undefined;
  environment: string | undefined;
}

/** The subset of `@sentry/react-native` this module uses. */
export interface SentrySdk {
  init(options: {
    dsn: string;
    environment: string;
    sendDefaultPii: false;
    beforeSend: typeof stripPersonalData;
    beforeBreadcrumb: typeof scrubBreadcrumb;
  }): unknown;
  /** Returns the event id. */
  captureException(error: unknown): string;
}

/** Removes the user and request data from an event before it is sent. */
export const stripPersonalData = <
  T extends { user?: unknown; request?: unknown },
>(
  event: T,
): T => {
  delete event.user;
  delete event.request;
  return event;
};

/**
 * Drops console breadcrumbs: app logs can carry row ids and user text, and the
 * SDK would attach them to any later event of the session.
 */
export const dropConsoleBreadcrumbs = <T extends { category?: string }>(
  breadcrumb: T,
): T | null => (breadcrumb.category === 'console' ? null : breadcrumb);

const REQUEST_CATEGORIES = new Set(['xhr', 'fetch']);

/**
 * Breadcrumb filter passed to Sentry: drops console breadcrumbs and cuts the
 * query and fragment from request URLs, where Supabase filters put row ids
 * (`seller_id=eq.<uuid>`) and search text.
 */
export const scrubBreadcrumb = <
  T extends { category?: string; data?: { [key: string]: unknown } },
>(
  breadcrumb: T,
): T | null => {
  const kept = dropConsoleBreadcrumbs(breadcrumb);
  if (!kept || !REQUEST_CATEGORIES.has(kept.category ?? '')) return kept;
  const url = kept.data?.url;
  if (typeof url !== 'string') return kept;
  return { ...kept, data: { ...kept.data, url: url.split(/[?#]/)[0] } };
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
        beforeSend: stripPersonalData,
        beforeBreadcrumb: scrubBreadcrumb,
      });
      initialized = true;
    } catch {
      // Reporting must never break the app.
    }
    return initialized;
  };

  /** Reports the error and returns its Sentry event id; null when reporting is off or fails. */
  const captureError = (error: unknown): string | null => {
    if (!initialized) return null;
    try {
      return sdk.captureException(error) || null;
    } catch {
      return null;
    }
  };

  return { init, captureError };
}

const reporting = createSentryReporting(Sentry);

/** Initializes Sentry from the build's public env variables (Expo inlines only static reads). */
export const initSentry = (): boolean =>
  reporting.init({
    dsn: process.env.EXPO_PUBLIC_SENTRY_DSN,
    environment: process.env.EXPO_PUBLIC_SENTRY_ENVIRONMENT,
  });

/** Reports the error and returns its Sentry event id; null when Sentry is off or fails. */
export const captureError = reporting.captureError;
