import { describe, expect, test } from 'bun:test';
import i18next from 'i18next';
import type { Notification } from '@selene/types';
import en from '@/shared/i18n/locales/en/notifications.json';
import es from '@/shared/i18n/locales/es/notifications.json';
import { formatCentsWithLocale } from '@/shared/utils/money/format-cents-with-locale';
import { getNotificationText } from './notification-text';

const storedTitle = 'No podemos enviarte el pago de una venta';
const storedMessage =
  'Stripe rechazó tu cuenta de cobro. Revisa tu configuración de pagos para recibir $1,234.50 MXN.';

const blocked = (payload: Record<string, unknown>): Notification => ({
  id: 'n',
  user_id: 'u',
  created_at: '2026-11-13',
  deleted_at: null,
  title: storedTitle,
  message: storedMessage,
  type: 'warning',
  read: false,
  action_path: '/sell/onboarding',
  event_kind: 'shipment.payout_blocked',
  source_event_key: 'shipment.payout_blocked:ship-1:0',
  event_payload: {
    order_id: 'order-1',
    shipment_id: 'ship-1',
    amount_cents: 123450,
    currency: 'mxn',
    recipient_role: 'seller',
    block_reason: 'onboarding_rejected',
    reminder_stage: 0,
    is_reminder: false,
    ...payload,
  },
});

async function translator(lng: 'es' | 'en') {
  const instance = i18next.createInstance();
  await instance.init({
    lng,
    resources: { es: { notifications: es }, en: { notifications: en } },
    ns: ['notifications'],
    defaultNS: 'notifications',
    interpolation: { escapeValue: false },
  });
  const locale = lng === 'es' ? 'es-MX' : 'en-US';
  return {
    t: instance.t.bind(instance),
    formatAmount: (cents: number) => formatCentsWithLocale(cents, locale),
  };
}

describe('localized notification text for shipment.payout_blocked', () => {
  test('Spanish text matches the stored copy for every reason and stage', async () => {
    const { t, formatAmount } = await translator('es');
    const cases = [
      ['onboarding_rejected', 'Stripe rechazó tu cuenta de cobro.'],
      [
        'onboarding_pending',
        'Stripe necesita más datos de tu cuenta de cobro.',
      ],
      ['payouts_disabled', 'Stripe pausó los pagos a tu cuenta.'],
      ['errored', 'Tu cuenta bancaria tiene un problema.'],
      ['verification_failed', 'Tu cuenta bancaria tiene un problema.'],
      [
        'tokenized_account_number_deactivated',
        'Tu cuenta bancaria tiene un problema.',
      ],
    ] as const;
    for (const [reason, sentence] of cases) {
      expect(
        getNotificationText(blocked({ block_reason: reason }), t, formatAmount),
      ).toEqual({
        title: 'No podemos enviarte el pago de una venta',
        message: `${sentence} Revisa tu configuración de pagos para recibir $1,234.50 MXN.`,
      });
    }
    expect(
      getNotificationText(
        blocked({ is_reminder: true, reminder_stage: 7 }),
        t,
        formatAmount,
      ).title,
    ).toBe('Tu pago sigue retenido');
  });

  test('English text is built from the payload, not the stored Spanish', async () => {
    const { t, formatAmount } = await translator('en');
    expect(getNotificationText(blocked({}), t, formatAmount)).toEqual({
      title: "We can't send you the payment for a sale",
      message:
        'Stripe rejected your payout account. Check your payment setup to receive MX$1,234.50.',
    });
    expect(
      getNotificationText(
        blocked({
          is_reminder: true,
          reminder_stage: 14,
          block_reason: 'errored',
          amount_cents: 5,
        }),
        t,
        formatAmount,
      ),
    ).toEqual({
      title: 'Your payment is still on hold',
      message:
        'There is a problem with your bank account. Check your payment setup to receive MX$0.05.',
    });
    for (const reason of ['onboarding_pending', 'payouts_disabled']) {
      const { message } = getNotificationText(
        blocked({ block_reason: reason }),
        t,
        formatAmount,
      );
      expect(message).toStartWith('Stripe ');
      expect(message).toEndWith(
        'Check your payment setup to receive MX$1,234.50.',
      );
    }
  });

  test('a malformed payload falls back to the stored title and message', async () => {
    const { t, formatAmount } = await translator('en');
    const stored = { title: storedTitle, message: storedMessage };
    for (const payload of [
      { block_reason: undefined },
      { block_reason: 'payouts_schedule_not_manual' },
      { block_reason: 7 },
      { amount_cents: 12.5 },
      { amount_cents: '123450' },
      { amount_cents: -1 },
      { amount_cents: undefined },
      { is_reminder: 'yes' },
      { is_reminder: undefined },
      { currency: 'usd' },
    ]) {
      expect(getNotificationText(blocked(payload), t, formatAmount)).toEqual(
        stored,
      );
    }
    for (const overrides of [
      { event_payload: [] },
      { event_payload: null },
      { source_event_key: 'other:ship-1:0' },
      {
        event_payload: {
          ...(blocked({}).event_payload as object),
          recipient_role: 'buyer',
        },
      },
    ]) {
      expect(
        getNotificationText(
          Object.assign(blocked({}), overrides),
          t,
          formatAmount,
        ),
      ).toEqual(stored);
    }
  });

  test('other kinds keep the stored title and message, including a null message', async () => {
    const { t, formatAmount } = await translator('en');
    const other = Object.assign(blocked({}), {
      event_kind: 'shipment.funds_released',
      source_event_key: 'shipment.funds_released:ship-1',
      title: 'Liberamos tu pago',
      message: null,
    });
    expect(getNotificationText(other, t, formatAmount)).toEqual({
      title: 'Liberamos tu pago',
      message: null,
    });
  });
});

