import { SITE_URL } from '@/lib/constants';

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;
const WHITESPACE_RE = /\s/;
const SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const BARE_DOMAIN_RE =
  /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}(?:[/?#].*)?$/;

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

function isValidMailtoUrl(value: string): boolean {
  const lower = value.toLowerCase();
  if (!lower.startsWith('mailto:')) return false;
  const recipient = value.slice('mailto:'.length);
  return recipient.length > 0 && !WHITESPACE_RE.test(recipient);
}

/**
 * Validates and normalizes a user-entered article hyperlink URL.
 * - Accepts `https://`, `http://`, `mailto:`, root-relative paths (`/...`), and `#...` anchors.
 * - Prefixes bare domains (e.g. `rae.es`, `www.example.org/path`) with `https://`.
 * - Rejects empty/whitespace strings, protocol-relative URLs (`//...`), and unsafe schemes
 *   (`javascript:`, `data:`, `blob:`, `vbscript:`, etc.).
 */
export function normalizeArticleUrl(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed) || WHITESPACE_RE.test(trimmed)) {
    return null;
  }

  if (trimmed.startsWith('//')) {
    return null;
  }

  if (trimmed.startsWith('/')) {
    return trimmed;
  }

  if (trimmed.startsWith('#')) {
    return trimmed.length > 1 ? trimmed : null;
  }

  const schemeMatch = SCHEME_RE.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme === 'http' || scheme === 'https') {
      return isValidHttpUrl(trimmed) ? trimmed : null;
    }
    if (scheme === 'mailto') {
      return isValidMailtoUrl(trimmed) ? trimmed : null;
    }
    return null;
  }

  if (BARE_DOMAIN_RE.test(trimmed)) {
    const normalized = `https://${trimmed}`;
    return isValidHttpUrl(normalized) ? normalized : null;
  }

  return null;
}

/**
 * Checks whether an already-formed href is safe and allowed in article HTML and TipTap.
 * Allows `http:`, `https:`, `mailto:`, root-relative `/...` paths, and non-empty `#...` anchors.
 */
export function isAllowedArticleUrl(url: string): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed) || WHITESPACE_RE.test(trimmed)) {
    return false;
  }

  if (trimmed.startsWith('//')) {
    return false;
  }

  if (trimmed.startsWith('/')) {
    return true;
  }

  if (trimmed.startsWith('#')) {
    return trimmed.length > 1;
  }

  const schemeMatch = SCHEME_RE.exec(trimmed);
  if (!schemeMatch) {
    return false;
  }

  const scheme = schemeMatch[1].toLowerCase();
  if (scheme === 'http' || scheme === 'https') {
    return isValidHttpUrl(trimmed);
  }
  if (scheme === 'mailto') {
    return isValidMailtoUrl(trimmed);
  }

  return false;
}

/**
 * Classifies whether a URL is an external `http:`/`https:` link relative to Cerna's site origin.
 * Returns `false` for same-origin links, root-relative paths, fragment anchors, `mailto:`, and invalid URLs.
 */
export function isExternalArticleUrl(url: string, siteUrl: string = SITE_URL): boolean {
  if (!isAllowedArticleUrl(url)) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) {
    return false;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const siteOrigin = new URL(siteUrl).origin;
    return parsed.origin !== siteOrigin;
  } catch {
    return false;
  }
}

/**
 * Returns true only for valid `http:`, `https:`, or `mailto:` URLs suitable for PDF URI link annotations.
 */
export function isPdfLinkableUrl(url: string): boolean {
  if (!isAllowedArticleUrl(url)) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) {
    return false;
  }
  const schemeMatch = SCHEME_RE.exec(trimmed);
  if (!schemeMatch) return false;
  const scheme = schemeMatch[1].toLowerCase();
  return scheme === 'http' || scheme === 'https' || scheme === 'mailto';
}
