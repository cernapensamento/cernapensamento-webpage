import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PUBLICATION_TYPES } from '@/lib/db/schema';
import ArticleCard, { type ArticleCardData } from './ArticleCard';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({
    src,
    alt,
    className,
  }: {
    src: string;
    alt: string;
    className?: string;
  }) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} className={className} />
  ),
}));

const longTitleArticle: ArticleCardData = {
  id: 'long-title-1',
  slug: 'verwertungsprozess-o-mecanismo',
  type: PUBLICATION_TYPES.ARTICLE,
  original_language: 'gl',
  title: { gl: 'Verwertungsprozess. O Mecanismo.' },
  subtitle: { gl: 'A nova novela breve de Alberte Momán' },
  cover_image_url: 'https://example.com/cover.webp',
  published_at: '2026-12-27T10:00:00Z',
  author: { full_name: 'Anxo Pérez Prego' },
  tags: [{ slug: 'creacion', name: 'Creación' }],
};

describe('ArticleCard title containment and lead grid layout', () => {
  it('renders lead card with balanced 55/45 minmax grid and wrappable headline', () => {
    const { container } = render(
      <ArticleCard articulo={longTitleArticle} lang="gl" variant="lead" />
    );

    const article = container.querySelector('article');
    expect(article).toHaveClass('grid', 'lg:grid-cols-[minmax(0,11fr)_minmax(0,9fr)]');

    const heading = screen.getByRole('heading', {
      name: 'Verwertungsprozess. O Mecanismo.',
    });
    expect(heading).toHaveClass('break-words', 'hyphens-auto', 'lg:text-[32px]', 'xl:text-[34px]');

    const textColumn = heading.closest('div.min-w-0');
    expect(textColumn).not.toBeNull();
  });

  it.each(['standard', 'pinned', 'compact', 'textOnly'] as const)(
    'applies break-words and hyphens-auto to %s variant headline',
    (variant) => {
      render(
        <ArticleCard
          articulo={
            variant === 'textOnly'
              ? { ...longTitleArticle, cover_image_url: null }
              : longTitleArticle
          }
          lang="gl"
          variant={variant}
        />
      );

      const heading = screen.getByRole('heading', {
        name: 'Verwertungsprozess. O Mecanismo.',
      });
      expect(heading).toHaveClass('break-words', 'hyphens-auto');
    }
  );
});
