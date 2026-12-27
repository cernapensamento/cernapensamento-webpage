import { describe, it, expect } from 'vitest';
import { sanitizeArticleHtml } from './sanitizeArticleHtml';

describe('sanitizeArticleHtml', () => {
  it('strips <script> tags and malicious inline event handlers', () => {
    const dirty = '<p>Normal text</p><script>alert("xss")</script><img src="x" onerror="alert(1)" /><a href="javascript:steal()">Link</a>';
    const clean = sanitizeArticleHtml(dirty);

    expect(clean).not.toContain('<script>');
    expect(clean).not.toContain('alert');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('<p>Normal text</p>');
  });

  it('preserves valid editorial markup including math, tables, and nav', () => {
    const valid = '<nav data-type="article-index" class="toc"><ul><li><a href="#intro">Intro</a></li></ul></nav><div class="article-content"><p>Equation: <span class="katex">x = 1</span></p><table><thead><tr><th>Col</th></tr></thead><tbody><tr><td>Val</td></tr></tbody></table></div>';
    const clean = sanitizeArticleHtml(valid);

    expect(clean).toContain('data-type="article-index"');
    expect(clean).toContain('<table>');
    expect(clean).toContain('<th>Col</th>');
    expect(clean).toContain('<td>Val</td>');
  });

  it('returns empty string for null, undefined or empty input', () => {
    expect(sanitizeArticleHtml('')).toBe('');
    // @ts-expect-error testing falsy inputs
    expect(sanitizeArticleHtml(null)).toBe('');
    // @ts-expect-error testing falsy inputs
    expect(sanitizeArticleHtml(undefined)).toBe('');
  });

  it('blocks javascript:, data:, blob:, and protocol-relative hrefs on <a> while allowing data:/blob: on <img>', () => {
    const html = [
      '<p><a href="javascript:alert(1)">JS</a></p>',
      '<p><a href="data:text/html,<script>alert(1)</script>">Data</a></p>',
      '<p><a href="blob:https://cernapensamento.org/123">Blob</a></p>',
      '<p><a href="//evil.example.org/phish">ProtoRel</a></p>',
      '<p><a href="/\\evil.example.org/phish">BackslashProtoRel</a></p>',
      '<p><img src="data:image/webp;base64,UklGRh4=" alt="inline" /></p>',
      '<p><img src="blob:https://cernapensamento.org/abc" alt="preview" /></p>',
    ].join('');

    const clean = sanitizeArticleHtml(html);

    expect(clean).not.toContain('javascript:');
    expect(clean).not.toContain('href="data:');
    expect(clean).not.toContain('href="blob:');
    expect(clean).not.toContain('href="//evil.example.org');
    expect(clean).not.toContain('href="/\\evil.example.org');
    expect(clean).toContain('<a>ProtoRel</a>');
    expect(clean).toContain('<a>BackslashProtoRel</a>');
    expect(clean).toContain('src="data:image/webp;base64,UklGRh4="');
    expect(clean).toContain('src="blob:https://cernapensamento.org/abc"');
  });

  it('preserves protocol-relative media sources on <img> and allowed YouTube <iframe> while rejecting untrusted iframe hosts', () => {
    const html = [
      '<figure><img src="//upload.wikimedia.org/example.jpg" alt="Wikimedia" /></figure>',
      '<iframe src="//www.youtube.com/embed/123" title="Video"></iframe>',
      '<iframe src="//evil.example.org/embed/123" title="Untrusted"></iframe>',
    ].join('');

    const clean = sanitizeArticleHtml(html);

    expect(clean).toContain('src="//upload.wikimedia.org/example.jpg"');
    expect(clean).toContain('src="//www.youtube.com/embed/123"');
    expect(clean).not.toContain('evil.example.org');
  });

  it('normalizes external http/https links with target="_blank" and rel="noopener noreferrer"', () => {
    const html =
      '<p><a href="https://rae.es/drae">RAE</a> and <a href="http://example.org" target="_self" rel="nofollow">Example</a></p>';
    const clean = sanitizeArticleHtml(html);

    expect(clean).toContain('href="https://rae.es/drae"');
    expect(clean).toContain('target="_blank"');
    expect(clean).toContain('rel="noopener noreferrer"');
    expect(clean).not.toContain('target="_self"');
    expect(clean).not.toContain('nofollow');
  });

  it('keeps internal paths, same-origin URLs, section anchors, and mailto links in the same tab', () => {
    const html = [
      '<p><a href="/gl/artigos" target="_blank" rel="noopener noreferrer">Artigos</a></p>',
      '<p><a href="https://cernapensamento.org/es/autores" target="_blank" rel="noopener">Autores</a></p>',
      '<p><a href="#conclusiones" target="_blank">Conclusiones</a></p>',
      '<p><a href="mailto:contacto@cernapensamento.org" target="_blank">Correo</a></p>',
    ].join('');

    const clean = sanitizeArticleHtml(html);

    expect(clean).toContain('href="/gl/artigos"');
    expect(clean).toContain('href="https://cernapensamento.org/es/autores"');
    expect(clean).toContain('href="#conclusiones"');
    expect(clean).toContain('href="mailto:contacto@cernapensamento.org"');
    expect(clean).not.toContain('target="_blank"');
    expect(clean).not.toContain('rel="noopener');
  });
});
