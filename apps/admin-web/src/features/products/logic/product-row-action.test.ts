import { describe, expect, it } from 'bun:test';
import { productRowAction } from './product-row-action';

describe('productRowAction', () => {
  it('offers hide for a visible verified or rejected product', () => {
    expect(productRowAction({ status: 'verified', deleted_at: null })).toBe(
      'hide',
    );
    expect(productRowAction({ status: 'rejected', deleted_at: null })).toBe(
      'hide',
    );
  });

  it('offers nothing for a product in a money flow', () => {
    for (const status of ['reserved', 'in_dispute', 'sold'] as const) {
      expect(productRowAction({ status, deleted_at: null })).toBe('none');
    }
  });

  it('offers hide for a hidden product that was not deleted (account hold or seller pause)', () => {
    expect(productRowAction({ status: 'hidden', deleted_at: null })).toBe(
      'hide',
    );
  });

  it('offers restore for a hidden product', () => {
    expect(
      productRowAction({
        status: 'hidden',
        deleted_at: '2026-12-06T00:00:00.000Z',
      }),
    ).toBe('restore');
  });
});
