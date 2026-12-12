# Backlog fixes, batch 2: #78 + #72, #51, #62

Status: closed

Branch `fix/backlog-batch-2`. Three independent mobile fixes, none in the disputes module; each lands in its own commit.

## Specs

- S1 (#78): "The English and Spanish versions of two locale files no longer have the same keys [...] `checkout.json`: in English, `validation` and `dialogs` are nested inside `actions` [...] while in Spanish they sit at the top level [...]. `errors.stockTitle` and `errors.stockMsg` exist only in Spanish. `common.json`: `actions.goBack` exists only in Spanish." "The fix is to move the English keys to the same paths as Spanish, add the missing English strings, and add a parity test for every locale file so the next drift fails CI."
- S2 (#72): "Several mobile screens call translation keys in the `common` namespace that do not exist in the locale files, so the user sees the raw key". Listed call sites: `app/(tabs)/profile.tsx:157` and `app/profile/edit.tsx:87` (`common:cancel`, existing key is `common:dialog.cancel`); `app/sell/images.tsx:74` (`common:actions.cancel`); `app/product/[id].tsx:117` (`common:actions.goBack`, English only); `app/product/[id].tsx:206` (`common:states.unknown`); `components/features/search/FilterModal.tsx:275` (`common:actions.retry`); `components/features/sell/DynamicSpecField.tsx:123` (`common:errors.required`); `components/features/sell/SellDetailsForm.tsx:182` (`common:select`). Every one shows text in English and Spanish.
- S3 (#51): "Opening a product from a list never shows the product instantly from cache [...] `useProduct` tries to reuse the listing already loaded by a list (`placeholderData`) with `queryClient.getQueryData(['products'])`, an exact-key lookup. No list is ever cached under `['products']`". "The same key also includes options that do not change the data, such as `enabled`, so the same list can end up under more than one cache entry." Prefix users `useProductManagement.ts:88` and `:162` (`['products']`) must keep working.
- S4 (#62): "The shipment banner in the order detail (`OrderActionCard`) picks its text from the **order** status before the **shipment** status." "A cancelled shipment inside an order whose status is `dispute` (another shipment has a dispute) shows the dispute copy instead of the cancelled banner". "The order-level `refunded` branch [...] is checked before the cancelled branch, so a seller of a cancelled shipment in an order marked `refunded` would read the dispute text." A cancelled shipment always shows its cancelled banner.

## Tasks

- [x] T1 (S1, S2; worker): locale keys and call sites; one parity test over every locale file pair. Commit bb769c4 (amended). Evidence L5.
- [x] T2 (S3; worker): `useProducts` query key and `useProduct` placeholder lookup. Commit 2fa8300. Evidence L3.
- [x] T3 (S4; worker): `OrderActionCard` banner precedence by shipment status. Commit 81332ac. Evidence L4.

## Log

- L1: "OKey master que recoemindas? digo esta seison es para fixes, podemos meter mas o que opinas?" Maintainer selected "#78 + #72 (i18n + test de paridad), #51 (caché de página de producto), #62 (banner de orden multi-vendedor)".
- L2: Out of scope for this batch (disputes audit, product decisions, own modules): #59, #58, #54, #25, #64, #49, #67, #69, #70, #68, #33, #46, #55, #52.
- L3: T2 evidence. Key is now `['products', { sellerId, limit, verifiedOnly, statuses (sorted) }]`, without `enabled`; `findCachedProduct` searches every entry under the `'products'` prefix (plain lists and infinite-query pages, ignores other shapes). RED: both new test files failed on the missing module; GREEN 8/8. eslint clean, no typecheck diagnostics in touched files. Out-of-scope finding filed as #82: `useProductManagement` optimistic delete and rollback use the exact key `['products']`, so they never touch any list.
- L4: T3 evidence. `resolveOrderBannerKind` (pure) checks the shipment status first; `getBannerMessage` puts the cancelled branch before the order-level `dispute` and `refunded` branches; the banner shows for a cancelled shipment in a `dispute` order. RED 3 failures with the old order; GREEN 8/8. The existing `tests/orders/__tests__/cancelledShipmentBanner.test.ts` pinned the old `order.status !== 'dispute'` text; updated by the parent to assert the new rule. `bun test apps/frontend/tests/orders apps/frontend/components/features/orders`: 192/192. eslint: 4 pre-existing `no-explicit-any` errors in untouched lines of `OrderActionCard.tsx`.
- L5: T1 evidence. RED: `commonKeyUsage.test.ts` listed 17 unresolved keys (all 8 #72 call sites); `localeParity.test.ts` failed for 11 files. GREEN: 20/20; `bun test apps/frontend` 1211/1211; pre-commit full suite 4261/4261. Beyond S1-S2 the parity test fixed drift in address, auth (`guestScreen.joinMsg`, which `profile.tsx` reads), home (English editorial cards used `query` but the code reads `params`, so English card searches were broken), notifications, orders, search and verify; removed only keys nothing reads (en `home.publisher.*`, es top-level `auth.googleSignInErrorTitle`, es empty `home.notifications`), checked by grep.
