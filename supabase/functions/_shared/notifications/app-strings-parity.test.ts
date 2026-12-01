import { describe, expect, test } from 'bun:test';

import appEn from '../../../../apps/frontend/src/shared/i18n/locales/en/notifications.json' with { type: 'json' };
import appEs from '../../../../apps/frontend/src/shared/i18n/locales/es/notifications.json' with { type: 'json' };
import { notificationStrings } from './strings.ts';

// dispatch-push renders push text from these strings; the app inbox must show
// the same text (#652). The app may not import Edge Function sources
// (apps/frontend/frontend-import-boundaries.test.ts), so the check lives here.
describe('the app notification event strings match the push renderer', () => {
  test('English', () => {
    expect(appEn.events).toEqual(notificationStrings.en);
  });

  test('Spanish', () => {
    expect(appEs.events).toEqual(notificationStrings.es);
  });
});
