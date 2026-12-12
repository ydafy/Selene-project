import { describe, expect, it } from 'bun:test';

import {
  PAUSE_REASON_MAX_LENGTH,
  isConfirmingResume,
  parsePayoutsPause,
  payoutsPauseErrorMessage,
  validatePauseReason,
} from './payouts-pause';
import { formatConnectPayoutReleaseError } from './connect-payout-release-errors';

const pausedRow = {
  paused: true,
  reason: 'Revisión de fraude',
  paused_at: '2026-12-08T18:30:00.000Z',
  paused_by: 'admin-1',
  paused_by_username: 'ana',
};

describe('parsePayoutsPause (#777, S7)', () => {
  it('reads a paused state with its reason, author and date', () => {
    expect(parsePayoutsPause([pausedRow])).toEqual({
      paused: true,
      reason: 'Revisión de fraude',
      pausedAt: '2026-12-08T18:30:00.000Z',
      pausedByUsername: 'ana',
    });
  });

  it('reads a running state without details', () => {
    expect(
      parsePayoutsPause([
        {
          paused: false,
          reason: null,
          paused_at: null,
          paused_by: null,
          paused_by_username: null,
        },
      ]),
    ).toEqual({
      paused: false,
      reason: null,
      pausedAt: null,
      pausedByUsername: null,
    });
  });

  it('refuses an answer that is not exactly one row with a boolean state', () => {
    for (const invalid of [
      null,
      [],
      [pausedRow, pausedRow],
      [{ ...pausedRow, paused: 'true' }],
      pausedRow,
    ]) {
      expect(() => parsePayoutsPause(invalid)).toThrow(
        'PAYOUTS_PAUSE_RESULT_INVALID',
      );
    }
  });
});

describe('validatePauseReason', () => {
  it('trims the reason and accepts up to the server limit', () => {
    expect(validatePauseReason('  Revisión  ')).toEqual({
      ok: true,
      reason: 'Revisión',
    });
    expect(validatePauseReason('x'.repeat(PAUSE_REASON_MAX_LENGTH)).ok).toBe(
      true,
    );
  });

  it('asks for a reason when it is blank or too long', () => {
    expect(validatePauseReason('   ')).toEqual({
      ok: false,
      message: 'Escribe el motivo de la pausa.',
    });
    expect(validatePauseReason('x'.repeat(501))).toEqual({
      ok: false,
      message: 'El motivo admite hasta 500 caracteres.',
    });
  });
});

describe('payoutsPauseErrorMessage', () => {
  it('names each server refusal in Spanish', () => {
    expect(payoutsPauseErrorMessage(new Error('ADMIN_REQUIRED'))).toBe(
      'Solo un admin activo puede pausar o reanudar los pagos.',
    );
    expect(payoutsPauseErrorMessage(new Error('PAUSE_REASON_REQUIRED'))).toBe(
      'Escribe el motivo de la pausa.',
    );
    expect(payoutsPauseErrorMessage(new Error('PAUSE_REASON_TOO_LONG'))).toBe(
      'El motivo admite hasta 500 caracteres.',
    );
    expect(
      payoutsPauseErrorMessage(new Error('SYSTEM_SETTINGS_NOT_FOUND')),
    ).toBe(
      'Falta la configuración del sistema. Los pagos a vendedores siguen detenidos.',
    );
    expect(payoutsPauseErrorMessage(new Error('PAYOUTS_PAUSE_CHANGED'))).toBe(
      'La pausa cambió mientras confirmabas; revisa el estado antes de reanudar.',
    );
    expect(payoutsPauseErrorMessage(new Error('network down'))).toBe(
      'No se pudo cambiar la pausa de pagos. Intenta de nuevo.',
    );
  });
});

describe('formatConnectPayoutReleaseError with the payout pause', () => {
  it('says payouts are paused instead of the raw code', () => {
    expect(
      formatConnectPayoutReleaseError({
        success: false,
        error: 'PAYOUTS_PAUSED',
        code: 'payouts_paused',
        retryable: true,
      }),
    ).toBe(
      'Los pagos a vendedores están pausados. Reanúdalos en esta pantalla para liberar el pago.',
    );
  });
});

describe('isConfirmingResume (#777, S7)', () => {
  const pause = (pausedAt: string) => ({
    paused: true,
    reason: 'Revisión',
    pausedAt,
    pausedByUsername: 'ana',
  });

  it('keeps the confirmation open while the same pause is shown', () => {
    expect(
      isConfirmingResume(
        '2026-12-08T12:00:00.000Z',
        pause('2026-12-08T12:00:00.000Z'),
      ),
    ).toBe(true);
  });

  it('drops the confirmation opened for an earlier pause', () => {
    expect(
      isConfirmingResume(
        '2026-12-08T12:00:00.000Z',
        pause('2026-12-09T08:00:00.000Z'),
      ),
    ).toBe(false);
  });

  it('is closed when no confirmation was opened or payouts run', () => {
    expect(isConfirmingResume(null, pause('2026-12-08T12:00:00.000Z'))).toBe(
      false,
    );
    expect(
      isConfirmingResume('2026-12-08T12:00:00.000Z', {
        paused: false,
        reason: null,
        pausedAt: null,
        pausedByUsername: null,
      }),
    ).toBe(false);
  });
});
