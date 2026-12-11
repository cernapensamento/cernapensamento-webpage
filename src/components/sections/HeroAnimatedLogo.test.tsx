import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import HeroAnimatedLogo from './HeroAnimatedLogo';

function mockMatchMedia(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('HeroAnimatedLogo', () => {
  afterEach(() => {
    document.documentElement.classList.remove('dark');
  });

  it('renders a single active-theme static WebP image and MP4 video (no dual GIF preloads)', () => {
    mockMatchMedia(false);
    const { container } = render(<HeroAnimatedLogo />);

    const videos = container.querySelectorAll('video');
    expect(videos).toHaveLength(1);
    expect(videos[0]).toHaveAttribute('src', '/images/hero/cerna-presentation.mp4');
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(screen.getByAltText('Cerna Pensamento')).toBeInTheDocument();
  });

  it('switches to the dark MP4 video when dark mode is active', () => {
    mockMatchMedia(false);
    document.documentElement.classList.add('dark');
    const { container } = render(<HeroAnimatedLogo />);

    const videos = container.querySelectorAll('video');
    expect(videos).toHaveLength(1);
    expect(videos[0]).toHaveAttribute('src', '/images/hero/cerna-presentation-dark.mp4');
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });

  it('renders only the static WebP last frame when prefers-reduced-motion is enabled', () => {
    mockMatchMedia(true);
    const { container } = render(<HeroAnimatedLogo />);

    expect(container.querySelectorAll('video')).toHaveLength(0);
    const img = screen.getByAltText('Cerna Pensamento');
    expect(img).toBeInTheDocument();
  });
});
