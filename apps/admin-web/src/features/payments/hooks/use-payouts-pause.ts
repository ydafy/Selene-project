import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { fetchPayoutsPause, setPayoutsPause } from '../lib/payouts-pause-api';
import { payoutsPauseErrorMessage } from '../logic/payouts-pause';
import { writePayoutsPauseCache } from '../logic/payouts-pause-cache';
import { PAYOUTS_PAUSE_KEY } from './payment-query-keys';

/** Reads the emergency payout pause and turns it on or off (#777). */
export function usePayoutsPause() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: PAYOUTS_PAUSE_KEY,
    queryFn: fetchPayoutsPause,
  });
  const mutation = useMutation({
    mutationFn: setPayoutsPause,
    onSuccess: async (state) => {
      await writePayoutsPauseCache(queryClient, state);
      toast.success(
        state.paused
          ? 'Pagos a vendedores pausados.'
          : 'Pagos a vendedores reanudados.',
      );
    },
    // A refused change (a resume whose pause changed, PAYOUTS_PAUSE_CHANGED,
    // included) rereads the pause, so the panel shows the stored one.
    onError: async (error) => {
      toast.error(payoutsPauseErrorMessage(error));
      await queryClient.invalidateQueries({ queryKey: PAYOUTS_PAUSE_KEY });
    },
  });

  return {
    state: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    isSaving: mutation.isPending,
    pause: async (reason: string) => {
      await mutation.mutateAsync({ paused: true, reason });
    },
    /** Ends the pause that started at `pausedAt`, the one the admin confirmed. */
    resume: async (pausedAt: string) => {
      await mutation.mutateAsync({ paused: false, pausedAt });
    },
  };
}
