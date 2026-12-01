import { describe, expect, it } from 'bun:test';

import { renderNotification } from './render.ts';

const product = { product_id: 'p-1', recipient_role: 'seller' };

describe('renderNotification: product kinds', () => {
  it('product.available in es and en', () => {
    const payload = {
      ...product,
      product_name: 'RTX 3060',
      recipient_role: 'buyer',
    };
    expect(renderNotification('product.available', payload, 'es')).toEqual({
      title: '¡Ya puedes comprarlo!',
      body: 'RTX 3060 ya está disponible en Selene.',
    });
    expect(renderNotification('product.available', payload, 'en')).toEqual({
      title: 'You can buy it now!',
      body: 'RTX 3060 is now available on Selene.',
    });
  });

  it('product.interest: one person, then N people, in es', () => {
    const one = {
      ...product,
      product_name: 'RTX 3060',
      milestone: 1,
      next_step: 'send_evidence',
    };
    expect(renderNotification('product.interest', one, 'es')).toEqual({
      title: 'Tu producto genera interés',
      body: 'Alguien guardó tu RTX 3060 en favoritos. Envía tus pruebas para empezar a venderlo.',
    });
    expect(
      renderNotification(
        'product.interest',
        { ...one, milestone: 5, next_step: 'in_review' },
        'es',
      ),
    ).toEqual({
      title: '¡Ya son 5 personas interesadas!',
      body: '5 personas guardaron tu RTX 3060 en favoritos. Lo estamos revisando; te avisaremos al terminar.',
    });
    expect(
      renderNotification(
        'product.interest',
        { ...one, milestone: 10, next_step: 'activate_payments' },
        'es',
      ),
    ).toEqual({
      title: '¡Ya son 10 personas interesadas!',
      body: '10 personas guardaron tu RTX 3060 en favoritos. Activa tus pagos para poder venderlo.',
    });
  });

  it('product.interest: one person, then N people, in en, and no follow-up when next_step is null', () => {
    const one = {
      ...product,
      product_name: 'RTX 3060',
      milestone: 1,
      next_step: 'send_evidence',
    };
    expect(renderNotification('product.interest', one, 'en')).toEqual({
      title: 'Your product is getting interest',
      body: 'Someone saved your RTX 3060 to their favorites. Send your evidence to start selling it.',
    });
    expect(
      renderNotification(
        'product.interest',
        { ...one, milestone: 25, next_step: 'in_review' },
        'en',
      ),
    ).toEqual({
      title: '25 people are interested!',
      body: "25 people saved your RTX 3060 to their favorites. We're reviewing it; we'll let you know when we're done.",
    });
    expect(
      renderNotification(
        'product.interest',
        { ...one, next_step: 'activate_payments' },
        'en',
      )?.body,
    ).toBe(
      'Someone saved your RTX 3060 to their favorites. Activate your payments to be able to sell it.',
    );
    expect(
      renderNotification('product.interest', { ...one, next_step: null }, 'es')
        ?.body,
    ).toBe('Alguien guardó tu RTX 3060 en favoritos.');
  });

  it('product.rejected with a note and with a blank (null) note', () => {
    const payload = {
      ...product,
      product_name: 'Ryzen 5',
      note: 'Fotos borrosas',
    };
    expect(renderNotification('product.rejected', payload, 'es')).toEqual({
      title: 'Producto Rechazado',
      body: 'Tu producto "Ryzen 5" ha sido rechazado. Motivo: Fotos borrosas',
    });
    expect(renderNotification('product.rejected', payload, 'en')).toEqual({
      title: 'Product rejected',
      body: 'Your product "Ryzen 5" was rejected. Reason: Fotos borrosas',
    });
    const blank = { ...payload, note: null };
    expect(renderNotification('product.rejected', blank, 'es')?.body).toBe(
      'Tu producto "Ryzen 5" ha sido rechazado. Motivo: No especificado por el administrador.',
    );
    expect(renderNotification('product.rejected', blank, 'en')?.body).toBe(
      'Your product "Ryzen 5" was rejected. Reason: Not specified by the administrator.',
    );
  });

  it('product.approved_with_note and product.approved in es and en', () => {
    const noted = { ...product, product_name: 'Ryzen 5', note: 'Sin caja' };
    expect(
      renderNotification('product.approved_with_note', noted, 'es'),
    ).toEqual({
      title: 'Producto Verificado',
      body: '¡Listo! Tu producto "Ryzen 5" ya está a la venta. Nota del administrador: Sin caja',
    });
    expect(
      renderNotification('product.approved_with_note', noted, 'en'),
    ).toEqual({
      title: 'Product verified',
      body: 'Done! Your product "Ryzen 5" is now for sale. Note from the administrator: Sin caja',
    });
    const plain = { ...product, product_name: 'Ryzen 5' };
    expect(renderNotification('product.approved', plain, 'es')).toEqual({
      title: 'Producto Verificado',
      body: '¡Felicidades! Tu producto "Ryzen 5" ha sido aprobado por moderación.',
    });
    expect(renderNotification('product.approved', plain, 'en')).toEqual({
      title: 'Product verified',
      body: 'Congratulations! Your product "Ryzen 5" was approved by moderation.',
    });
  });
});

