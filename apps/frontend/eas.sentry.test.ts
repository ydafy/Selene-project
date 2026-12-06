import { describe, expect, test } from 'bun:test';

import easConfig from './eas.json';

type BuildProfile = { env?: Record<string, string> };

const profiles = easConfig.build as Record<string, BuildProfile>;

function sentryEnvironment(profile: string): string | undefined {
  return profiles[profile]?.env?.EXPO_PUBLIC_SENTRY_ENVIRONMENT;
}

// docs/observability.md, "Only deployed projects report": preview builds report
// as staging, production builds as production, development builds never report.
describe('EAS build profiles set the Sentry environment', () => {
  test('preview builds report as staging', () => {
    expect(sentryEnvironment('preview')).toBe('staging');
  });

  test('production builds report as production', () => {
    expect(sentryEnvironment('production')).toBe('production');
  });

  test('development builds set no reporting environment', () => {
    expect(sentryEnvironment('development')).toBeUndefined();
    expect(sentryEnvironment('development-simulator')).toBeUndefined();
  });
});
