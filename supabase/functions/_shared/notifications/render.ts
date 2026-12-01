/**
 * @file supabase/functions/_shared/notifications/render.ts
 *
 * Renders the title and body of a notification from its `event_kind` and `event_payload` in
 * English or Spanish (#652, phase 1). Pure: no I/O. Returns `null` for a kind it does not render
 * (phase-2 kinds still store their text) and for a payload that does not parse, so the caller
 * falls back to the stored `title` and `message`.
 */
import { z } from '../zod-runtime.ts';
import { notificationStrings, type NotificationLocale } from './strings.ts';

export type RenderedNotification = { title: string; body: string };

type Strings = (typeof notificationStrings)[NotificationLocale];

/**
 * The product name, or `null` when it is missing or blank (`products.name` accepts blank
 * values); the notice then renders its `Unnamed` text instead of failing.
 */
const productName = z
  .string()
  .nullish()
  .transform((name) => name?.trim() || null);
const positiveInt = z.number().int().min(1);

/** Matches the reasons fn_notify_held_payouts notifies about; the bank codes share one sentence. */
const payoutBlockedMessageKey = {
  onboarding_rejected: 'onboardingRejected',
  onboarding_pending: 'onboardingPending',
  payouts_disabled: 'payoutsDisabled',
  errored: 'bankAccount',
  verification_failed: 'bankAccount',
  tokenized_account_number_deactivated: 'bankAccount',
} as const;
type BlockReason = keyof typeof payoutBlockedMessageKey;

/** `{{name}}` placeholders; inserted values are not scanned again. */
function fill(
  template: string,
  values: Record<string, string | number>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

const plural = (count: number, one: string, other: string) =>
  fill(count === 1 ? one : other, { count });

const hours = (s: Strings, count: number) =>
  plural(count, s.hours_one, s.hours_other);

/** Integer cents as MXN for the locale, like the app's `formatCentsWithLocale`. */
const formatAmount = (cents: number, locale: NotificationLocale) =>
  new Intl.NumberFormat(locale === 'es' ? 'es-MX' : 'en-US', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);

type Renderer = (
  payload: unknown,
  s: Strings,
  locale: NotificationLocale,
) => RenderedNotification | null;

/** Parses the payload with the schema and renders it; `null` when it does not parse. */
function kind<T extends z.ZodType>(
  schema: T,
  render: (
    data: z.infer<T>,
    s: Strings,
    locale: NotificationLocale,
  ) => RenderedNotification,
): Renderer {
  return (payload, s, locale) => {
    const parsed = schema.safeParse(payload);
    return parsed.success ? render(parsed.data, s, locale) : null;
  };
}

const renderers = new Map<string, Renderer>(
  Object.entries({
    'product.available': kind(
      z.object({ product_name: productName }),
      (p, s) => ({
        title: s.productAvailable.title,
        body:
          p.product_name === null
            ? s.productAvailable.bodyUnnamed
            : fill(s.productAvailable.body, { productName: p.product_name }),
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
      (p, s) => {
        const t = s.productInterest;
        const values = {
          count: p.milestone,
          productName: p.product_name ?? '',
        };
        const one = p.milestone === 1;
        const lead =
          p.product_name === null
            ? fill(one ? t.leadUnnamed_one : t.leadUnnamed_other, values)
            : fill(one ? t.lead_one : t.lead_other, values);
        return {
          title: fill(one ? t.title_one : t.title_other, values),
          body:
            p.next_step === null ? lead : `${lead} ${t.nextStep[p.next_step]}`,
        };
      },
    ),
    'product.rejected': kind(
      z.object({ product_name: productName, note: z.string().nullable() }),
      (p, s) => ({
        title: s.productRejected.title,
        body: fill(
          p.product_name === null
            ? s.productRejected.bodyUnnamed
            : s.productRejected.body,
          {
            productName: p.product_name ?? '',
            note: p.note?.trim() || s.productRejected.noteMissing,
          },
        ),
      }),
    ),
    'product.approved_with_note': kind(
      z.object({ product_name: productName, note: z.string().trim().min(1) }),
      (p, s) => ({
        title: s.productApprovedWithNote.title,
        body: fill(
          p.product_name === null
            ? s.productApprovedWithNote.bodyUnnamed
            : s.productApprovedWithNote.body,
          { productName: p.product_name ?? '', note: p.note },
        ),
      }),
    ),
    'product.approved': kind(
      z.object({ product_name: productName }),
      (p, s) => ({
        title: s.productApproved.title,
        body:
          p.product_name === null
            ? s.productApproved.bodyUnnamed
            : fill(s.productApproved.body, { productName: p.product_name }),
      }),
    ),
    'shipment.label_deadline': kind(
      z.object({ hours_left: positiveInt }),
      (p, s) => ({
        title: s.labelDeadline.title,
        body: fill(s.labelDeadline.body, { hours: hours(s, p.hours_left) }),
      }),
    ),
    'shipment.in_transit': kind(z.object({}), (_p, s) => ({
      title: s.inTransit.title,
      body: s.inTransit.body,
    })),
    'shipment.delivered': kind(
      z.object({ report_window_hours: positiveInt }),
      (p, s) => ({
        title: s.delivered.title,
        body: fill(s.delivered.body, {
          hours: hours(s, p.report_window_hours),
        }),
      }),
    ),
    'shipment.payout_blocked': kind(
      z.object({
        amount_cents: z.number().int().nonnegative(),
        currency: z.literal('mxn'),
        block_reason: z.enum(
          Object.keys(payoutBlockedMessageKey) as [
            BlockReason,
            ...BlockReason[],
          ],
        ),
        is_reminder: z.boolean(),
      }),
      (p, s, locale) => ({
        title: p.is_reminder
          ? s.payoutBlocked.reminderTitle
          : s.payoutBlocked.title,
        body: fill(
          s.payoutBlocked.messages[payoutBlockedMessageKey[p.block_reason]],
          {
            amount: formatAmount(p.amount_cents, locale),
          },
        ),
      }),
    ),
  }),
);

/**
 * Title and body for a phase-1 kind in `locale` (`es` renders Spanish, anything else English);
 * `null` for another kind or a malformed payload.
 */
export function renderNotification(
  eventKind: string | null,
  payload: unknown,
  locale: string,
): RenderedNotification | null {
  const render = eventKind === null ? undefined : renderers.get(eventKind);
  if (!render) return null;
  const lang: NotificationLocale = locale === 'es' ? 'es' : 'en';
  return render(payload, notificationStrings[lang], lang);
}
