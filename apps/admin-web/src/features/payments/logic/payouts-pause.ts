/**
 * The emergency pause for money sent to sellers (#777, odd/tasks/payout-emergency-pause.md
 * S3, S7). Any active admin turns it on with a reason or off; the server writes
 * the audit row and refuses everyone else.
 */

/** Same limit as `fn_admin_set_payouts_pause`; the server checks it again. */
export const PAUSE_REASON_MAX_LENGTH = 500;

export interface PayoutsPauseState {
  paused: boolean;
  reason: string | null;
  pausedAt: string | null;
  pausedByUsername: string | null;
}

const nullableString = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;

/** One row from `fn_admin_get_payouts_pause` or `fn_admin_set_payouts_pause`. */
export function parsePayoutsPause(data: unknown): PayoutsPauseState {
  const row = Array.isArray(data) && data.length === 1 ? data[0] : null;
  if (
    !row ||
    typeof row !== 'object' ||
    typeof (row as { paused?: unknown }).paused !== 'boolean'
  ) {
    throw new Error('PAYOUTS_PAUSE_RESULT_INVALID');
  }
  const record = row as Record<string, unknown>;
  return {
    paused: record.paused as boolean,
    reason: nullableString(record.reason),
    pausedAt: nullableString(record.paused_at),
    pausedByUsername: nullableString(record.paused_by_username),
  };
}

const REASON_REQUIRED = 'Escribe el motivo de la pausa.';
const REASON_TOO_LONG = `El motivo admite hasta ${PAUSE_REASON_MAX_LENGTH} caracteres.`;

export function validatePauseReason(
  input: string,
): { ok: true; reason: string } | { ok: false; message: string } {
  const reason = input.trim();
  if (!reason) return { ok: false, message: REASON_REQUIRED };
  if (reason.length > PAUSE_REASON_MAX_LENGTH) {
    return { ok: false, message: REASON_TOO_LONG };
  }
  return { ok: true, reason };
}

const SERVER_MESSAGES: Record<string, string> = {
  ADMIN_REQUIRED: 'Solo un admin activo puede pausar o reanudar los pagos.',
  PAUSE_REASON_REQUIRED: REASON_REQUIRED,
  PAUSE_REASON_TOO_LONG: REASON_TOO_LONG,
  PAYOUTS_PAUSE_CHANGED:
    'La pausa cambió mientras confirmabas; revisa el estado antes de reanudar.',
  SYSTEM_SETTINGS_NOT_FOUND:
    'Falta la configuración del sistema. Los pagos a vendedores siguen detenidos.',
};

/**
 * The resume confirmation belongs to the pause it was opened for, named by
 * its start time. A later pause starts with its own first step (#777).
 */
export function isConfirmingResume(
  confirmingFor: string | null,
  state: PayoutsPauseState,
): boolean {
  return (
    state.paused && confirmingFor !== null && confirmingFor === state.pausedAt
  );
}

export function payoutsPauseErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  return (
    SERVER_MESSAGES[message] ??
    'No se pudo cambiar la pausa de pagos. Intenta de nuevo.'
  );
}
