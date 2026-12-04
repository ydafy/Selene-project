// Reads this worktree's local Supabase stack for the real-backend E2E specs.
// Each worktree has its own ports and keys, so they come from `supabase status --env`.
// Refuses anything that is not a local URL: these specs write data.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface LocalStack {
  apiUrl: string;
  publishableKey: string;
  secretKey: string;
  dbUrl: string;
  // The project folder `supabase status` read, so owner SQL reaches the same stack.
  workdir: string;
}

const isLocalHost = (url: string) => {
  const { hostname } = new URL(url);
  return hostname === '127.0.0.1' || hostname === 'localhost';
};

export function parseLocalStack(
  statusEnv: string,
  workdir: string,
): LocalStack {
  const parsed = JSON.parse(statusEnv.trim()) as Record<string, unknown>;
  const read = (key: string) =>
    typeof parsed[key] === 'string' ? (parsed[key] as string) : '';
  const apiUrl = read('API_URL');
  const publishableKey = read('PUBLISHABLE_KEY');
  const secretKey = read('SECRET_KEY');
  const dbUrl = read('DB_URL');
  if (!apiUrl || !publishableKey || !secretKey || !dbUrl)
    throw new Error('LOCAL_STACK_NOT_RUNNING');

  if (!isLocalHost(apiUrl)) throw new Error('LOCAL_API_URL_REQUIRED');
  if (!isLocalHost(dbUrl)) throw new Error('LOCAL_DB_URL_REQUIRED');
  return { apiUrl, publishableKey, secretKey, dbUrl, workdir };
}

const CONFIG_FILES = ['config.toml', 'config.json', 'config.jsonc'];

// The nearest folder, from `start` up, whose supabase/ holds a config: the
// project `supabase status` would find by itself. Both CLI calls get it as
// --workdir, so SUPABASE_WORKDIR or a subfolder cannot split them (#511).
export function findProjectDir(
  start: string,
  exists: (path: string) => boolean = existsSync,
): string {
  for (let dir = start; ; dir = dirname(dir)) {
    if (CONFIG_FILES.some((name) => exists(join(dir, 'supabase', name))))
      return dir;
    if (dirname(dir) === dir) throw new Error('LOCAL_STACK_PROJECT_NOT_FOUND');
  }
}

export function readLocalStack(): LocalStack {
  const workdir = findProjectDir(process.cwd());
  let output: string;
  try {
    output = execFileSync(
      'supabase',
      ['status', '--env', '--workdir', workdir],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
  } catch {
    throw new Error(
      'LOCAL_STACK_NOT_RUNNING: run `supabase start` in this worktree.',
    );
  }
  return parseLocalStack(output, workdir);
}

// Runs one SQL statement as the database owner. service_role has no privilege on the
// tables only RPCs may reach (shipment_cancellation_operations and the Connect event
// tables), so fixture cleanup and assertions on them go through this connection.
// `supabase db query` without `--remote` targets the local stack of its project folder
// (CLI v3). It cannot take the stack's DB_URL (v3 treats a URL as a remote target), so
// --workdir pins it to the project `supabase status` read (#511).
function runOwnerSql(stack: LocalStack, sql: string): string {
  if (!isLocalHost(stack.dbUrl)) throw new Error('LOCAL_DB_URL_REQUIRED');
  return execFileSync(
    'supabase',
    ['db', 'query', '--workdir', stack.workdir, '-o', 'json', sql],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
}

export function ownerExec(stack: LocalStack, sql: string): void {
  runOwnerSql(stack, sql);
}

export function ownerQuery<T>(stack: LocalStack, sql: string): T[] {
  return (JSON.parse(runOwnerSql(stack, sql)) as { rows: T[] }).rows;
}

// Quotes a value for the SQL passed to ownerExec and ownerQuery.
export const sqlText = (value: string) => `'${value.replaceAll("'", "''")}'`;

// Deletes the cancellation operations of these shipments, except an operation that
// holds history no one may delete: a refund (with its refund_events), a refund
// escalation, a refund resolution, a carrier cancellation, a cancellation review, or a
// late carrier activity. Their triggers refuse DELETE, and no committing spec turns a
// guard trigger off, so such an operation, its shipment and its order stay until the
// next `supabase db reset`.
// Returns the shipment ids it kept.
export function deleteCancellationOperations(
  stack: LocalStack,
  shipmentIds: readonly string[],
): string[] {
  const list = shipmentIds.map(sqlText).join(', ');
  const kept = ownerQuery<{ shipment_id: string }>(
    stack,
    `SELECT o.shipment_id FROM public.shipment_cancellation_operations o
      WHERE o.shipment_id IN (${list})
        AND (EXISTS (SELECT 1 FROM public.refunds r WHERE r.cancellation_operation_id = o.shipment_id)
          OR EXISTS (SELECT 1 FROM public.shipment_refund_escalations e WHERE e.shipment_id = o.shipment_id)
          OR EXISTS (SELECT 1 FROM public.shipment_refund_resolutions s WHERE s.shipment_id = o.shipment_id)
          OR EXISTS (SELECT 1 FROM public.shipment_carrier_cancellations c WHERE c.shipment_id = o.shipment_id)
          OR EXISTS (SELECT 1 FROM public.shipment_cancellation_reviews v WHERE v.shipment_id = o.shipment_id)
          OR EXISTS (SELECT 1 FROM public.shipment_late_carrier_activities l WHERE l.shipment_id = o.shipment_id))`,
  ).map((row) => row.shipment_id);
  const removable = shipmentIds.filter((id) => !kept.includes(id));
  if (removable.length > 0)
    ownerExec(
      stack,
      `DELETE FROM public.shipment_cancellation_operations WHERE shipment_id IN (${removable.map(sqlText).join(', ')})`,
    );
  return kept;
}

// The error a spec raises when a previous run left its fixed fixture in place.
export const fixtureLeftover = (shipmentIds: readonly string[]) =>
  new Error(
    `E2E_FIXTURE_LEFTOVER: shipments ${shipmentIds.join(', ')} keep cancellation history from a previous run; run \`supabase db reset\` before \`bun run test:e2e:local\`.`,
  );
