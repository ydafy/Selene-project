# 0005. Explain the seller's payout in words, not as deductions

- Status: Accepted
- Date: 2026-10-21
- Issue: #936

## Context

The sell form shows what the seller receives after the commission and the shipping reserve ([0003](0003-seller-pays-a-frozen-shipping-reserve.md)). A table of deductions with minus signs shows each cost as money the seller loses. The maintainer decided against it for that reason. The original copy said the insurance offers a refund. The help dialog now says "abre un reporte y lo revisamos", but `shippingInsuranceDescription` still promises a refund (#944).

## Decision

- The sell form shows one amount, **Tú recibes**, with no per-line amounts or minus signs for the commission, shipping, or insurance.
- Its help dialog (`youReceiveHelpDescription` in `apps/frontend/src/shared/i18n/locales/*/sell.json`) names each cost in one short line, in words.
- The commission percent comes from `system_settings.service_fee_pct` through `resolveCommissionPercent`. When the rate is missing, the `youReceiveHelpDescriptionNoRate` variant leaves the percent out.
- The copy stays short and does not refer the seller to the terms and conditions.
- `apps/frontend/src/features/sell/components/sell-details-form.you-receive-help.test.ts` pins the copy in Spanish and English.

## Alternatives considered

- **An itemized list of deductions.** It showed every cost as a loss.
- **"Bajo Términos y Condiciones" in the copy.** The maintainer found it made Selene look cheap.

## Consequences

- The seller cannot check the arithmetic on the form. The help dialog explains which costs the amount includes.
- A change to a cost changes the copy in both locales and the test.
- Copy about insurance never promises carrier coverage ([0004](0004-ship-paquetexpress-ground-through-envia.md)).
