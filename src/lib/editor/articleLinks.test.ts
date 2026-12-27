import { describe, it, expect } from 'vitest';
import {
  normalizeArticleUrl,
  isAllowedArticleUrl,
  isExternalArticleUrl,
  isPdfLinkableUrl,
} from './articleLinks';

describe('articleLinks', () => {
  describe('normalizeArticleUrl', () => {
    it('preserves valid https, http, mailto, root-relative, and fragment URLs', () => {
      expect(normalizeArticleUrl('https://example.org/path?q=1#top')).toBe(
        'https://example.org/path?q=1#top'
      );
      expect(normalizeArticleUrl('http://example.org')).toBe('http://example.org');
      expect(normalizeArticleUrl('mailto:contacto@cernapensamento.org')).toBe(
        'mailto:contacto@cernapensamento.org'
      );
      expect(normalizeArticleUrl('/gl/artigos')).toBe('/gl/artigos');
      expect(normalizeArticleUrl('#introducion')).toBe('#introducion');
    });

    it('trims surrounding whitespace', () => {
      expect(normalizeArticleUrl('  https://rae.es  ')).toBe('https://rae.es');
      expect(normalizeArticleUrl('  /es/autores  ')).toBe('/es/autores');
      expect(normalizeArticleUrl('  #seccion-1  ')).toBe('#seccion-1');
    });

    it('prefixes bare domains with https://', () => {
      expect(normalizeArticleUrl('rae.es')).toBe('https://rae.es');
      expect(normalizeArticleUrl('example.org/x')).toBe('https://example.org/x');
      expect(normalizeArticleUrl('www.example.org/docs/page?a=1#h2')).toBe(
        'https://www.example.org/docs/page?a=1#h2'
      );
      expect(normalizeArticleUrl('cernapensamento.org/gl')).toBe(
        'https://cernapensamento.org/gl'
      );
    });

    it('rejects ambiguous HTTP(S) URLs without //', () => {
      expect(normalizeArticleUrl('https:example.org/x')).toBeNull();
      expect(normalizeArticleUrl('HTTPS:example.org/x')).toBeNull();
      expect(normalizeArticleUrl('http:/example.org/x')).toBeNull();
      expect(normalizeArticleUrl('https:/example.org/x')).toBeNull();
      expect(normalizeArticleUrl('https:\\\\example.org/x')).toBeNull();
      expect(normalizeArticleUrl('https:/\\example.org/x')).toBeNull();
      expect(normalizeArticleUrl('https://example.org/x')).toBe('https://example.org/x');
    });

    it('rejects unsafe schemes, protocol-relative URLs, blank strings, and invalid inputs', () => {
      expect(normalizeArticleUrl('')).toBeNull();
      expect(normalizeArticleUrl('   ')).toBeNull();
      expect(normalizeArticleUrl('javascript:alert(1)')).toBeNull();
      expect(normalizeArticleUrl('JAVASCRIPT:alert(1)')).toBeNull();
      expect(normalizeArticleUrl('java\tscript:alert(1)')).toBeNull();
      expect(normalizeArticleUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
      expect(normalizeArticleUrl('blob:https://example.org/123')).toBeNull();
      expect(normalizeArticleUrl('vbscript:msgbox(1)')).toBeNull();
      expect(normalizeArticleUrl('ftp://files.example.org')).toBeNull();
      expect(normalizeArticleUrl('//evil.example.org/phish')).toBeNull();
      expect(normalizeArticleUrl('/\\example.org/x')).toBeNull();
      expect(normalizeArticleUrl('/\\/example.org/x')).toBeNull();
      expect(normalizeArticleUrl('#')).toBeNull();
      expect(normalizeArticleUrl('mailto:')).toBeNull();
      expect(normalizeArticleUrl('not a valid url')).toBeNull();
      expect(normalizeArticleUrl('justtext')).toBeNull();
    });
  });

  describe('isAllowedArticleUrl', () => {
    it('accepts allowed schemes, root-relative paths, and non-empty fragments', () => {
      expect(isAllowedArticleUrl('https://example.org')).toBe(true);
      expect(isAllowedArticleUrl('http://example.org/page')).toBe(true);
      expect(isAllowedArticleUrl('mailto:info@example.org')).toBe(true);
      expect(isAllowedArticleUrl('/gl/articulo/ensayo')).toBe(true);
      expect(isAllowedArticleUrl('#notas')).toBe(true);
    });

    it('rejects unsafe schemes, protocol-relative URLs, and empty values', () => {
      expect(isAllowedArticleUrl('')).toBe(false);
      expect(isAllowedArticleUrl('   ')).toBe(false);
      expect(isAllowedArticleUrl('javascript:void(0)')).toBe(false);
      expect(isAllowedArticleUrl('data:image/png;base64,abc')).toBe(false);
      expect(isAllowedArticleUrl('blob:http://localhost/abc')).toBe(false);
      expect(isAllowedArticleUrl('vbscript:alert(1)')).toBe(false);
      expect(isAllowedArticleUrl('//evil.com')).toBe(false);
      expect(isAllowedArticleUrl('/\\example.org/x')).toBe(false);
      expect(isAllowedArticleUrl('/\\/example.org/x')).toBe(false);
      expect(isAllowedArticleUrl('https:example.org/x')).toBe(false);
      expect(isAllowedArticleUrl('http:/example.org/x')).toBe(false);
      expect(isAllowedArticleUrl('#')).toBe(false);
    });
  });

  describe('isExternalArticleUrl', () => {
    it('returns true for external http/https URLs', () => {
      expect(isExternalArticleUrl('https://rae.es')).toBe(true);
      expect(isExternalArticleUrl('http://example.org/article')).toBe(true);
    });

    it('returns false for same-origin Cerna URLs, root-relative paths, anchors, and mailto', () => {
      expect(isExternalArticleUrl('https://cernapensamento.org/gl/artigos')).toBe(false);
      expect(isExternalArticleUrl('/gl/artigos')).toBe(false);
      expect(isExternalArticleUrl('#intro')).toBe(false);
      expect(isExternalArticleUrl('mailto:contacto@cernapensamento.org')).toBe(false);
      expect(isExternalArticleUrl('javascript:alert(1)')).toBe(false);
    });

    it('supports a custom siteUrl parameter', () => {
      expect(
        isExternalArticleUrl('https://preview.cernapensamento.org/gl', 'https://preview.cernapensamento.org')
      ).toBe(false);
      expect(
        isExternalArticleUrl('https://other.org/gl', 'https://preview.cernapensamento.org')
      ).toBe(true);
    });
  });

  describe('isPdfLinkableUrl', () => {
    it('returns true only for valid http, https, and mailto URLs', () => {
      expect(isPdfLinkableUrl('https://rae.es')).toBe(true);
      expect(isPdfLinkableUrl('http://example.org')).toBe(true);
      expect(isPdfLinkableUrl('mailto:contacto@cernapensamento.org')).toBe(true);
    });

    it('returns false for relative paths, anchors, unsafe schemes, and invalid strings', () => {
      expect(isPdfLinkableUrl('/gl/artigos')).toBe(false);
      expect(isPdfLinkableUrl('#seccion')).toBe(false);
      expect(isPdfLinkableUrl('javascript:alert(1)')).toBe(false);
      expect(isPdfLinkableUrl('data:text/plain,hi')).toBe(false);
      expect(isPdfLinkableUrl('https:example.org/x')).toBe(false);
      expect(isPdfLinkableUrl('http:/example.org/x')).toBe(false);
      expect(isPdfLinkableUrl('')).toBe(false);
    });
  });
});
