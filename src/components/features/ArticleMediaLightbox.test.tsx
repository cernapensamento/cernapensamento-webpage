import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { getDictionaryClient } from '@/dictionaries/client';
import ArticleMediaLightbox from './ArticleMediaLightbox';

function extractLightboxRuleSelectors(
  css: string,
  declarationPattern: RegExp
): string[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const ruleRegex = /([^{}@]+)\{([^{}]+)\}/g;
  const selectors: string[] = [];

  for (const match of withoutComments.matchAll(ruleRegex)) {
    const rawSelectorList = match[1].trim();
    const declarations = match[2];
    if (!rawSelectorList.includes('.article-lightbox-scope')) continue;
    if (!declarationPattern.test(declarations)) continue;

    // Split top-level comma-separated selectors without splitting inside :has(...) / :is(...)
    let current = '';
    let parenDepth = 0;
    for (const ch of rawSelectorList) {
      if (ch === '(') parenDepth += 1;
      else if (ch === ')') parenDepth -= 1;
      if (ch === ',' && parenDepth === 0) {
        if (current.trim()) selectors.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim()) selectors.push(current.trim());
  }

  return selectors;
}

function queryMatches(root: ParentNode, selectors: string[]): Element[] {
  const matched = new Set<Element>();
  for (const selector of selectors) {
    for (const el of root.querySelectorAll(selector)) {
      matched.add(el);
    }
  }
  return Array.from(matched);
}

describe('ArticleMediaLightbox', () => {
  it('opens the lightbox with the clicked cover or inline image and its caption, and ignores non-article images such as author avatars', () => {
    render(
      <ArticleMediaLightbox lang="gl">
        <figure data-lightbox-cover="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="https://example.com/cover.webp" alt="Portada histórica" />
          <figcaption>Arquivo fotográfico da portada</figcaption>
        </figure>
        <div className="article-content">
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="https://example.com/inline-1.webp" alt="Mapa antigo" />
            <figcaption>Mapa da cidade en 1920</figcaption>
          </figure>
        </div>
        <div className="author-bio">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="https://example.com/avatar.webp" alt="Avatar do autor" />
        </div>
      </ArticleMediaLightbox>
    );

    const coverImg = screen.getByAltText('Portada histórica');
    expect(coverImg).toHaveAttribute('tabindex', '0');
    expect(coverImg).toHaveAttribute('role', 'button');
    expect(coverImg).toHaveAttribute('aria-label', 'Ampliar imaxe: Portada histórica');

    // Clicking cover image opens the dialog with cover image and caption
    fireEvent.click(coverImg);
    const dialog = screen.getByRole('dialog', { name: 'Visor de imaxes do artigo' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const dialogImg = dialog.querySelector('img');
    expect(dialogImg).toHaveAttribute('src', 'https://example.com/cover.webp');
    expect(dialog).toHaveTextContent('Arquivo fotográfico da portada');

    // Close dialog via close button
    fireEvent.click(screen.getByRole('button', { name: 'Pechar visor de imaxes' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Clicking inline image opens the dialog with inline image and caption
    const inlineImg = screen.getByAltText('Mapa antigo');
    fireEvent.click(inlineImg);
    const inlineDialog = screen.getByRole('dialog', { name: 'Visor de imaxes do artigo' });
    expect(inlineDialog.querySelector('img')).toHaveAttribute(
      'src',
      'https://example.com/inline-1.webp'
    );
    expect(inlineDialog).toHaveTextContent('Mapa da cidade en 1920');

    // Close dialog
    fireEvent.click(screen.getByRole('button', { name: 'Pechar visor de imaxes' }));

    // Clicking author avatar must NOT open the lightbox
    const avatarImg = screen.getByAltText('Avatar do autor');
    expect(avatarImg).not.toHaveAttribute('role', 'button');
    fireEvent.click(avatarImg);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens the lightbox via Enter and Space keys and uses Spanish localized labels when lang="es"', () => {
    render(
      <ArticleMediaLightbox lang="es">
        <figure data-lightbox-cover="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="https://example.com/cover.webp" alt="Portada" />
        </figure>
        <div className="article-content">
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="https://example.com/inline.webp" alt="" />
            <figcaption>Pie de figura en español</figcaption>
          </figure>
        </div>
      </ArticleMediaLightbox>
    );

    const coverImg = screen.getByAltText('Portada');
    expect(coverImg).toHaveAttribute('aria-label', 'Ampliar imagen: Portada');
    fireEvent.keyDown(coverImg, { key: 'Enter' });

    const dialog = screen.getByRole('dialog', { name: 'Visor de imágenes del artículo' });
    expect(dialog.querySelector('img')).toHaveAttribute('src', 'https://example.com/cover.webp');
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar visor de imágenes' }));

    const inlineImg = document.querySelector('.article-content img') as HTMLElement;
    expect(inlineImg).toHaveAttribute('aria-label', 'Ampliar imagen');
    fireEvent.keyDown(inlineImg, { key: ' ' });

    const inlineDialog = screen.getByRole('dialog', { name: 'Visor de imágenes del artículo' });
    expect(inlineDialog.querySelector('img')).toHaveAttribute(
      'src',
      'https://example.com/inline.webp'
    );
    expect(inlineDialog).toHaveTextContent('Pie de figura en español');
  });

  it('cycles across cover and inline images in document order via Prev/Next buttons and ArrowLeft/ArrowRight keys', () => {
    render(
      <ArticleMediaLightbox lang="gl">
        <figure data-lightbox-cover="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="https://example.com/1-cover.webp" alt="Primeira" />
          <figcaption>Pé da portada</figcaption>
        </figure>
        <div className="article-content">
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="https://example.com/2-inline.webp" alt="Segunda" />
            <figcaption>Pé da segunda</figcaption>
          </figure>
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="https://example.com/3-inline.webp" alt="Terceira" />
          </figure>
        </div>
      </ArticleMediaLightbox>
    );

    fireEvent.click(screen.getByAltText('Primeira'));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('1 de 3');
    expect(dialog.querySelector('img')).toHaveAttribute('src', 'https://example.com/1-cover.webp');
    expect(dialog).toHaveTextContent('Pé da portada');

    // Click Next -> image 2
    fireEvent.click(screen.getByRole('button', { name: 'Imaxe seguinte' }));
    expect(dialog).toHaveTextContent('2 de 3');
    expect(dialog.querySelector('img')).toHaveAttribute('src', 'https://example.com/2-inline.webp');
    expect(dialog).toHaveTextContent('Pé da segunda');

    // Press ArrowRight -> image 3 (no caption)
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(dialog).toHaveTextContent('3 de 3');
    expect(dialog.querySelector('img')).toHaveAttribute('src', 'https://example.com/3-inline.webp');
    expect(dialog).not.toHaveTextContent('Pé da segunda');

    // Press ArrowRight again -> wraps around to image 1
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(dialog).toHaveTextContent('1 de 3');
    expect(dialog.querySelector('img')).toHaveAttribute('src', 'https://example.com/1-cover.webp');

    // Click Previous -> wraps around to image 3
    fireEvent.click(screen.getByRole('button', { name: 'Imaxe anterior' }));
    expect(dialog).toHaveTextContent('3 de 3');
    expect(dialog.querySelector('img')).toHaveAttribute('src', 'https://example.com/3-inline.webp');

    // Press ArrowLeft -> image 2
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(dialog).toHaveTextContent('2 de 3');
    expect(dialog.querySelector('img')).toHaveAttribute('src', 'https://example.com/2-inline.webp');
  });

  it('omits previous/next navigation buttons for single-image articles', () => {
    render(
      <ArticleMediaLightbox lang="gl">
        <figure data-lightbox-cover="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="https://example.com/only.webp" alt="Única imaxe" />
        </figure>
        <div className="article-content">
          <p>Texto sen imaxes adicionais.</p>
        </div>
      </ArticleMediaLightbox>
    );

    fireEvent.click(screen.getByAltText('Única imaxe'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Imaxe anterior' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Imaxe seguinte' })).not.toBeInTheDocument();
  });

  it('closes via Escape, backdrop click, and close button, locks and restores body scroll, and restores focus to the triggering image', () => {
    document.body.style.overflow = 'auto';

    render(
      <ArticleMediaLightbox lang="gl">
        <figure data-lightbox-cover="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="https://example.com/cover.webp" alt="Portada" />
          <figcaption>Pé da portada</figcaption>
        </figure>
      </ArticleMediaLightbox>
    );

    const coverImg = screen.getByAltText('Portada');
    coverImg.focus();
    fireEvent.click(coverImg);

    const dialog = screen.getByRole('dialog');
    expect(document.body.style.overflow).toBe('hidden');
    // Focus moves inside the dialog
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Clicking the enlarged image itself does NOT close the lightbox
    fireEvent.click(dialog.querySelector('img')!);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Clicking the caption text itself does NOT close the lightbox
    const captionEl = dialog.querySelector('p')!;
    fireEvent.click(captionEl);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    // Clicking the empty area inside the inner image/caption wrapper (e.g. beside a portrait image with a wide caption) closes the lightbox
    const mediaWrapper = dialog.querySelector('img')!.parentElement!;
    fireEvent.click(mediaWrapper);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('auto');
    expect(document.activeElement).toBe(coverImg);

    // Reopen and click the outer backdrop to close the lightbox and restore scroll + focus
    fireEvent.click(coverImg);
    const reopenedDialog = screen.getByRole('dialog');
    fireEvent.click(reopenedDialog);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('auto');
    expect(document.activeElement).toBe(coverImg);

    // Reopen and close via Escape
    fireEvent.click(coverImg);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('auto');
    expect(document.activeElement).toBe(coverImg);
  });

  it('prevents Escape from closing a parent modal when the lightbox is open', () => {
    const onParentEscape = vi.fn();
    const parentKeyListener = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onParentEscape();
    };
    window.addEventListener('keydown', parentKeyListener);

    try {
      render(
        <ArticleMediaLightbox lang="gl">
          <figure data-lightbox-cover="true">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="https://example.com/cover.webp" alt="Portada" />
          </figure>
        </ArticleMediaLightbox>
      );

      fireEvent.click(screen.getByAltText('Portada'));
      expect(screen.getByRole('dialog')).toBeInTheDocument();

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(onParentEscape).not.toHaveBeenCalled();

      // Once lightbox is closed, a subsequent Escape reaches the parent listener
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onParentEscape).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', parentKeyListener);
    }
  });

  it('does not open the lightbox when clicking or pressing Enter on a hyperlink or text inside a figcaption', () => {
    render(
      <ArticleMediaLightbox lang="gl">
        <div className="article-content">
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="https://example.com/archive.webp" alt="Documento histórico" />
            <figcaption>
              Fonte:{' '}
              <a href="https://arquivo.gal" target="_blank" rel="noopener noreferrer">
                Arquivo de Galicia
              </a>
            </figcaption>
          </figure>
        </div>
      </ArticleMediaLightbox>
    );

    const captionLink = screen.getByRole('link', { name: 'Arquivo de Galicia' });
    fireEvent.click(captionLink);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.keyDown(captionLink, { key: 'Enter' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    const figcaption = captionLink.closest('figcaption')!;
    fireEvent.click(figcaption);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Clicking the image itself still opens the lightbox with the full caption text
    fireEvent.click(screen.getByAltText('Documento histórico'));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Fonte: Arquivo de Galicia');
  });

  it('does not enhance images inside anchors as lightbox buttons and preserves Enter/Space navigation on linked images', () => {
    render(
      <ArticleMediaLightbox lang="gl">
        <div className="article-content">
          <p>
            <a href="https://arquivo.gal/documento">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="https://example.com/linked.webp" alt="Imaxe ligada" />
            </a>
          </p>
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="https://example.com/unlinked.webp" alt="Imaxe normal" />
          </figure>
        </div>
      </ArticleMediaLightbox>
    );

    const linkedImg = screen.getByAltText('Imaxe ligada');
    expect(linkedImg).not.toHaveAttribute('role');
    expect(linkedImg).not.toHaveAttribute('tabindex');
    expect(linkedImg).not.toHaveAttribute('aria-label');
    expect(linkedImg).not.toHaveAttribute('data-lightbox-zoomable');

    fireEvent.click(linkedImg);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    const enterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    linkedImg.dispatchEvent(enterEvent);
    expect(enterEvent.defaultPrevented).toBe(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.keyDown(linkedImg, { key: ' ' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Unlinked image keeps Enter/Space activation and is the sole gallery item
    const unlinkedImg = screen.getByAltText('Imaxe normal');
    expect(unlinkedImg).toHaveAttribute('role', 'button');
    expect(unlinkedImg).toHaveAttribute('tabindex', '0');
    expect(unlinkedImg).toHaveAttribute('data-lightbox-zoomable', 'true');
    fireEvent.keyDown(unlinkedImg, { key: 'Enter' });

    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('img')).toHaveAttribute('src', 'https://example.com/unlinked.webp');
    expect(screen.queryByRole('button', { name: 'Imaxe seguinte' })).not.toBeInTheDocument();
  });

  it('refreshes the open lightbox when an image src mutates and closes if all zoomable images are removed', async () => {
    const { rerender } = render(
      <ArticleMediaLightbox lang="gl">
        <figure data-lightbox-cover="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="blob:temporary-cover" alt="Portada en carga" />
          <figcaption>Pé de portada</figcaption>
        </figure>
      </ArticleMediaLightbox>
    );

    const coverImg = screen.getByAltText('Portada en carga');
    fireEvent.click(coverImg);

    const dialog = screen.getByRole('dialog');
    expect(dialog.querySelector('img')).toHaveAttribute('src', 'blob:temporary-cover');

    // Mutate the img src directly in the DOM (e.g. rollback after failed cover upload)
    coverImg.setAttribute('src', 'https://example.com/restored-cover.webp');

    await waitFor(() => {
      expect(screen.getByRole('dialog').querySelector('img')).toHaveAttribute(
        'src',
        'https://example.com/restored-cover.webp'
      );
    });

    // Removing all zoomable images while the lightbox is open closes the gallery
    rerender(
      <ArticleMediaLightbox lang="gl">
        <div className="article-content">
          <p>Sen imaxes</p>
        </div>
      </ArticleMediaLightbox>
    );

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('restores focus to the close button when navigation buttons unmount while the lightbox is open', async () => {
    const { rerender } = render(
      <ArticleMediaLightbox lang="gl">
        <figure data-lightbox-cover="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="blob:pending-cover" alt="Portada pendente" />
        </figure>
        <div className="article-content">
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="https://example.com/inline.webp" alt="Imaxe do artigo" />
          </figure>
        </div>
      </ArticleMediaLightbox>
    );

    fireEvent.click(screen.getByAltText('Portada pendente'));

    const dialog = screen.getByRole('dialog');
    const nextButton = screen.getByRole('button', { name: 'Imaxe seguinte' });
    const closeButton = screen.getByRole('button', { name: 'Pechar visor de imaxes' });

    nextButton.focus();
    expect(document.activeElement).toBe(nextButton);

    // Removing the pending cover image leaves a single image, unmounting Prev/Next buttons
    rerender(
      <ArticleMediaLightbox lang="gl">
        <div className="article-content">
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="https://example.com/inline.webp" alt="Imaxe do artigo" />
          </figure>
        </div>
      </ArticleMediaLightbox>
    );

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Imaxe seguinte' })).not.toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBe(dialog);
      expect(dialog.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).toBe(closeButton);
    });
  });

  it('scopes CSS zoom affordances and zoom-in cursor strictly to lightbox-enabled cover frames and figures', () => {
    const { container } = render(
      <ArticleMediaLightbox lang="gl">
        <figure data-lightbox-cover="true">
          <div data-lightbox-frame="true" data-testid="zoomable-cover-frame">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="https://example.com/cover.webp" alt="Portada ampliable" />
          </div>
        </figure>
        <figure data-lightbox-cover="true">
          <div data-lightbox-frame="true" data-testid="linked-cover-frame">
            <a href="https://arquivo.gal/portada">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="https://example.com/linked-cover.webp" alt="Portada ligada" />
            </a>
          </div>
        </figure>
        <div className="article-content">
          <figure data-testid="zoomable-inline-figure">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="https://example.com/inline.webp" alt="Figura ampliable" />
            <figcaption>Pé da figura</figcaption>
          </figure>
          <figure data-testid="linked-inline-figure">
            <a href="https://arquivo.gal/figura">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="https://example.com/linked-inline.webp" alt="Figura ligada" />
            </a>
            <figcaption>Pé ligado</figcaption>
          </figure>
          <figure data-testid="empty-inline-figure">
            <figcaption>Figura sen imaxe</figcaption>
          </figure>
        </div>
      </ArticleMediaLightbox>
    );

    const globalsCss = fs.readFileSync(
      path.resolve(process.cwd(), 'src/app/globals.css'),
      'utf8'
    );

    const zoomableCoverFrame = screen.getByTestId('zoomable-cover-frame');
    const linkedCoverFrame = screen.getByTestId('linked-cover-frame');
    const zoomableInlineFigure = screen.getByTestId('zoomable-inline-figure');
    const linkedInlineFigure = screen.getByTestId('linked-inline-figure');
    const emptyInlineFigure = screen.getByTestId('empty-inline-figure');

    // Expand-icon ::after base rule
    const iconBaseHostSelectors = extractLightboxRuleSelectors(
      globalsCss,
      /content\s*:\s*["']["']/
    )
      .filter((sel) => sel.endsWith('::after'))
      .map((sel) => sel.replace(/::after$/, ''));

    expect(iconBaseHostSelectors.length).toBeGreaterThan(0);
    const iconBaseHosts = queryMatches(container, iconBaseHostSelectors);
    expect(iconBaseHosts).toEqual(
      expect.arrayContaining([zoomableCoverFrame, zoomableInlineFigure])
    );
    expect(iconBaseHosts).toHaveLength(2);
    expect(iconBaseHosts).not.toContain(linkedCoverFrame);
    expect(iconBaseHosts).not.toContain(linkedInlineFigure);
    expect(iconBaseHosts).not.toContain(emptyInlineFigure);

    // Hover and focus-within reveal rules
    const revealSelectors = extractLightboxRuleSelectors(globalsCss, /opacity\s*:\s*1\b/);
    const hoverHostSelectors = revealSelectors
      .filter((sel) => sel.endsWith(':hover::after'))
      .map((sel) => sel.replace(/:hover::after$/, ''));
    const focusWithinHostSelectors = revealSelectors
      .filter((sel) => sel.endsWith(':focus-within::after'))
      .map((sel) => sel.replace(/:focus-within::after$/, ''));

    expect(hoverHostSelectors.length).toBeGreaterThan(0);
    expect(focusWithinHostSelectors.length).toBeGreaterThan(0);

    const hoverHosts = queryMatches(container, hoverHostSelectors);
    expect(hoverHosts).toEqual(
      expect.arrayContaining([zoomableCoverFrame, zoomableInlineFigure])
    );
    expect(hoverHosts).toHaveLength(2);

    const focusWithinHosts = queryMatches(container, focusWithinHostSelectors);
    expect(focusWithinHosts).toEqual(
      expect.arrayContaining([zoomableCoverFrame, zoomableInlineFigure])
    );
    expect(focusWithinHosts).toHaveLength(2);

    // Zoom-in cursor rules must not target linked/unenhanced images
    const zoomCursorSelectors = extractLightboxRuleSelectors(globalsCss, /cursor\s*:\s*zoom-in/);
    expect(zoomCursorSelectors.length).toBeGreaterThan(0);
    const zoomCursorTargets = queryMatches(container, zoomCursorSelectors);
    expect(zoomCursorTargets).toEqual(
      expect.arrayContaining([
        screen.getByAltText('Portada ampliable'),
        screen.getByAltText('Figura ampliable'),
      ])
    );
    expect(zoomCursorTargets).toHaveLength(2);
    expect(zoomCursorTargets).not.toContain(screen.getByAltText('Portada ligada'));
    expect(zoomCursorTargets).not.toContain(screen.getByAltText('Figura ligada'));
  });

  it('keeps Tab and Shift+Tab trapped inside the dialog after focus leaves dialog controls', () => {
    const lightboxDict = getDictionaryClient('gl').article.lightbox;
    render(
      <ArticleMediaLightbox lang="gl">
        <figure data-lightbox-cover="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="https://example.com/cover.webp" alt="Portada" />
          <figcaption>Pé da portada</figcaption>
        </figure>
        <div className="article-content">
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="https://example.com/inline.webp" alt="Figura interior" />
          </figure>
        </div>
      </ArticleMediaLightbox>
    );

    fireEvent.click(screen.getByAltText('Portada'));
    const dialog = screen.getByRole('dialog');
    const closeButton = within(dialog).getByRole('button', { name: lightboxDict.close });
    const nextButton = within(dialog).getByRole('button', { name: lightboxDict.next });

    // Simulate clicking non-focusable modal content (enlarged image or caption),
    // which moves document.activeElement outside the dialog to document.body.
    fireEvent.click(within(dialog).getByAltText('Portada'));
    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(dialog.contains(document.activeElement)).toBe(false);

    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(closeButton);

    (document.activeElement as HTMLElement | null)?.blur?.();
    expect(dialog.contains(document.activeElement)).toBe(false);

    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(nextButton);
  });
});
