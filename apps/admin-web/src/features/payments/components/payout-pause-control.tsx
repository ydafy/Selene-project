import { useState } from 'react';
import { PauseCircle, PlayCircle } from 'lucide-react';
import { formatTime } from '@/shared/utils/format-date';
import { workbenchFocus } from '@/shared/ui/workbench-focus';
import {
  isConfirmingResume,
  PAUSE_REASON_MAX_LENGTH,
  validatePauseReason,
  type PayoutsPauseState,
} from '../logic/payouts-pause';
import { danger, secondary } from './overdue-payout-presentation';

interface PayoutPausePanelProps {
  state: PayoutsPauseState | undefined;
  isLoading: boolean;
  isError: boolean;
  isSaving: boolean;
  onPause: (reason: string) => Promise<void>;
  /** Resumes the pause that started at `pausedAt`, the one being confirmed. */
  onResume: (pausedAt: string) => Promise<void>;
}

const frame = 'rounded-2xl border p-4';

/**
 * The emergency pause for money sent to sellers (#777). While it is on, no
 * release or automatic payout sends money; buyer refunds keep working.
 */
export const PayoutPausePanel = ({
  state,
  isLoading,
  isError,
  isSaving,
  onPause,
  onResume,
}: PayoutPausePanelProps) => {
  const [writing, setWriting] = useState(false);
  const [confirmingResumeFor, setConfirmingResumeFor] = useState<string | null>(
    null,
  );
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);

  if (isLoading) {
    return (
      <p
        role="status"
        className={`${frame} border-white/5 bg-state-gray text-sm text-blue-light`}
      >
        Consultando la pausa de pagos...
      </p>
    );
  }

  // A failed refetch keeps the last state TanStack Query read: show it, so an
  // admin never loses a known pause or its resume button.
  if (!state) {
    return (
      <p
        role="alert"
        className={`${frame} border-fire/30 bg-fire/5 text-sm text-platinum`}
      >
        No se pudo leer la pausa de pagos. Si la configuración falta, los pagos
        a vendedores siguen detenidos.
      </p>
    );
  }

  const staleNote = isError ? (
    <p className="mt-2 text-xs text-fire">
      No se pudo actualizar el estado; se muestra la última lectura.
    </p>
  ) : null;

  if (state.paused) {
    const confirmingResume = isConfirmingResume(confirmingResumeFor, state);
    // isConfirmingResume ties the confirmation to the shown pause's start.
    const confirmedPausedAt = confirmingResume ? confirmingResumeFor : null;
    return (
      <section
        role="alert"
        aria-label="Pausa de pagos a vendedores"
        className={`${frame} border-amber-400/30 bg-amber-400/10`}
      >
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-sm font-bold text-amber-300">
              <PauseCircle size={16} aria-hidden />
              Pagos a vendedores pausados
            </p>
            <p className="mt-1 text-xs text-blue-light">
              Ninguna liberación ni pago automático envía dinero. Los reembolsos
              a compradores siguen funcionando.
            </p>
            <p className="mt-2 break-words text-sm text-platinum">
              {state.reason}
            </p>
            <p className="mt-1 text-xs text-blue-light">
              {state.pausedByUsername ? `@${state.pausedByUsername}` : 'Admin'}{' '}
              · {formatTime(state.pausedAt)}
            </p>
            {staleNote}
          </div>
          {confirmingResume ? (
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setConfirmingResumeFor(null)}
                className={secondary}
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => {
                  if (confirmedPausedAt === null) return;
                  void onResume(confirmedPausedAt)
                    .then(() => setConfirmingResumeFor(null))
                    .catch(() => undefined);
                }}
                className={secondary}
              >
                Confirmar: reanudar
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setConfirmingResumeFor(state.pausedAt)}
              className={`${secondary} inline-flex shrink-0 items-center gap-2`}
            >
              <PlayCircle size={14} aria-hidden />
              Reanudar pagos
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Pausa de pagos a vendedores"
      className={`${frame} border-white/5 bg-state-gray`}
    >
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <p className="text-sm font-semibold text-platinum">
            Pagos a vendedores activos
          </p>
          <p className="mt-1 text-xs text-blue-light">
            En una emergencia, pausa todas las liberaciones y pagos automáticos
            sin afectar los reembolsos.
          </p>
          {staleNote}
        </div>
        {!writing && (
          <button
            type="button"
            disabled={isSaving}
            onClick={() => setWriting(true)}
            className={secondary}
          >
            Pausar pagos
          </button>
        )}
      </div>
      {writing && (
        <form
          className="mt-3 space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            const checked = validatePauseReason(reason);
            if (!checked.ok) {
              setReasonError(checked.message);
              return;
            }
            void onPause(checked.reason)
              .then(() => {
                setWriting(false);
                setReason('');
              })
              .catch(() => undefined);
          }}
        >
          <label className="block text-xs font-semibold text-platinum">
            Motivo de la pausa
            <textarea
              value={reason}
              rows={3}
              maxLength={PAUSE_REASON_MAX_LENGTH}
              disabled={isSaving}
              aria-invalid={reasonError ? true : undefined}
              aria-describedby={
                reasonError ? 'payout-pause-reason-error' : undefined
              }
              onChange={(event) => {
                setReason(event.target.value);
                setReasonError(null);
              }}
              placeholder="Ej. Monto equivocado en la liberación de hoy; revisar antes de reanudar."
              className={`mt-1 w-full rounded-xl border border-white/10 bg-night px-3 py-2 text-sm text-platinum disabled:opacity-40 ${workbenchFocus}`}
            />
          </label>
          {reasonError && (
            <p id="payout-pause-reason-error" className="text-xs text-fire">
              {reasonError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => {
                setWriting(false);
                setReason('');
                setReasonError(null);
              }}
              className={secondary}
            >
              Cancelar
            </button>
            <button type="submit" disabled={isSaving} className={danger}>
              Confirmar pausa
            </button>
          </div>
        </form>
      )}
    </section>
  );
};
