import { describe, expect, test } from 'bun:test';
import en from '@/shared/i18n/locales/en/notifications.json';
import es from '@/shared/i18n/locales/es/notifications.json';
// dispatch-push renders push text from these strings; the app inbox must show the same text.
import { notificationStrings } from '../../../../../../supabase/functions/_shared/notifications/strings';

describe('notification event strings match the push renderer (#652)', () => {
  test('English events equal the dispatch-push strings', () => {
    expect(en.events).toEqual(notificationStrings.en);
  });

  test('Spanish events equal the dispatch-push strings', () => {
    expect(es.events).toEqual(notificationStrings.es);
  });
});