type EventKind = NonNullable<Notification['event_kind']>;

const event = (
  kind: EventKind,
  payload: Record<string, unknown>,
  role: 'buyer' | 'seller',
  stored: { title: string | null; message: string | null } = {
    title: null,
    message: null,
  },
): Notification => ({
  id: 'n',
  user_id: 'u',
  created_at: '2026-11-30',
  deleted_at: null,
  ...stored,
  type: 'info',
  read: false,
  action_path: null,
  event_kind: kind,
  source_event_key: `${kind}:x`,
  event_payload: { recipient_role: role, ...payload },
});

const render = async (lng: 'es' | 'en', notification: Notification) => {
  const { t, formatAmount } = await translator(lng);
  return getNotificationText(notification, t, formatAmount);
};

const product = { product_id: 'p-1', product_name: 'RTX 3060' };

describe('event-only product notices (#652)', () => {
  test('product.available in Spanish and English', async () => {
    const row = event('product.available', product, 'buyer');
    expect(await render('es', row)).toEqual({
      title: '¡Ya puedes comprarlo!',
      message: 'RTX 3060 ya está disponible en Selene.',
    });
    expect(await render('en', row)).toEqual({
      title: 'You can buy it now!',
      message: 'RTX 3060 is now available on Selene.',
    });
  });

  test('product.interest uses the singular for one person and adds the next step', async () => {
    const row = (milestone: number, next_step: string | null) =>
      event('product.interest', { ...product, milestone, next_step }, 'seller');
    expect(await render('es', row(1, 'send_evidence'))).toEqual({
      title: 'Tu producto genera interés',
      message:
        'Alguien guardó tu RTX 3060 en favoritos. Envía tus pruebas para empezar a venderlo.',
    });
    expect(await render('es', row(5, null))).toEqual({
      title: '¡Ya son 5 personas interesadas!',
      message: '5 personas guardaron tu RTX 3060 en favoritos.',
    });
    expect(await render('es', row(3, 'in_review'))).toEqual({
      title: '¡Ya son 3 personas interesadas!',
      message:
        '3 personas guardaron tu RTX 3060 en favoritos. Lo estamos revisando; te avisaremos al terminar.',
    });
    expect(
      await render('es', row(2, 'activate_payments')).then((r) => r.message),
    ).toBe(
      '2 personas guardaron tu RTX 3060 en favoritos. Activa tus pagos para poder venderlo.',
    );
    expect(await render('en', row(1, null))).toEqual({
      title: 'Your product is getting interest',
      message: 'Someone saved your RTX 3060 to their favorites.',
    });
    expect(await render('en', row(5, 'in_review'))).toEqual({
      title: '5 people are interested!',
      message:
        "5 people saved your RTX 3060 to their favorites. We're reviewing it; we'll let you know when we're done.",
    });
    expect(
      await render('en', row(1, 'send_evidence')).then((r) => r.message),
    ).toBe(
      'Someone saved your RTX 3060 to their favorites. Send your evidence to start selling it.',
    );
    expect(
      await render('en', row(2, 'activate_payments')).then((r) => r.message),
    ).toBe(
      '2 people saved your RTX 3060 to their favorites. Activate your payments to be able to sell it.',
    );
  });

  test('product.rejected shows the trimmed note, and its own text for a null or blank note', async () => {
    const row = (note: string | null) =>
      event('product.rejected', { ...product, note }, 'seller');
    expect(await render('es', row('  Fotos borrosas '))).toEqual({
      title: 'Producto Rechazado',
      message:
        'Tu producto "RTX 3060" ha sido rechazado. Motivo: Fotos borrosas',
    });
    for (const note of [null, '   ']) {
      expect(await render('es', row(note))).toEqual({
        title: 'Producto Rechazado',
        message:
          'Tu producto "RTX 3060" ha sido rechazado. Motivo: No especificado por el administrador.',
      });
      expect(await render('en', row(note))).toEqual({
        title: 'Product rejected',
        message:
          'Your product "RTX 3060" was rejected. Reason: Not specified by the administrator.',
      });
    }
    expect((await render('en', row('Blurry photos'))).message).toBe(
      'Your product "RTX 3060" was rejected. Reason: Blurry photos',
    );
  });

  test('product.approved_with_note and product.approved', async () => {
    const withNote = event(
      'product.approved_with_note',
      { ...product, note: 'Agrega la caja' },
      'seller',
    );
    expect(await render('es', withNote)).toEqual({
      title: 'Producto Verificado',
      message:
        '¡Listo! Tu producto "RTX 3060" ya está a la venta. Nota del administrador: Agrega la caja',
    });
    expect(await render('en', withNote)).toEqual({
      title: 'Product verified',
      message:
        'Done! Your product "RTX 3060" is now for sale. Note from the administrator: Agrega la caja',
    });
    const approved = event('product.approved', product, 'seller');
    expect(await render('es', approved)).toEqual({
      title: 'Producto Verificado',
      message:
        '¡Felicidades! Tu producto "RTX 3060" ha sido aprobado por moderación.',
    });
    expect(await render('en', approved)).toEqual({
      title: 'Product verified',
      message:
        'Congratulations! Your product "RTX 3060" was approved by moderation.',
    });
  });
});

