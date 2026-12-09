/**
 * @file supabase/functions/cron-watchdog/index.ts
 *
 * Cron-invoked watchdog (every 15 minutes, authenticated by `x-cron-secret`).
 * Reads pg_cron health through `fn_cron_health()` and reports each unhealthy job
 * to Sentry as an error. When the project sets `SENTRY_CRON_MONITOR=on`, the run
 * itself is a Sentry Cron Monitor, so a missed or failed watchdog run alerts too.
 * See odd/tasks/sentry-observability.md (L12, S8).
 * Then reports `internal.ops_failures`: rows of the same source, code and
 * subject fold into one failure, reported once and again at most every 24 h
 * with a count, and marked only after Sentry acknowledged it
 * (`fn_ops_failures_sync`, `fn_ops_failures_mark_reported`; #913).
 * A lasting condition (failed, overdue, unsupported-schedule) is reported once
 * per change and again every 24 h (`fn_cron_watch_sync`), and marked only after
 * Sentry acknowledged it (`fn_cron_watch_mark_reported`; S9, #620). Each
 * pg_net HTTP failure goes through the same state (#858): once Sentry accepted
 * a failure, the stateful path does not report it again. A jobname shared by
 * two active jobs, or a failed sync, reports failures directly on every run,
 * and two overlapping runs may both send a failure before either marks it.
 */
import { createClient } from '../_shared/supabase-js.ts';
import { readSupabaseSecretKey } from '../_shared/supabase-secret-key.ts';

import {
  reportMessage,
  reportMessagesDelivered,
  withMonitor,
  withSentry,
} from '../_shared/sentry.ts';
import {
  createCronWatchdogHandler,
  type CronWatchAction,
  type OpsFailureReport,
} from './handler.ts';
import type { CronHealthRow } from './health.ts';

const MONITOR_SLUG = 'cron-watchdog';
const MONITOR_CONFIG = {
  schedule: { type: 'crontab' as const, value: '*/15 * * * *' },
  checkinMargin: 5,
  maxRuntime: 5,
  timezone: 'UTC',
};

const MISSING_SERVER_CONFIG = {
  data: null,
  error: { message: 'MISSING_SERVER_CONFIG' },
} as const;

/** A service-role client, or null when the server config is missing. */
const createAdminClient = () => {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseSecretKey = readSupabaseSecretKey();
  if (!supabaseUrl || !supabaseSecretKey) return null;
  return createClient(supabaseUrl, supabaseSecretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
};

const handler = createCronWatchdogHandler({
  getCronSecret: () => Deno.env.get('CRON_SECRET'),
  now: () => new Date(),
  fetchCronHealth: async () => {
    const supabaseAdmin = createAdminClient();
    if (!supabaseAdmin) return MISSING_SERVER_CONFIG;
    const { data, error } = await supabaseAdmin.rpc('fn_cron_health');
    return { data: (data as CronHealthRow[] | null) ?? null, error };
  },
  syncCronWatch: async (jobs) => {
    const supabaseAdmin = createAdminClient();
    if (!supabaseAdmin) return MISSING_SERVER_CONFIG;
    const { data, error } = await supabaseAdmin.rpc('fn_cron_watch_sync', {
      p_jobs: jobs,
    });
    return { data: (data as CronWatchAction[] | null) ?? null, error };
  },
  reportCronReports: reportMessagesDelivered,
  markCronWatchReported: async (jobs) => {
    const supabaseAdmin = createAdminClient();
    if (!supabaseAdmin) return MISSING_SERVER_CONFIG;
    const { data, error } = await supabaseAdmin.rpc(
      'fn_cron_watch_mark_reported',
      { p_jobs: jobs },
    );
    return { data: typeof data === 'number' ? data : null, error };
  },
  syncOpsFailures: async (limit) => {
    const supabaseAdmin = createAdminClient();
    if (!supabaseAdmin) return MISSING_SERVER_CONFIG;
    const { data, error } = await supabaseAdmin.rpc('fn_ops_failures_sync', {
      p_limit: limit,
    });
    return { data: (data as OpsFailureReport[] | null) ?? null, error };
  },
  reportOpsFailures: reportMessagesDelivered,
  markOpsFailuresReported: async (marks) => {
    const supabaseAdmin = createAdminClient();
    if (!supabaseAdmin) return MISSING_SERVER_CONFIG;
    const { data, error } = await supabaseAdmin.rpc(
      'fn_ops_failures_mark_reported',
      { p_reports: marks },
    );
    return { data: typeof data === 'number' ? data : null, error };
  },
  reportMessage,
  runMonitored: (fn) => withMonitor(MONITOR_SLUG, MONITOR_CONFIG, fn),
  log: (message) => console.error(message),
  info: (message) => console.log(message),
});

Deno.serve(withSentry('cron-watchdog', handler));
