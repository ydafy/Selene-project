# 0003. Charge the seller a shipping reserve frozen at publication

- Status: Accepted
- Date: 2026-09-10
- Issue: #936

## Context

The seller's payout has to be known when the listing is published, before any buyer address exists. The label cost depends mostly on the package preset's weight and dimensions, less on the destination. In July 2026 a global logistics risk fund was explored and closed as deferred, because it needed a ledger, reconciliation, and a re-quote before each label to cover a variance nobody had measured. The original decision called the reference destination a configured value. The code instead sends the fixed postal code `06500` from `apps/frontend/src/features/sell/hooks/use-shipping-quote.ts` and `supabase/functions/get-shipping-quote/handler.ts`, and no function reads `system_settings.listing_quote_reference_destination`. A September 2026 note proposed capping what Selene absorbs at MXN 10 to 20, but the code has no cap.

## Decision

- The seller always pays shipping. The buyer pays none.
- `get-shipping-quote` quotes Envia at publication from the seller's postal code to the reference destination `06500` (Mexico City), with the package preset's weight and dimensions.
- The seller's shipping reserve is the quote, plus `system_settings.shipping_buffer_cents`, plus `ceil(price_cents * insurance_rate)`. `validate_product_publication_economics` rejects any other amount.
- The product freezes the reserve and its rates at publication in `publication_shipping_reserve_cents`, `publication_commission_rate`, and `publication_insurance_rate`. A later change to `system_settings` never reprices it.
- The label cost never changes the seller's payout and never blocks the label. Selene keeps the reserve left after the label as shipping margin, and absorbs the difference when the label costs more. [`docs/specs/money-core.md`](../specs/money-core.md) records the two cases as `reserve_surplus` and `reserve_deficit`.
- Selene keeps no logistics risk fund, buffer ledger, or reserve balance.

## Alternatives considered

- **A global logistics risk fund.** Favorable differences would pay for shipments whose label cost more than their reserve. It needed a ledger, reconciliation, a re-quote before each label, and a policy for an empty fund. The change was closed as deferred on 2026-07-14.
- **A quote after the sale plus MXN 20, with carrier surcharges taken from the payout.** The payout would change after the sale. Checkout, labels, payouts, and cancellations were already built around the reserve at publication.
- **The seller measures the box.** It adds friction at publication that presets plus a buffer avoid.

## Consequences

- The seller sees one payout at publication, and it does not change after the sale.
- Selene carries every label cost above the reserve, with no cap.
- Moving the reference destination means changing `06500` in both files above, until `get-shipping-quote` reads `listing_quote_reference_destination`.
- #260 and #267 may turn the `insurance_rate` share of the reserve into an internal fund that pays carrier faults. That change comes with a record that replaces this one.
