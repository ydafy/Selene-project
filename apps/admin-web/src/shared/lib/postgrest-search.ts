/**
 * Builds a PostgREST `.or()` filter that matches `search` as a literal
 * substring, case-insensitively, in any of `columns`.
 *
 * Two escapes apply, in this order:
 * 1. LIKE: `\`, `%` and `_` get a backslash so they match themselves.
 * 2. PostgREST: the pattern is wrapped in double quotes, so the reserved
 *    characters `,` `.` `:` `(` `)` stay part of the value, and `"` and `\`
 *    inside it get a backslash.
 */
export function ilikeAnyFilter(
  columns: readonly string[],
  search: string,
): string {
  const likeLiteral = search.replace(/[\\%_]/g, '\\$&');
  const quoted = `"%${likeLiteral.replace(/["\\]/g, '\\$&')}%"`;
  return columns.map((column) => `${column}.ilike.${quoted}`).join(',');
}