// products.name accepts blank values; the notice still renders, without the name.
describe('renderNotification: product kinds without a product name', () => {
  const unnamed: Array<
    [
      string,
      Record<string, unknown>,
      { en: string; es: string },
      { en: string; es: string },
    ]
  > = [
    [
      'product.available',
      { recipient_role: 'buyer' },
      { en: 'You can buy it now!', es: '¡Ya puedes comprarlo!' },
      {
        en: 'A product you saved is now available on Selene.',
        es: 'Un producto que guardaste ya está disponible en Selene.',
      },
    ],
    [
      'product.interest',
      { milestone: 1, next_step: 'send_evidence' },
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
      { en: 'Product rejected', es: 'Producto Rechazado' },
      {
        en: 'Your product was rejected. Reason: Fotos borrosas',
        es: 'Tu producto ha sido rechazado. Motivo: Fotos borrosas',
      },
    ],
    [
      'product.approved_with_note',
      { note: 'Sin caja' },
      { en: 'Product verified', es: 'Producto Verificado' },
      {
        en: 'Done! Your product is now for sale. Note from the administrator: Sin caja',
        es: '¡Listo! Tu producto ya está a la venta. Nota del administrador: Sin caja',
      },
    ],
    [
      'product.approved',
      {},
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

  for (const [kind, payload, title, body] of unnamed) {
    for (const [label, name] of names) {
      it(`${kind} (${JSON.stringify(payload)}) with a ${label} name in en and es`, () => {
        const full = { ...product, ...payload, ...name };
        for (const locale of ['en', 'es'] as const) {
          expect(renderNotification(kind, full, locale)).toEqual({
            title: title[locale],
            body: body[locale],
          });
        }
      });
    }
  }
});

describe('renderNotification: shipment kinds', () => {
  const shipment = {
    shipment_id: 's-1',
    order_id: 'o-1',
    recipient_role: 'seller',
  };

  it('shipment.label_deadline: 1 hora / N horas, 1 hour / N hours', () => {
    const one = {
      ...shipment,
      deadline_at: '2026-12-01T00:00:00Z',
      hours_left: 1,
    };
    expect(renderNotification('shipment.label_deadline', one, 'es')).toEqual({
      title: 'Genera la guía de tu venta',
      body: 'Si no generas la guía en 1 hora, cancelaremos la venta y reembolsaremos al comprador.',
    });
    expect(
      renderNotification(
        'shipment.label_deadline',
        { ...one, hours_left: 6 },
        'es',
      )?.body,
    ).toBe(
      'Si no generas la guía en 6 horas, cancelaremos la venta y reembolsaremos al comprador.',
    );
    expect(renderNotification('shipment.label_deadline', one, 'en')).toEqual({
      title: 'Generate the label for your sale',
      body: "If you don't generate the label within 1 hour, we'll cancel the sale and refund the buyer.",
    });
    expect(
      renderNotification(
        'shipment.label_deadline',
        { ...one, hours_left: 6 },
        'en',
      )?.body,
    ).toBe(
      "If you don't generate the label within 6 hours, we'll cancel the sale and refund the buyer.",
    );
  });

  it('shipment.in_transit in es and en', () => {
    const payload = { ...shipment, recipient_role: 'buyer' };
    expect(renderNotification('shipment.in_transit', payload, 'es')).toEqual({
      title: 'Tu envío va en camino',
      body: 'La paquetería ya lleva un envío de tu pedido. Puedes seguirlo desde tu pedido.',
    });
    expect(renderNotification('shipment.in_transit', payload, 'en')).toEqual({
      title: 'Your shipment is on its way',
      body: 'The carrier has picked up a shipment from your order. You can track it from your order.',
    });
  });

  it('shipment.delivered with the report window, plural and singular', () => {
    const payload = {
      ...shipment,
      recipient_role: 'buyer',
      report_window_hours: 48,
    };
    expect(renderNotification('shipment.delivered', payload, 'es')).toEqual({
      title: 'Tu envío fue entregado',
      body: 'Revisa tus productos. Tienes 48 horas desde la entrega para reportar un problema.',
    });
    expect(renderNotification('shipment.delivered', payload, 'en')).toEqual({
      title: 'Your shipment was delivered',
      body: 'Check your products. You have 48 hours from delivery to report a problem.',
    });
    expect(
      renderNotification(
        'shipment.delivered',
        { ...payload, report_window_hours: 1 },
        'es',
      )?.body,
    ).toBe(
      'Revisa tus productos. Tienes 1 hora desde la entrega para reportar un problema.',
    );
  });

  it('shipment.payout_blocked: first notice and reminder, every reason group, formatted amount', () => {
    const payload = {
      ...shipment,
      amount_cents: 123450,
      currency: 'mxn',
      block_reason: 'onboarding_rejected',
      reminder_stage: 0,
      is_reminder: false,
    };
    expect(
      renderNotification('shipment.payout_blocked', payload, 'es'),
    ).toEqual({
      title: 'No podemos enviarte el pago de una venta',
      body: 'Stripe rechazó tu cuenta de cobro. Revisa tu configuración de pagos para recibir $1,234.50 MXN.',
    });
    expect(
      renderNotification('shipment.payout_blocked', payload, 'en'),
    ).toEqual({
      title: "We can't send you the payment for a sale",
      body: 'Stripe rejected your payout account. Check your payment setup to receive MX$1,234.50.',
    });
    const reminder = { ...payload, is_reminder: true };
    expect(
      renderNotification('shipment.payout_blocked', reminder, 'es')?.title,
    ).toBe('Tu pago sigue retenido');
    expect(
      renderNotification('shipment.payout_blocked', reminder, 'en')?.title,
    ).toBe('Your payment is still on hold');
    expect(
      renderNotification(
        'shipment.payout_blocked',
        { ...payload, block_reason: 'onboarding_pending' },
        'es',
      )?.body,
    ).toBe(
      'Stripe necesita más datos de tu cuenta de cobro. Revisa tu configuración de pagos para recibir $1,234.50 MXN.',
    );
    expect(
      renderNotification(
        'shipment.payout_blocked',
        { ...payload, block_reason: 'payouts_disabled' },
        'en',
      )?.body,
    ).toBe(
      'Stripe paused payouts to your account. Check your payment setup to receive MX$1,234.50.',
    );
    for (const reason of [
      'errored',
      'verification_failed',
      'tokenized_account_number_deactivated',
    ]) {
      expect(
        renderNotification(
          'shipment.payout_blocked',
          { ...payload, block_reason: reason },
          'es',
        )?.body,
      ).toBe(
        'Tu cuenta bancaria tiene un problema. Revisa tu configuración de pagos para recibir $1,234.50 MXN.',
      );
    }
  });
});

describe('renderNotification: no rendering', () => {
  it('returns null for a kind outside phase 1 (stored text is used instead)', () => {
    expect(
      renderNotification('dispute.opened', { recipient_role: 'seller' }, 'es'),
    ).toBeNull();
    expect(renderNotification(null, {}, 'en')).toBeNull();
    expect(renderNotification('constructor', {}, 'en')).toBeNull();
  });

  it('returns null for a malformed payload', () => {
    expect(renderNotification('product.available', null, 'es')).toBeNull();
    expect(
      renderNotification('product.available', { product_name: 5 }, 'es'),
    ).toBeNull();
    expect(
      renderNotification(
        'product.interest',
        { product_name: 'X', milestone: 0, next_step: null },
        'es',
      ),
    ).toBeNull();
    expect(
      renderNotification(
        'product.interest',
        { product_name: 'X', milestone: 1, next_step: 'other' },
        'es',
      ),
    ).toBeNull();
    expect(
      renderNotification(
        'product.approved_with_note',
        { product_name: 'X' },
        'es',
      ),
    ).toBeNull();
    expect(
      renderNotification('shipment.label_deadline', { hours_left: '6' }, 'es'),
    ).toBeNull();
    expect(
      renderNotification(
        'shipment.delivered',
        { report_window_hours: 0 },
        'es',
      ),
    ).toBeNull();
    expect(
      renderNotification(
        'shipment.payout_blocked',
        {
          amount_cents: 100,
          currency: 'usd',
          block_reason: 'errored',
          is_reminder: false,
        },
        'es',
      ),
    ).toBeNull();
    expect(renderNotification('shipment.in_transit', 'x', 'es')).toBeNull();
  });

  it('renders English for a locale other than es', () => {
    expect(renderNotification('shipment.in_transit', {}, 'fr')?.title).toBe(
      'Your shipment is on its way',
    );
  });
});
