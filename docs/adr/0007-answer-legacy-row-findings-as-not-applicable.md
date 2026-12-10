# 0007. Answer legacy-row findings as not applicable

- Status: Accepted
- Date: 2026-12-07
- Issue: #648

## Context

[`AGENTS.md`](../../AGENTS.md) says that existing rows in Supabase and the Stripe sandbox are disposable test data, and forbids backfills and compatibility paths. Agents still spent days on safeguards for old rows: phase checks for dual writes, probes that compared old and new code, checks for legacy rows on staging, and review notes about rows without a backfill. That slowed roadmap #644, which rebuilds the database as if it were day one.

## Decision

- A review finding that concerns only legacy rows, or rows without a backfill, gets the reply "not applicable: disposable data", and its thread is resolved.
- No probe compares old and new code when the same pull request deletes the old code.
- No check looks for legacy-only rows on staging.
- The quality checks stay: the failing test first, native review, `bun run test:db`, `bun run verify:harnesses`, `bun run test:e2e:local`, and the Stripe loop when a webhook changes.
- Prefer fewer, larger pull requests when splitting does not shrink the largest part. Commits still follow the size target in `AGENTS.md`, "Git".

## Alternatives considered

- **Keep the safeguards for legacy rows.** They cost days per feature and protected rows nobody needs.

## Consequences

- A change is verified on fresh data (`supabase db reset` and the seed). An old row that breaks on a local stack or staging is deleted, not repaired.
- From the first real user in production (a sign-up or a listing, before any real payment), this record no longer holds, and a record that replaces it says how old rows are protected.
