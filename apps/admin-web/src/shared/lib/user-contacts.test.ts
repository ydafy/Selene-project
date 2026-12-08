import { describe, expect, it } from 'bun:test';
import {
  contactThrough,
  toContactLookup,
  uniqueIds,
  type UserContact,
} from './user-contacts';

const ana: UserContact = { id: 'user-1', name: 'ana', email: 'ana@mail.mx' };

describe('uniqueIds', () => {
  it('drops empty ids and duplicates and sorts so the query key is stable', () => {
    expect(uniqueIds(['b', null, 'a', undefined, '', 'b'])).toEqual(['a', 'b']);
  });
});

describe('toContactLookup', () => {
  it('reports a missing contact for a null id, whatever the query state', () => {
    const lookup = toContactLookup({ isError: true, data: undefined });
    expect(lookup(null)).toEqual({ status: 'missing' });
    expect(lookup(undefined)).toEqual({ status: 'missing' });
  });

  it('reports loading until the query answers', () => {
    expect(
      toContactLookup({ isError: false, data: undefined })('user-1'),
    ).toEqual({ status: 'loading' });
  });

  it('reports an error when the query failed', () => {
    expect(
      toContactLookup({ isError: true, data: undefined })('user-1'),
    ).toEqual({ status: 'error' });
  });

  it('returns the contact found and missing for an id the query did not return', () => {
    const lookup = toContactLookup({ isError: false, data: [ana] });
    expect(lookup('user-1')).toEqual({ status: 'ready', contact: ana });
    expect(lookup('user-2')).toEqual({ status: 'missing' });
  });
});

describe('toContactLookup with data already loaded', () => {
  it('keeps a loaded contact when a later refetch fails', () => {
    const lookup = toContactLookup({ isError: true, data: [ana] });
    expect(lookup('user-1')).toEqual({ status: 'ready', contact: ana });
  });

  it('shows loading, not missing, for an id the previous read did not ask for', () => {
    const lookup = toContactLookup({
      isError: false,
      data: [ana],
      isPlaceholderData: true,
    });
    expect(lookup('user-1')).toEqual({ status: 'ready', contact: ana });
    expect(lookup('user-2')).toEqual({ status: 'loading' });
  });
});

describe('contactThrough', () => {
  const lookup = toContactLookup({ isError: false, data: [ana] });

  it('passes loading and error of the id lookup through', () => {
    expect(contactThrough({ status: 'loading' }, lookup)).toEqual({
      status: 'loading',
    });
    expect(contactThrough({ status: 'error' }, lookup)).toEqual({
      status: 'error',
    });
  });

  it('resolves the id it found and reports missing when there is none', () => {
    expect(contactThrough({ status: 'ready', id: 'user-1' }, lookup)).toEqual({
      status: 'ready',
      contact: ana,
    });
    expect(contactThrough({ status: 'ready', id: null }, lookup)).toEqual({
      status: 'missing',
    });
  });
});
