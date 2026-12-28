/**
 * Normalizes text for single-line email headers (such as RFC 5322 `Subject`
 * required by Resend) and single-line publication titles. Replaces ASCII and C1
 * control characters (including CR, LF, TAB, NUL, NEL) and Unicode
 * line/paragraph separators with spaces, collapses runs of whitespace, and trims
 * edges.
 */
export function sanitizeEmailHeaderValue(value: string | null | undefined): string {
  if (!value) return '';

  let normalized = '';
  for (const ch of value) {
    const code = ch.codePointAt(0);
    const isDisallowed =
      code !== undefined &&
      (code <= 0x1f ||
        (code >= 0x7f && code <= 0x9f) ||
        code === 0x2028 ||
        code === 0x2029);
    normalized += isDisallowed ? ' ' : ch;
  }

  return normalized.replace(/\s+/g, ' ').trim();
}
