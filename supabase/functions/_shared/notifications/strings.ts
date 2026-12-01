/**
 * @file supabase/functions/_shared/notifications/strings.ts
 *
 * English and Spanish text of the notification kinds rendered from `event_kind` and
 * `event_payload` (#652, phase 1). Placeholders use the i18next `{{name}}` form and plurals the
 * `_one`/`_other` suffixes, so the app catalogue can be compared with these strings key by key.
 * The Spanish text is exactly what the SQL writers stored before they became event-only;
 * `payoutBlocked` equals `apps/frontend/src/shared/i18n/locales/{en,es}/notifications.json`.
 * The `Unnamed` variants render a notice whose `product_name` is missing or blank
 * (`products.name` accepts blank values).
 */

export type NotificationLocale = 'en' | 'es';

export const notificationStrings = {
  en: {
    hours_one: '{{count}} hour',
    hours_other: '{{count}} hours',
    productAvailable: {
      title: 'You can buy it now!',
      body: '{{productName}} is now available on Selene.',
      bodyUnnamed: 'A product you saved is now available on Selene.',
    },
    productInterest: {
      title_one: 'Your product is getting interest',
      title_other: '{{count}} people are interested!',
      lead_one: 'Someone saved your {{productName}} to their favorites.',
      lead_other:
        '{{count}} people saved your {{productName}} to their favorites.',
      leadUnnamed_one: 'Someone saved your product to their favorites.',
      leadUnnamed_other:
        '{{count}} people saved your product to their favorites.',
      nextStep: {
        send_evidence: 'Send your evidence to start selling it.',
        in_review: "We're reviewing it; we'll let you know when we're done.",
        activate_payments: 'Activate your payments to be able to sell it.',
      },
    },
    productRejected: {
      title: 'Product rejected',
      body: 'Your product "{{productName}}" was rejected. Reason: {{note}}',
      bodyUnnamed: 'Your product was rejected. Reason: {{note}}',
      noteMissing: 'Not specified by the administrator.',
    },
    productApprovedWithNote: {
      title: 'Product verified',
      body: 'Done! Your product "{{productName}}" is now for sale. Note from the administrator: {{note}}',
      bodyUnnamed:
        'Done! Your product is now for sale. Note from the administrator: {{note}}',
    },
    productApproved: {
      title: 'Product verified',
      body: 'Congratulations! Your product "{{productName}}" was approved by moderation.',
      bodyUnnamed: 'Congratulations! Your product was approved by moderation.',
    },
    labelDeadline: {
      title: 'Generate the label for your sale',
      body: "If you don't generate the label within {{hours}}, we'll cancel the sale and refund the buyer.",
    },
    inTransit: {
      title: 'Your shipment is on its way',
      body: 'The carrier has picked up a shipment from your order. You can track it from your order.',
    },
    delivered: {
      title: 'Your shipment was delivered',
      body: 'Check your products. You have {{hours}} from delivery to report a problem.',
    },
    payoutBlocked: {
      title: "We can't send you the payment for a sale",
      reminderTitle: 'Your payment is still on hold',
      messages: {
        onboardingRejected:
          'Stripe rejected your payout account. Check your payment setup to receive {{amount}}.',
        onboardingPending:
          'Stripe needs more details about your payout account. Check your payment setup to receive {{amount}}.',
        payoutsDisabled:
          'Stripe paused payouts to your account. Check your payment setup to receive {{amount}}.',
        bankAccount:
          'There is a problem with your bank account. Check your payment setup to receive {{amount}}.',
      },
    },
  },
  es: {
    hours_one: '{{count}} hora',
    hours_other: '{{count}} horas',
    productAvailable: {
      title: '¡Ya puedes comprarlo!',
      body: '{{productName}} ya está disponible en Selene.',
      bodyUnnamed: 'Un producto que guardaste ya está disponible en Selene.',
    },
    productInterest: {
      title_one: 'Tu producto genera interés',
      title_other: '¡Ya son {{count}} personas interesadas!',
      lead_one: 'Alguien guardó tu {{productName}} en favoritos.',
      lead_other:
        '{{count}} personas guardaron tu {{productName}} en favoritos.',
      leadUnnamed_one: 'Alguien guardó tu producto en favoritos.',
      leadUnnamed_other:
        '{{count}} personas guardaron tu producto en favoritos.',
      nextStep: {
        send_evidence: 'Envía tus pruebas para empezar a venderlo.',
        in_review: 'Lo estamos revisando; te avisaremos al terminar.',
        activate_payments: 'Activa tus pagos para poder venderlo.',
      },
    },
    productRejected: {
      title: 'Producto Rechazado',
      body: 'Tu producto "{{productName}}" ha sido rechazado. Motivo: {{note}}',
      bodyUnnamed: 'Tu producto ha sido rechazado. Motivo: {{note}}',
      noteMissing: 'No especificado por el administrador.',
    },
    productApprovedWithNote: {
      title: 'Producto Verificado',
      body: '¡Listo! Tu producto "{{productName}}" ya está a la venta. Nota del administrador: {{note}}',
      bodyUnnamed:
        '¡Listo! Tu producto ya está a la venta. Nota del administrador: {{note}}',
    },
    productApproved: {
      title: 'Producto Verificado',
      body: '¡Felicidades! Tu producto "{{productName}}" ha sido aprobado por moderación.',
      bodyUnnamed: '¡Felicidades! Tu producto ha sido aprobado por moderación.',
    },
    labelDeadline: {
      title: 'Genera la guía de tu venta',
      body: 'Si no generas la guía en {{hours}}, cancelaremos la venta y reembolsaremos al comprador.',
    },
    inTransit: {
      title: 'Tu envío va en camino',
      body: 'La paquetería ya lleva un envío de tu pedido. Puedes seguirlo desde tu pedido.',
    },
    delivered: {
      title: 'Tu envío fue entregado',
      body: 'Revisa tus productos. Tienes {{hours}} desde la entrega para reportar un problema.',
    },
    payoutBlocked: {
      title: 'No podemos enviarte el pago de una venta',
      reminderTitle: 'Tu pago sigue retenido',
      messages: {
        onboardingRejected:
          'Stripe rechazó tu cuenta de cobro. Revisa tu configuración de pagos para recibir {{amount}} MXN.',
        onboardingPending:
          'Stripe necesita más datos de tu cuenta de cobro. Revisa tu configuración de pagos para recibir {{amount}} MXN.',
        payoutsDisabled:
          'Stripe pausó los pagos a tu cuenta. Revisa tu configuración de pagos para recibir {{amount}} MXN.',
        bankAccount:
          'Tu cuenta bancaria tiene un problema. Revisa tu configuración de pagos para recibir {{amount}} MXN.',
      },
    },
  },
} as const;
