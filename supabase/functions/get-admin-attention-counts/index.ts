import { createClient } from '../_shared/supabase-js.ts';
import {
  readSupabasePublishableKey,
  readSupabaseSecretKey,
} from '../_shared/supabase-secret-key.ts';

import type { Database } from '../../../packages/types/src/database.types.ts';
import { serveAdminWeb } from '../_shared/cors.ts';
import { reportMessage, withSentry } from '../_shared/sentry.ts';
import {
  createAdminAttentionCountsHandler,
  createSupabaseAdminAttentionCountsPorts,
} from './handler.ts';

const FUNCTION_NAME = 'get-admin-attention-counts';

const log = (
  level: 'INFO' | 'WARN' | 'ERROR',
  msg: string,
  data?: Record<string, unknown>,
) => {
  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      function: FUNCTION_NAME,
      level,
      msg,
      ...data,
    }),
  );
};

const serverUrl = () => {
  const url = Deno.env.get('SUPABASE_URL');
  if (!url) throw new Error('MISSING_SERVER_CONFIG');
  return url;
};

const NO_SESSION = { autoRefreshToken: false, persistSession: false };

// Lazy: a missing server config is a 500 for the request, not a crash at import time.
const getAdminClient = () => {
  const supabaseSecretKey = readSupabaseSecretKey();
  if (!supabaseSecretKey) throw new Error('MISSING_SERVER_CONFIG');
  return createClient<Database>(serverUrl(), supabaseSecretKey, {
    auth: NO_SESSION,
  });
};

// The caller's own session, so the admin views (filtered by is_admin()) see the admin.
const getCallerClient = (accessToken: string) => {
  const publishableKey = readSupabasePublishableKey();
  if (!publishableKey) throw new Error('MISSING_SERVER_CONFIG');
  return createClient<Database>(serverUrl(), publishableKey, {
    auth: NO_SESSION,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
};

const handler = createAdminAttentionCountsHandler({
  ...createSupabaseAdminAttentionCountsPorts(getAdminClient, getCallerClient),
  log,
  reportFailure: (queue) =>
    reportMessage('Admin attention source failed', {
      fingerprint: ['admin-attention-source-failed', FUNCTION_NAME, queue],
      tags: { edge_function: FUNCTION_NAME, code: queue },
    }),
});

serveAdminWeb(withSentry('get-admin-attention-counts', handler));
