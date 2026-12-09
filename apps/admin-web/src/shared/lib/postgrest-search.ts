/**
 * Builds a PostgREST `.or()` filter that matches `search` as a literal
 * substring, case-insensitively, in any of `columns`.
 *
 * Two escapes apply, in this order:
 * 1. LIKE: `\`, `%` and `_` get a backslash so they match themselves.
 * 2. PostgREST: the pattern is wrapped in double quotes, so the reserved
 *    characters `,` `.` `:` `(` `)` stay part of the value, and `"` and `\`
 *    inside it get a backslash.
 *
 * A `*` stays a wildcard: PostgREST turns every `*` in a like/ilike value
 * into `%` before Postgres sees it, so no escape can make it literal (an
 * escaped `\*` would become `\%` and match a literal percent sign instead).
 * It only widens a match, which is acceptable for an admin search.
 */
export function ilikeAnyFilter(
  columns: readonly string[],
  search: string,
): string {
  const likeLiteral = search.replace(/[\\%_]/g, '\\$&');
  const quoted = `"%${likeLiteral.replace(/["\\]/g, '\\$&')}%"`;
  return columns.map((column) => `${column}.ilike.${quoted}`).join(',');
}
