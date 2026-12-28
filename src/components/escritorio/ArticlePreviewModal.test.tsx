import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import ArticlePreviewModal from './ArticlePreviewModal';

vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => {
    const { alt, src } = props;
    // eslint-disable-next-line @next/next/no-img-element
    return <img alt={String(alt ?? '')} src={String(src ?? '')} />;
  },
}));

const baseProps = {
  routeLang: 'gl' as const,
  activeLang: 'gl' as const,
  title: 'Artigo de proba',
  subtitle: 'Subtítulo de proba',
  htmlContent: [
    '<p><a href="#section">Ir á sección</a></p>',
    '<p><a href="https://example.org/doc#section" target="_blank" rel="noopener noreferrer">Enlace externo con fragmento</a></p>',
    '<p><a href="/gl/sobre-nos#equipo">Enlace interno a outra páxina</a></p>',
    '<h2>Section</h2>',
    '<p>Contido da sección.</p>',
  ].join(''),
  coverImageUrl: '',
  tags: [],
  publicationType: 'essay',
  showIndex: false,
  authorName: 'Autoría de proba',
  authorBio: 'Biografía de proba.',
  onClose: vi.fn(),
};

function dispatchTrackedClick(element: HTMLElement): boolean {
  let preventedByReact = false;
  const documentListener = (ev: MouseEvent) => {
    preventedByReact = ev.defaultPrevented;
    // Prevent jsdom navigation warning after observing whether the component prevented default
    ev.preventDefault();
  };
  document.addEventListener('click', documentListener, { once: true });
  try {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  } finally {
    document.removeEventListener('click', documentListener);
  }
  return preventedByReact;
}

describe('ArticlePreviewModal — link click handling', () => {
  const originalCss = globalThis.CSS;

  beforeEach(() => {
    vi.clearAllMocks();
    if (typeof globalThis.CSS?.escape !== 'function') {
      Object.defineProperty(globalThis, 'CSS', {
        configurable: true,
        writable: true,
        value: {
          ...(originalCss ?? {}),
          escape: (value: string) => value.replace(/([^\w-])/g, '\\$1'),
        },
      });
    }
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'CSS', {
      configurable: true,
      writable: true,
      value: originalCss,
    });
  });

  it('intercepts same-page #fragment links and scrolls within the preview container', () => {
    const { container } = render(<ArticlePreviewModal {...baseProps} />);
    const previewContainer = container.firstElementChild as HTMLDivElement;
    const scrollToSpy = vi.fn();
    previewContainer.scrollTo = scrollToSpy;

    const heading = container.querySelector('#section') as HTMLElement;
    expect(heading).toBeInTheDocument();
    vi.spyOn(previewContainer, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 800,
      left: 0,
      right: 1000,
      width: 1000,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue({
      top: 420,
      bottom: 460,
      left: 0,
      right: 600,
      width: 600,
      height: 40,
      x: 0,
      y: 420,
      toJSON: () => ({}),
    });

    const samePageLink = screen.getByRole('link', { name: 'Ir á sección' });
    const prevented = dispatchTrackedClick(samePageLink);

    expect(prevented).toBe(true);
    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).toHaveBeenCalledWith({
      top: 310,
      behavior: 'smooth',
    });
  });

  it('does NOT intercept external links that contain a #fragment', () => {
    const { container } = render(<ArticlePreviewModal {...baseProps} />);
    const previewContainer = container.firstElementChild as HTMLDivElement;
    const scrollToSpy = vi.fn();
    previewContainer.scrollTo = scrollToSpy;

    const externalLink = screen.getByRole('link', { name: 'Enlace externo con fragmento' });
    const prevented = dispatchTrackedClick(externalLink);

    expect(prevented).toBe(false);
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

  it('does NOT intercept internal cross-page links that contain a #fragment', () => {
    const { container } = render(<ArticlePreviewModal {...baseProps} />);
    const previewContainer = container.firstElementChild as HTMLDivElement;
    const scrollToSpy = vi.fn();
    previewContainer.scrollTo = scrollToSpy;

    const crossPageLink = screen.getByRole('link', { name: 'Enlace interno a outra páxina' });
    const prevented = dispatchTrackedClick(crossPageLink);

    expect(prevented).toBe(false);
    expect(scrollToSpy).not.toHaveBeenCalled();
  });
});
