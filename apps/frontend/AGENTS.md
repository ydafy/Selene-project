# Frontend guide

Expo React Native app. Read `docs/conventions.md` first for structure, naming, and test placement.

## Styling

- Style with Restyle, not NativeWind. The theme is `apps/frontend/src/shared/theme/index.ts` (`createTheme`) with tokens in `src/shared/theme/tokens.ts`. Primitives such as `Box` and `Text` live in `src/shared/ui/base.ts`.
- `DESIGN.md` describes how the UI should look.

## Strings

- Every user-facing string goes through i18n, in English and Spanish: `src/shared/i18n/locales/en` and `src/shared/i18n/locales/es`.
- Locale parity tests (`src/shared/i18n/*locale-parity.test.ts`) fail when the two languages differ.

## Dependencies and types

- Run `expo install` from `apps/frontend`, never from the repository root.
- Import database types from `@selene/types`.
- A feature never imports another feature (`docs/conventions.md`, "Dependency direction"). `bun run lint` enforces it.

## Tests and checks

- Run the touched tests with `bun test <path>`.
- `bun test` cannot load `react-native` or `expo` unless the test mocks them with `mock.module`. Put label, accessibility and formatting logic in a pure helper in `src/features/<domain>/logic/` that takes `t` as a typed parameter, and test it with a fake translator (`src/features/sell/logic/wizard-a11y.ts`). A test that mounts a component mocks `react-native` in a child Bun process (`src/features/notifications/components/notification-item.mount.test.tsx`).
- A helper's translator type declares two call shapes: `{ (key: string): string; (key: string, options: Record<string, unknown>): string }`. i18next 27 types `TFunction` as a union of argument tuples, so a single `(key: string, options?: Record<string, unknown>) => string` signature does not accept it (TS2345).
- Lint with `bun run lint`. It passes with zero errors; keep it that way.
- Typecheck with `bun run --filter @selene/frontend typecheck`. It passes with zero errors; keep it that way.
- A change to a native package needs a device check on a new development build: run `bun run dev:install` from the repository root. It builds on EAS (or reuses a build with the same native fingerprint) and installs it. `eas` is not installed globally; the root scripts run `bunx eas-cli`. A local `npx expo run:android` also needs the gitignored `apps/frontend/google-services.json` (#413).
