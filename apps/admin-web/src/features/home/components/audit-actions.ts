/**
 * @file apps/admin-web/src/features/home/components/audit-actions.ts
 * @description Labels of the `admin_audit_logs` action types the activity feed shows.
 * `audit-actions.test.ts` lists every writer; add a label here when a new one appears.
 */

import {
  CheckCircle2,
  XCircle,
  RotateCcw,
  Package,
  BadgeCheck,
  UserCog,
  Activity,
  Eye,
  EyeOff,
  Mail,
  NotebookPen,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

export interface ActionMeta {
  icon: LucideIcon;
  /** Outcome colors only: forest for a good outcome, fire for a removal, neutral otherwise. */
  color: string;
  verb: string;
}

const ADMIN_ACTION_CONFIG: Record<string, ActionMeta> = {
  // ── Moderación de Productos ──
  PRODUCT_APPROVE: {
    icon: CheckCircle2,
    color: 'text-forest',
    verb: 'aprobó una publicación',
  },
  PRODUCT_REJECT: {
    icon: XCircle,
    color: 'text-fire',
    verb: 'rechazó una publicación',
  },
  PRODUCT_SOFT_DELETE: {
    icon: XCircle,
    color: 'text-fire',
    verb: 'eliminó una publicación',
  },
  PRODUCT_RESTORE: {
    icon: RotateCcw,
    color: 'text-blue-light',
    verb: 'restauró una publicación',
  },
  PRODUCT_UNLOCK: {
    icon: EyeOff,
    color: 'text-blue-light',
    verb: 'dejó de revisar una publicación',
  },

  // ── Arbitraje de Disputas ──
  DISPUTE_LOCK_ACQUIRED: {
    icon: Eye,
    color: 'text-blue-light',
    verb: 'empezó a revisar una disputa',
  },
  DISPUTE_UNLOCK: {
    icon: EyeOff,
    color: 'text-blue-light',
    verb: 'dejó de revisar una disputa',
  },
  DISPUTE_APPROVE_RETURN: {
    icon: Package,
    color: 'text-blue-light',
    verb: 'dio la razón al comprador y pidió que devuelva el paquete',
  },
  DISPUTE_RESOLVE_SELLER: {
    icon: CheckCircle2,
    color: 'text-forest',
    verb: 'resolvió una disputa a favor del vendedor',
  },

  // ── Gestión de Usuarios ──
  USER_VERIFICATION_TOGGLE: {
    icon: BadgeCheck,
    color: 'text-blue-light',
    verb: 'cambió el Sello de Verificación de un vendedor',
  },
  USER_STATUS_UPDATE: {
    icon: UserCog,
    color: 'text-blue-light',
    verb: 'cambió el estado de una cuenta',
  },
  USER_EMAIL_CHANGED: {
    icon: Mail,
    color: 'text-blue-light',
    verb: 'registró un cambio de correo en una cuenta',
  },

  // ── Pagos ──
  PAYOUT_HOLD_NOTED: {
    icon: NotebookPen,
    color: 'text-blue-light',
    verb: 'anotó por qué sigue retenido un pago al vendedor',
  },
  OVERDUE_PAYOUT_REFUND_CLAIMED: {
    icon: RotateCcw,
    color: 'text-blue-light',
    verb: 'empezó a reembolsar al comprador un pago vencido',
  },
  SHIPMENT_REFUND_RESOLVED: {
    icon: Wallet,
    color: 'text-forest',
    verb: 'resolvió un problema con un reembolso',
  },
};

/**
 * Action types the feed never shows. `DISPUTE_LOCK_RENEWED` fires each time an admin reopens a
 * dispute they already hold, so it repeats `DISPUTE_LOCK_ACQUIRED` without news for a person.
 */
export const HIDDEN_AUDIT_ACTIONS: readonly string[] = ['DISPUTE_LOCK_RENEWED'];

export const LABELED_AUDIT_ACTIONS: readonly string[] =
  Object.keys(ADMIN_ACTION_CONFIG);

const DEFAULT_ACTION_META: ActionMeta = {
  icon: Activity,
  color: 'text-blue-light',
  verb: 'hizo un cambio en el panel',
};

export function getActionMeta(actionType: string): ActionMeta {
  return ADMIN_ACTION_CONFIG[actionType] || DEFAULT_ACTION_META;
}
