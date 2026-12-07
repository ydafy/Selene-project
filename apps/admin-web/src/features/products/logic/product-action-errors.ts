/** A refusal the screen raises itself; its message is already for the operator. */
export class ProductActionRefusal extends Error {}

const SIGN_IN_AGAIN =
  'Tu sesión no tiene permiso de administrador. Vuelve a iniciar sesión.';

// The RPCs raise these codes as the exception message.
const RPC_MESSAGES: Record<string, string> = {
  PRODUCT_IN_MONEY_FLOW:
    'Este producto está en un pedido, una disputa o ya se vendió; no se puede ocultar.',
  REASON_TOO_SHORT: 'Escribe un motivo de al menos 5 caracteres.',
  SELLER_ACCOUNT_NOT_ACTIVE:
    'La cuenta del vendedor está suspendida o cerrada. Si está suspendida, reactívala en Usuarios y vuelve a restaurar; si está cerrada o baneada, el producto no se puede restaurar.',
  UNAUTHORIZED_ADMIN_ONLY: SIGN_IN_AGAIN,
  UNAUTHORIZED_NO_SESSION: SIGN_IN_AGAIN,
};

const GENERIC = 'No se pudo completar la acción. Intenta de nuevo.';

/** Plain Spanish message for a failed hide or restore. */
export const productActionErrorMessage = (error: unknown): string => {
  if (error instanceof ProductActionRefusal) return error.message;
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String(error.message)
      : '';
  return Object.hasOwn(RPC_MESSAGES, message) ? RPC_MESSAGES[message] : GENERIC;
};
