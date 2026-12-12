import type { ReleaseConnectPayoutResponse } from '@selene/types';

const formatMxnCents = (amountCents: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'MXN',
    currencyDisplay: 'code',
  })
    .format(amountCents / 100)
    .replace(/\s+/g, ' ');

export function formatConnectPayoutReleaseError(
  response: Extract<ReleaseConnectPayoutResponse, { success: false }>,
) {
  if (response.code === 'payouts_paused') {
    return 'Los pagos a vendedores están pausados. Reanúdalos en esta pantalla para liberar el pago.';
  }
  if (response.code !== 'stripe_balance_insufficient') {
    return response.error;
  }

  const required = response.required_amount_cents;
  const available = response.available_amount_cents;
  const amounts =
    typeof required === 'number' && typeof available === 'number'
      ? ` Se necesitan ${formatMxnCents(required)}; hay ${formatMxnCents(available)} disponibles.`
      : '';

  return `Los fondos aún no están disponibles en Stripe. Intenta de nuevo cuando lo estén.${amounts}`;
}
