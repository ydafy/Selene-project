import { describe, expect, it } from 'bun:test';

import { RELEASE } from '../../supabase/functions/_shared/release';

// deploy-staging.yml writes the deployed commit into release.ts right before
// `supabase functions deploy`. The committed file never carries a value, or
// every deploy would report the release of the commit that set it
// (odd/tasks/sentry-releases.md S1).
describe('Sentry release placeholder', () => {
  it('commits RELEASE as undefined', () => {
    expect(RELEASE).toBeUndefined();
  });
});
