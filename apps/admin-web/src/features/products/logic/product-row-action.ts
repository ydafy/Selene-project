import type { ProductStatus } from '@selene/types';

/** Statuses tied to an order, a dispute or a sale; the server refuses to hide them. */
const MONEY_FLOW_STATUSES: ReadonlySet<ProductStatus> = new Set([
  'reserved',
  'in_dispute',
  'sold',
]);

export type ProductRowAction = 'hide' | 'restore' | 'none';

/**
 * Which action the Productos screen offers for a row. A product hidden without
 * deletion (an account hold or its seller) keeps the hide action, so an admin
 * can take it down before the hold is lifted.
 */
export const productRowAction = (product: {
  status: ProductStatus;
  deleted_at: string | null;
}): ProductRowAction => {
  if (product.deleted_at !== null) return 'restore';
  if (MONEY_FLOW_STATUSES.has(product.status)) return 'none';
  return 'hide';
};
