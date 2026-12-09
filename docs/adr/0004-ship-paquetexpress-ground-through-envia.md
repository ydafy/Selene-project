# 0004. Ship with Paquetexpress ground through Envia, with no carrier coverage promise

- Status: Accepted
- Date: 2026-09-21
- Issue: #936

## Context

Selene's catalog is used PC hardware. For used electrical and electronic equipment, Paquetexpress's acceptance policy ("SP1 Usados: Sólo robo") covers theft only, not damage. Envia's terms exclude used goods and electronic components, and Skydropx's SOS Protección excludes used and second-hand items and computers. In the Envia dashboard `ground` is door to door. The variants `ground_do` and `ground_od` have no public documentation and no proof that a branch accepts them. Sandbox tests check the label payload, not whether a Paquetexpress branch admits the package.

## Decision

- Envia is the shipping provider.
- The only V1 service is Paquetexpress `ground` in MXN. `system_settings_envia_tuple_check` allows only `envia_carrier = 'paquetexpress'` and `envia_service = 'ground'`, and `buildEnviaShipmentConfiguration` and `buildPaquetexpressGroundQuote` reject any other carrier, service, or rate. No cheapest-rate or carrier fallback exists ([`docs/specs/shipments.md`](../specs/shipments.md)).
- Selene never promises carrier insurance or carrier reimbursement in app copy, help, or terms. #944 tracks the copy that still does.
- Before public launch, one real label is handed in at a Paquetexpress branch ([`docs/go-live.md`](../go-live.md), "12. Verification").

## Alternatives considered

- **Move to Skydropx.** Its protection also excludes used goods. A claim closes 48 business hours after delivery, the item must be shipped to Skydropx in Monterrey, refunds come as Skydropx credit, and its API was being replaced. The move would rewrite seven shipping functions, about 3,830 lines with tests.
- **Use `ground_do` or `ground_od`.** Neither is documented or proven at a branch.

## Consequences

- No carrier pays for a lost or damaged package in Selene's catalog. #260 tracks that labels still buy Envia insurance, and #267 a Selene fund that pays carrier faults.
- Copy that promises carrier coverage is a bug.
- Real shipping is not ready for release until the branch handoff in `docs/go-live.md` is recorded.