// products.name accepts blank values; the notice still renders, without the name.
describe('event-only product notices without a product name (#652)', () => {
  type Text = { en: string; es: string };
  const unnamed: Array<
    [EventKind, Record<string, unknown>, 'buyer' | 'seller', Text, Text]
  > = [
    [
      'product.available',
      {},
      'buyer',
      { en: 'You can buy it now!', es: '¡Ya puedes comprarlo!' },
      {
        en: 'A product you saved is now available on Selene.',
        es: 'Un producto que guardaste ya está disponible en Selene.',
      },
    ],
    [
      'product.interest',
      { milestone: 1, next_step: 'send_evidence' },
      'seller',
      {
        en: 'Your product is getting interest',
        es: 'Tu producto genera interés',
      },
      {
        en: 'Someone saved your product to their favorites. Send your evidence to start selling it.',
        es: 'Alguien guardó tu producto en favoritos. Envía tus pruebas para empezar a venderlo.',
      },
    ],
    [
      'product.interest',
      { milestone: 5, next_step: null },
      'seller',
      {
        en: '5 people are interested!',
        es: '¡Ya son 5 personas interesadas!',
      },
      {
        en: '5 people saved your product to their favorites.',
        es: '5 personas guardaron tu producto en favoritos.',
      },
    ],
    [
      'product.rejected',
      { note: 'Fotos borrosas' },
      'seller',
      { en: 'Product rejected', es: 'Producto Rechazado' },
      {
        en: 'Your product was rejected. Reason: Fotos borrosas',
        es: 'Tu producto ha sido rechazado. Motivo: Fotos borrosas',
      },
    ],
    [
      'product.approved_with_note',
      { note: 'Sin caja' },
      'seller',
      { en: 'Product verified', es: 'Producto Verificado' },
      {
        en: 'Done! Your product is now for sale. Note from the administrator: Sin caja',
        es: '¡Listo! Tu producto ya está a la venta. Nota del administrador: Sin caja',
      },
    ],
    [
      'product.approved',
      {},
      'seller',
      { en: 'Product verified', es: 'Producto Verificado' },
      {
        en: 'Congratulations! Your product was approved by moderation.',
        es: '¡Felicidades! Tu producto ha sido aprobado por moderación.',
      },
    ],
  ];
  const names: Array<[string, Record<string, unknown>]> = [
    ['missing', {}],
    ['null', { product_name: null }],
    ['empty', { product_name: '' }],
    ['blank', { product_name: ' \t\n ' }],
  ];

  for (const [kind, payload, role, title, message] of unnamed) {
    for (const [label, name] of names) {
      test(`${kind} (${JSON.stringify(payload)}) with a ${label} name in en and es`, async () => {
        const row = event(
          kind,
          { product_id: 'p-1', ...payload, ...name },
          role,
        );
        for (const lng of ['en', 'es'] as const) {
          expect(await render(lng, row)).toEqual({
            title: title[lng],
            message: message[lng],
          });
        }
      });
    }
  }
});

