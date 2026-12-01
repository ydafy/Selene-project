import { z } from 'zod';
import type { Enums, Notification } from '@selene/types';
import { getVerifiedEventIdentity } from './notification-presentation';

// Two call shapes instead of one optional parameter: i18next 27 types TFunction
// as a union of argument tuples, and an optional `values` matches none of them.
type Translate = {
  (key: string): string;
  (key: string, values: Record<string, unknown>): string;
};
/** Formats integer cents as a currency string for the active locale. */
type FormatAmount = (cents: number) => string;

type NotificationText = { title: string; message: string | null };
type Resolver = (
  payload: unknown,
  t: Translate,
  formatAmount: FormatAmount,
) => NotificationText | null;

const EVENTS = 'notifications:events';

// Matches the reasons fn_notify_held_payouts notifies about; the bank codes share one sentence.
const payoutBlockedMessageKey = {
  onboarding_rejected: 'onboardingRejected',
  onboarding_pending: 'onboardingPending',
  payouts_disabled: 'payoutsDisabled',
  errored: 'bankAccount',
  verification_failed: 'bankAccount',
  tokenized_account_number_deactivated: 'bankAccount',
} as const;
type BlockReason = keyof typeof payoutBlockedMessageKey;

// Payload shapes match supabase/functions/_shared/notifications/render.ts, so the
// inbox and the push show the same text for the same row.
/**
 * The product name, or `null` when it is missing or blank (`products.name` accepts blank
 * values); the notice then shows its `Unnamed` text instead of the stored one.
 */
const productName = z
  .string()
  .nullish()
  .transform((name) => name?.trim() || null);
const positiveInt = z.number().int().min(1);

/**
 * Picks the `_one` or `_other` key by the count itself, like the push renderer.
 * i18next plural rules would pick `_many` for large Spanish counts, which has no key.
 */
const plural = (t: Translate, key: string, values: { count: number }) =>
  t(`${key}_${values.count === 1 ? 'one' : 'other'}`, values);

/** The notice body, or its `Unnamed` variant when the product name is missing or blank. */
const bodyKey = (group: string, name: string | null) =>
  `${EVENTS}.${group}.${name === null ? 'bodyUnnamed' : 'body'}`;

const hours = (t: Translate, count: number) =>
  plural(t, `${EVENTS}.hours`, { count });

/** Parses the payload with the schema and resolves it; `null` when it does not parse. */
function kind<T extends z.ZodType>(
  schema: T,
  resolve: (
    data: z.infer<T>,
    t: Translate,
    formatAmount: FormatAmount,
  ) => NotificationText,
): Resolver {
  return (payload, t, formatAmount) => {
    const parsed = schema.safeParse(payload);
    return parsed.success ? resolve(parsed.data, t, formatAmount) : null;
  };
}

// Kinds opt in here; every other kind keeps the stored server copy (#52).
const resolvers: Partial<Record<Enums<'notification_event_kind'>, Resolver>> = {
  'product.available': kind(
    z.object({ product_name: productName }),
    (p, t) => ({
      title: t(`${EVENTS}.productAvailable.title`),
      message:
        p.product_name === null
          ? t(`${EVENTS}.productAvailable.bodyUnnamed`)
          : t(`${EVENTS}.productAvailable.body`, {
              productName: p.product_name,
            }),
    }),
  ),
  'product.interest': kind(
    z.object({
      product_name: productName,
      milestone: positiveInt,
      next_step: z
        .enum(['send_evidence', 'in_review', 'activate_payments'])
        .nullable(),
    }),
    (p, t) => {
      const values = { count: p.milestone, productName: p.product_name };
      const lead = plural(
        t,
        p.product_name === null
          ? `${EVENTS}.productInterest.leadUnnamed`
          : `${EVENTS}.productInterest.lead`,
        values,
      );
      return {
        title: plural(t, `${EVENTS}.productInterest.title`, values),
        message:
          p.next_step === null
            ? lead
            : `${lead} ${t(`${EVENTS}.productInterest.nextStep.${p.next_step}`)}`,
      };
    },
  ),
  'product.rejected': kind(
    z.object({ product_name: productName, note: z.string().nullable() }),
    (p, t) => ({
      title: t(`${EVENTS}.productRejected.title`),
      message: t(bodyKey('productRejected', p.product_name), {
        productName: p.product_name,
        note: p.note?.trim() || t(`${EVENTS}.productRejected.noteMissing`),
      }),
    }),
  ),
  'product.approved_with_note': kind(
    z.object({ product_name: productName, note: z.string().trim().min(1) }),
    (p, t) => ({
      title: t(`${EVENTS}.productApprovedWithNote.title`),
      message: t(bodyKey('productApprovedWithNote', p.product_name), {
        productName: p.product_name,
        note: p.note,
      }),
    }),
  ),
  'product.approved': kind(z.object({ product_name: productName }), (p, t) => ({
    title: t(`${EVENTS}.productApproved.title`),
    message: t(bodyKey('productApproved', p.product_name), {
      productName: p.product_name,
    }),
  })),
  'shipment.label_deadline': kind(
    z.object({ hours_left: positiveInt }),
    (p, t) => ({
      title: t(`${EVENTS}.labelDeadline.title`),
      message: t(`${EVENTS}.labelDeadline.body`, {
        hours: hours(t, p.hours_left),
      }),
    }),
  ),
  'shipment.in_transit': kind(z.object({}), (_p, t) => ({
    title: t(`${EVENTS}.inTransit.title`),
    message: t(`${EVENTS}.inTransit.body`),
  })),
  'shipment.delivered': kind(
    z.object({ report_window_hours: positiveInt }),
    (p, t) => ({
      title: t(`${EVENTS}.delivered.title`),
      message: t(`${EVENTS}.delivered.body`, {
        hours: hours(t, p.report_window_hours),
      }),
    }),
  ),
  'shipment.payout_blocked': kind(
    z.object({
      amount_cents: z.number().int().nonnegative(),
      currency: z.literal('mxn'),
      block_reason: z.enum(
        Object.keys(payoutBlockedMessageKey) as [BlockReason, ...BlockReason[]],
      ),
      is_reminder: z.boolean(),
    }),
    (p, t, formatAmount) => ({
      title: t(
        p.is_reminder
          ? `${EVENTS}.payoutBlocked.reminderTitle`
          : `${EVENTS}.payoutBlocked.title`,
      ),
      message: t(
        `${EVENTS}.payoutBlocked.messages.${payoutBlockedMessageKey[p.block_reason]}`,
        { amount: formatAmount(p.amount_cents) },
      ),
    }),
  ),
};

/**
 * Localized title and message for opted-in kinds; the stored text otherwise or when the
 * payload is malformed. Event rows may store no title, so the title is never empty.
 */
export function getNotificationText(
  notification: Notification,
  t: Translate,
  formatAmount: FormatAmount,
): NotificationText {
  const identity = getVerifiedEventIdentity(notification);
  const resolver = identity ? resolvers[identity.kind] : undefined;
  return (
    resolver?.(notification.event_payload, t, formatAmount) ?? {
      title: notification.title || t('notifications:fallbackTitle'),
      message: notification.message,
    }
  );
}
