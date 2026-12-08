import { LabelReconciliationsBucket } from './label-reconciliations-bucket';
import { useUserContacts } from '@/shared/hooks/use-user-contacts';
import {
  useLabelReconciliations,
  useResolveLabelReconciliation,
} from '../hooks/use-label-reconciliations';

/** Wires the stuck-label query and the resolution into their bucket. */
export const LabelReconciliationsPanel = () => {
  const reconciliations = useLabelReconciliations();
  const resolver = useResolveLabelReconciliation();
  const contactFor = useUserContacts(
    reconciliations.cases.flatMap((item) => [item.sellerId, item.buyerId]),
  );
  return (
    <LabelReconciliationsBucket
      cases={reconciliations.cases}
      isLoading={reconciliations.isLoading}
      isError={reconciliations.isError}
      isResolving={resolver.isPending}
      contactFor={contactFor}
      onRetry={() => void reconciliations.refetch()}
      onResolve={resolver.resolve}
    />
  );
};
