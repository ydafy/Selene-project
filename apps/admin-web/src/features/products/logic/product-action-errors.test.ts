import { describe, expect, it } from 'bun:test';
import {
  ProductActionRefusal,
  productActionErrorMessage,
} from './product-action-errors';

// supabase-js surfaces RAISE EXCEPTION text as the error message.
const rpcError = (message: string) => ({ message, code: 'P0001' });

describe('productActionErrorMessage', () => {
  it('explains a product in a money flow', () => {
    expect(productActionErrorMessage(rpcError('PRODUCT_IN_MONEY_FLOW'))).toBe(
      'Este producto está en un pedido, una disputa o ya se vendió; no se puede ocultar.',
    );
  });

  it('asks for a longer reason', () => {
    expect(productActionErrorMessage(rpcError('REASON_TOO_SHORT'))).toBe(
      'Escribe un motivo de al menos 5 caracteres.',
    );
  });

  it('explains that the seller account must be active to restore', () => {
    expect(
      productActionErrorMessage(rpcError('SELLER_ACCOUNT_NOT_ACTIVE')),
    ).toBe(
      'La cuenta del vendedor está suspendida o cerrada. Si está suspendida, reactívala en Usuarios y vuelve a restaurar; si está cerrada o baneada, el producto no se puede restaurar.',
    );
  });

  it('asks to sign in again when the session is not an admin', () => {
    for (const code of ['UNAUTHORIZED_ADMIN_ONLY', 'UNAUTHORIZED_NO_SESSION']) {
      expect(productActionErrorMessage(rpcError(code))).toBe(
        'Tu sesión no tiene permiso de administrador. Vuelve a iniciar sesión.',
      );
    }
  });

  it('keeps the wording of a refusal raised by the screen', () => {
    expect(
      productActionErrorMessage(
        new ProductActionRefusal('Este producto ya estaba oculto.'),
      ),
    ).toBe('Este producto ya estaba oculto.');
  });

  it('falls back to a generic message for anything else', () => {
    const generic = 'No se pudo completar la acción. Intenta de nuevo.';
    expect(productActionErrorMessage(rpcError('42883: uuid = text'))).toBe(
      generic,
    );
    expect(productActionErrorMessage(new TypeError('Failed to fetch'))).toBe(
      generic,
    );
    expect(productActionErrorMessage(null)).toBe(generic);
  });
});
