/** Escapes the LIKE wildcards % and _ (and the escape character itself). */
export function escapeLike(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/[%_]/g, (c) => `\\${c}`);
}

/**
 * A PostgREST filter value matching rows that contain `text`: quoted, so the
 * characters , ( ) in the text stay text inside an `or=(…)` filter.
 */
export function quotedContains(text: string): string {
  return `"%${escapeLike(text).replace(/"/g, '\\"')}%"`;
}
