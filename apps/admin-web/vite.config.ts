import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { execSync } from 'node:child_process';

/** The built commit: Vercel's variable, else local git, else `unknown`. */
function builtCommit(): string {
  if (process.env.VERCEL_GIT_COMMIT_SHA)
    return process.env.VERCEL_GIT_COMMIT_SHA;
  try {
    return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

/**
 * Source map upload to Sentry (odd/tasks/admin-web-sentry.md, S7). Runs only
 * when the build has `SENTRY_AUTH_TOKEN`: maps are built `hidden` (no
 * `sourceMappingURL` in the bundle), uploaded with debug ids, and deleted from
 * `dist/` so the site never serves them. Events carry no release (#732).
 * The plugin always resolves a release name for the upload, defaulting to
 * the bare commit SHA; release names are global per organization, so it is
 * prefixed `selene-admin-web@` and commits are never set on it.
 * `SENTRY_PROJECT` picks the project; production builds set
 * `selene-admin-web-prod` (docs/observability.md).
 */
function sentrySourceMaps(
  authToken: string | undefined,
  project: string | undefined,
) {
  if (!authToken) return { plugins: [], sourcemap: false as const };
  return {
    plugins: [
      sentryVitePlugin({
        org: 'selene-ze',
        project: project || 'selene-admin-web',
        authToken,
        telemetry: false,
        release: {
          name: `selene-admin-web@${builtCommit()}`,
          create: false,
          finalize: false,
          inject: false,
          setCommits: false,
        },
        sourcemaps: { filesToDeleteAfterUpload: ['./dist/**/*.map'] },
      }),
    ],
    sourcemap: 'hidden' as const,
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // 1. Cargamos variables tanto locales como del sistema de Vercel
  const env = loadEnv(mode, process.cwd(), '');
  const sentry = sentrySourceMaps(
    env.SENTRY_AUTH_TOKEN || process.env.SENTRY_AUTH_TOKEN,
    env.SENTRY_PROJECT || process.env.SENTRY_PROJECT,
  );

  return {
    // Sentry's plugin goes last so it sees the final bundle.
    plugins: [react(), tailwindcss(), ...sentry.plugins],
    build: { sourcemap: sentry.sourcemap },
    // `@/` resolves from the `paths` in tsconfig.app.json.
    resolve: { tsconfigPaths: true },
    // 2. INYECCIÓN FORZADA: Garantiza que Vercel nunca las deje en 'undefined'
    define: {
      'import.meta.env.VITE_SUPABASE_URL': JSON.stringify(
        env.VITE_SUPABASE_URL || process.env.VITE_SUPABASE_URL || '',
      ),
      'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(
        env.VITE_SUPABASE_PUBLISHABLE_KEY ||
          process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
          '',
      ),
    },
  };
});
