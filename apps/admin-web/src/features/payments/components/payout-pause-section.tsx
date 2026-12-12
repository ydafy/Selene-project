import { usePayoutsPause } from '../hooks/use-payouts-pause';
import { PayoutPausePanel } from './payout-pause-control';

/** The payout pause panel wired to the server (#777). */
export const PayoutPauseSection = () => {
  const { state, isLoading, isError, isSaving, pause, resume } =
    usePayoutsPause();
  return (
    <PayoutPausePanel
      state={state}
      isLoading={isLoading}
      isError={isError}
      isSaving={isSaving}
      onPause={pause}
      onResume={resume}
    />
  );
};
