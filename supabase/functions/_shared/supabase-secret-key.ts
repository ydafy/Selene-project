// The privileged Supabase key for server clients: the `default` secret key that the runtime injects
// in SUPABASE_SECRET_KEYS as JSON keyed by name (#398). It replaces the legacy service_role JWT.
// A secret key is not a JWT: use it through supabase-js (the API gateway accepts how it sends the key),
// and never hand-build a request that sends it as `Authorization: Bearer` to an Edge Function.
// Fails closed: anything but a well-formed `sb_secret_` key returns undefined, so the caller answers
// its usual server configuration error. Never logs the variable or the key.
const SECRET_KEY_PREFIX = 'sb_secret_';
const PUBLISHABLE_KEY_PREFIX = 'sb_publishable_';

type GetEnv = (name: string) => string | undefined;
const denoEnv: GetEnv = (name) => Deno.env.get(name);

function readDefaultKey(
  getEnv: GetEnv,
  variable: string,
  prefix: string,
): string | undefined {
  const raw = getEnv(variable);
  if (!raw) return undefined;

  let keys: unknown;
  try {
    keys = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof keys !== 'object' || keys === null || Array.isArray(keys)) {
    return undefined;
  }

  const key = (keys as Record<string, unknown>).default;
  return typeof key === 'string' &&
    key.startsWith(prefix) &&
    key.length > prefix.length
    ? key
    : undefined;
}

export function readSupabaseSecretKey(
  getEnv: GetEnv = denoEnv,
): string | undefined {
  return readDefaultKey(getEnv, 'SUPABASE_SECRET_KEYS', SECRET_KEY_PREFIX);
}

// The `default` publishable key from SUPABASE_PUBLISHABLE_KEYS, for a client that acts with the
// caller's own session (their access token as the bearer), so RLS and `is_admin()` see the caller.
export function readSupabasePublishableKey(
  getEnv: GetEnv = denoEnv,
): string | undefined {
  return readDefaultKey(
    getEnv,
    'SUPABASE_PUBLISHABLE_KEYS',
    PUBLISHABLE_KEY_PREFIX,
  );
}
