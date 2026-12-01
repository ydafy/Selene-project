import type { Enums, Notification } from '@selene/types';
import type { MaterialDesignIconsIconName } from '@react-native-vector-icons/material-design-icons';

type Presentation = {
  icon: MaterialDesignIconsIconName;
  accent: 'primary' | 'success' | 'error';
  state:
    | 'generic'
    | 'purchase'
    | 'sale'
    | 'cancellation'
    | 'refund'
    | 'dispute'
    | 'listing'
    | 'return'
    | 'shipment';
};

type CatalogueEntry = Partial<
  Record<
    'buyer' | 'seller',
    readonly [
      MaterialDesignIconsIconName,
      Presentation['accent'],
      Presentation['state'],
    ]
  >
>;

// Keyed by the database enum (#652): a new event kind without presentation fails typecheck.
const catalogue = {
  'order.payment_confirmed': {
    buyer: ['cart-check', 'success', 'purchase'],
    seller: ['storefront-outline', 'primary', 'sale'],
  },
  'shipment.cancelled': {
    buyer: ['package-variant-closed-remove', 'primary', 'cancellation'],
    seller: ['package-variant-closed-remove', 'primary', 'cancellation'],
  },
  'shipment.refund_failed': { buyer: ['cash-refund', 'error', 'refund'] },
  'dispute.opened': {
    buyer: ['file-document-outline', 'primary', 'dispute'],
    seller: ['file-document-outline', 'primary', 'dispute'],
  },
  'dispute.verdict': {
    buyer: ['file-check-outline', 'primary', 'dispute'],
    seller: ['file-check-outline', 'primary', 'dispute'],
  },
  'product.approved': {
    seller: ['check-circle-outline', 'success', 'listing'],
  },
  'product.approved_with_note': {
    seller: ['check-circle-outline', 'success', 'listing'],
  },
  'product.rejected': { seller: ['pencil-outline', 'primary', 'listing'] },
  'product.available': {
    buyer: ['check-circle-outline', 'success', 'listing'],
  },
  'product.interest': { seller: ['heart-outline', 'primary', 'listing'] },
  'return.seller_evidence_submitted': {
    buyer: ['file-document-outline', 'primary', 'return'],
  },
  'return.delivered': {
    buyer: ['package-variant-closed-check', 'primary', 'return'],
    seller: ['package-variant-closed-check', 'primary', 'return'],
  },
  'shipment.in_transit': {
    buyer: ['truck-fast-outline', 'primary', 'shipment'],
  },
  'shipment.delivered': {
    buyer: ['package-variant-closed-check', 'success', 'shipment'],
  },
  'shipment.funds_released': { seller: ['cash-check', 'success', 'sale'] },
  'shipment.refunded': { buyer: ['cash-refund', 'success', 'refund'] },
  'shipment.label_deadline': {
    seller: ['clock-alert-outline', 'primary', 'shipment'],
  },
  'shipment.payout_blocked': { seller: ['cash-lock', 'primary', 'sale'] },
} as const satisfies Record<Enums<'notification_event_kind'>, CatalogueEntry>;

// Only catalogue kind/role pairs with a stable source key qualify as typed events.
export function getVerifiedEventIdentity(
  notification: Notification,
): { kind: keyof typeof catalogue; role: 'buyer' | 'seller' } | null {
  const row: Record<string, unknown> = notification;
  const {
    event_kind: kind,
    source_event_key: key,
    event_payload: payload,
  } = row;
  if (
    typeof kind !== 'string' ||
    !Object.prototype.hasOwnProperty.call(catalogue, kind) ||
    typeof key !== 'string' ||
    !key.startsWith(`${kind}:`) ||
    !key.slice(kind.length + 1).trim() ||
    payload === null ||
    typeof payload !== 'object' ||
    Array.isArray(payload)
  )
    return null;
  const role = (payload as Record<string, unknown>).recipient_role;
  if (role !== 'buyer' && role !== 'seller') return null;
  const approved = catalogue[kind as keyof typeof catalogue] as Partial<
    Record<'buyer' | 'seller', unknown>
  >;
  return approved[role] ? { kind: kind as keyof typeof catalogue, role } : null;
}

/** Runtime metadata is optional until the deployed notification schema is regenerated. */
export function getNotificationPresentation(
  notification: Notification,
): Presentation {
  const identity = getVerifiedEventIdentity(notification);
  if (identity) {
    const entry: CatalogueEntry = catalogue[identity.kind];
    const match = entry[identity.role]!;
    return { icon: match[0], accent: match[1], state: match[2] };
  }
  if (notification.type === 'error')
    return { icon: 'alert-circle-outline', accent: 'error', state: 'generic' };
  if (notification.type === 'success')
    return {
      icon: 'check-circle-outline',
      accent: 'success',
      state: 'generic',
    };
  if (notification.type === 'warning')
    return { icon: 'alert-outline', accent: 'primary', state: 'generic' };
  return { icon: 'bell-outline', accent: 'primary', state: 'generic' };
}
