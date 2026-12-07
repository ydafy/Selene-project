// The Sentry release of this deploy. deploy-staging.yml overwrites this file
// right before `supabase functions deploy` with
// `selene-edge-functions@<commit sha>`. Never commit a value:
// scripts/guards/sentry-release-placeholder.test.ts fails if you do
// (odd/tasks/sentry-releases.md S1).
export const RELEASE: string | undefined = undefined;