describe('event-only shipment notices (#652)', () => {
  const shipment = { shipment_id: 's-1', order_id: 'o-1' };

  test('shipment.label_deadline with one hour and several hours', async () => {
    const row = (hours_left: number) =>
      event(
        'shipment.label_deadline',
        { ...shipment, deadline_at: '2026-12-01T00:00:00Z', hours_left },
        'seller',
      );
    expect(await render('es', row(1))).toEqual({
      title: 'Genera la guía de tu venta',
      message:
        'Si no generas la guía en 1 hora, cancelaremos la venta y reembolsaremos al comprador.',
    });
    expect((await render('es', row(12))).message).toBe(
      'Si no generas la guía en 12 horas, cancelaremos la venta y reembolsaremos al comprador.',
    );
    expect(await render('en', row(1))).toEqual({
      title: 'Generate the label for your sale',
      message:
        "If you don't generate the label within 1 hour, we'll cancel the sale and refund the buyer.",
    });
    expect((await render('en', row(3))).message).toBe(
      "If you don't generate the label within 3 hours, we'll cancel the sale and refund the buyer.",
    );
  });

  test('shipment.in_transit', async () => {
    const row = event('shipment.in_transit', shipment, 'buyer');
    expect(await render('es', row)).toEqual({
      title: 'Tu envío va en camino',
      message:
        'La paquetería ya lleva un envío de tu pedido. Puedes seguirlo desde tu pedido.',
    });
    expect(await render('en', row)).toEqual({
      title: 'Your shipment is on its way',
      message:
        'The carrier has picked up a shipment from your order. You can track it from your order.',
    });
  });

  test('shipment.delivered with the report window', async () => {
    const row = (report_window_hours: number) =>
      event(
        'shipment.delivered',
        { ...shipment, report_window_hours },
        'buyer',
      );
    expect(await render('es', row(48))).toEqual({
      title: 'Tu envío fue entregado',
      message:
        'Revisa tus productos. Tienes 48 horas desde la entrega para reportar un problema.',
    });
    expect((await render('es', row(1))).message).toBe(
      'Revisa tus productos. Tienes 1 hora desde la entrega para reportar un problema.',
    );
    expect(await render('en', row(48))).toEqual({
      title: 'Your shipment was delivered',
      message:
        'Check your products. You have 48 hours from delivery to report a problem.',
    });
    expect((await render('en', row(1))).message).toBe(
      'Check your products. You have 1 hour from delivery to report a problem.',
    );
  });
});

describe('event rows that cannot be rendered (#652)', () => {
  const malformed: Array<
    [EventKind, Record<string, unknown>, 'buyer' | 'seller']
  > = [
    ['product.available', { product_name: 5 }, 'buyer'],
    [
      'product.interest',
      { ...product, milestone: 0, next_step: null },
      'seller',
    ],
    [
      'product.interest',
      { ...product, milestone: 1.5, next_step: null },
      'seller',
    ],
    [
      'product.interest',
      { ...product, milestone: 2, next_step: 'other' },
      'seller',
    ],
    ['product.interest', { ...product, milestone: 2 }, 'seller'],
    ['product.rejected', product, 'seller'],
    ['product.rejected', { ...product, note: 7 }, 'seller'],
    ['product.approved_with_note', { ...product, note: '  ' }, 'seller'],
    ['product.approved', { product_name: 5 }, 'seller'],
    ['shipment.label_deadline', { hours_left: 0 }, 'seller'],
    ['shipment.label_deadline', { hours_left: '3' }, 'seller'],
    ['shipment.delivered', {}, 'buyer'],
    ['shipment.delivered', { report_window_hours: -48 }, 'buyer'],
  ];

  test('a malformed payload falls back to the stored text', async () => {
    const stored = { title: 'Texto guardado', message: 'Mensaje guardado' };
    for (const [kind, payload, role] of malformed) {
      expect(await render('en', event(kind, payload, role, stored))).toEqual(
        stored,
      );
    }
  });

  test('without a resolver or stored text the title is generic, never empty', async () => {
    const funds = event('shipment.funds_released', {}, 'seller');
    expect(await render('en', funds)).toEqual({
      title: 'New notification',
      message: null,
    });
    expect(await render('es', funds)).toEqual({
      title: 'Aviso nuevo',
      message: null,
    });
    for (const [kind, payload, role] of malformed) {
      expect(await render('es', event(kind, payload, role))).toEqual({
        title: 'Aviso nuevo',
        message: null,
      });
    }
    const keepsMessage = event('shipment.funds_released', {}, 'seller', {
      title: null,
      message: 'Liberamos tu pago',
    });
    expect(await render('en', keepsMessage)).toEqual({
      title: 'New notification',
      message: 'Liberamos tu pago',
    });
  });
});
