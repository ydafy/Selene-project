import { describe, expect, it } from 'bun:test';
import { ilikeAnyFilter } from './postgrest-search';

describe('ilikeAnyFilter', () => {
  it('wraps a plain search in a quoted contains pattern for each column', () => {
    expect(ilikeAnyFilter(['username', 'email'], 'ana')).toBe(
      'username.ilike."%ana%",email.ilike."%ana%"',
    );
  });

  it.each([',', '.', ':', '(', ')'])(
    'keeps the PostgREST reserved character %p inside the quoted value',
    (char) => {
      expect(ilikeAnyFilter(['username'], `a${char}b`)).toBe(
        `username.ilike."%a${char}b%"`,
      );
    },
  );

  it('escapes a double quote for the quoted value', () => {
    expect(ilikeAnyFilter(['username'], 'a"b')).toBe(
      'username.ilike."%a\\"b%"',
    );
  });

  it('escapes a backslash for LIKE and then for the quoted value', () => {
    // LIKE needs \\ for a literal backslash; the quoted value doubles each one.
    expect(ilikeAnyFilter(['username'], 'a\\b')).toBe(
      'username.ilike."%a\\\\\\\\b%"',
    );
  });

  it.each(['%', '_'])(
    'escapes the LIKE wildcard %p so it matches literally',
    (char) => {
      // LIKE gets \% (or \_); the quoted value escapes that backslash.
      expect(ilikeAnyFilter(['username'], `50${char}`)).toBe(
        `username.ilike."%50\\\\${char}%"`,
      );
    },
  );

  it('escapes a search that mixes every special character', () => {
    expect(ilikeAnyFilter(['email'], 'a,b.c:d(e)f"g\\h%i_j')).toBe(
      'email.ilike."%a,b.c:d(e)f\\"g\\\\\\\\h\\\\%i\\\\_j%"',
    );
  });
});
