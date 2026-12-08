import { LateCarrierActivityBucket } from './late-carrier-activity-bucket';
import { useUserContacts } from '@/shared/hooks/use-user-contacts';
import { contactThrough } from '@/shared/lib/user-contacts';
import { useOrderBuyers } from '../hooks/use-order-buyers';
import {
  useAcknowledgeLateCarrierActivity,
  useLateCarrierActivity,
} from '../hooks/use-late-carrier-activity';

/** Wires the late carrier activity query and acknowledgement into their bucket. */
export const LateCarrierActivityPanel = () => {
  const activity = useLateCarrierActivity();
  const acknowledger = useAcknowledgeLateCarrierActivity();
  const buyerIdFor = useOrderBuyers(activity.cases.map((item) => item.orderId));
  // One contacts read for the sellers and the buyers found, so it waits for the buyers.
  const contactFor = useUserContacts(
    activity.cases.flatMap((item) => {
      const buyer = buyerIdFor(item.orderId);
      return [item.sellerId, buyer.status === 'ready' ? buyer.id : null];
    }),
  );
  return (
    <LateCarrierActivityBucket
      cases={activity.cases}
      isLoading={activity.isLoading}
      isError={activity.isError}
      isAcknowledging={acknowledger.isPending}
      contactFor={contactFor}
      buyerContactFor={(orderId) =>
        contactThrough(buyerIdFor(orderId), contactFor)
      }
      onRetry={() => void activity.refetch()}
      onAcknowledge={acknowledger.acknowledge}
    />
  );
};
