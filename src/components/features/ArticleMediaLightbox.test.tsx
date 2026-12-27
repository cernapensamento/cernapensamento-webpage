import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ArticleMediaLightbox from './ArticleMediaLightbox';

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
});
