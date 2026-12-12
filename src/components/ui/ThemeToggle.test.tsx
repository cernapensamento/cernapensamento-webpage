import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ThemeToggle from './ThemeToggle';
import { ThemeProvider } from '@/components/ThemeProvider';

vi.mock('next/navigation', () => ({
  usePathname: () => '/es/articulos',
}));

function mockMatchMedia(prefersReducedMotion = false) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' ? prefersReducedMotion : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('ThemeToggle radial wave transition', () => {
  const originalStartViewTransition = document.startViewTransition;
  const originalAnimate = document.documentElement.animate;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage?.clear?.();
    document.documentElement.classList.remove('dark');
    delete document.documentElement.dataset.themeTransition;
    mockMatchMedia(false);
  });

  afterEach(() => {
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: originalStartViewTransition,
    });
    document.documentElement.animate = originalAnimate;
  });

  it('runs a radial clip-path view transition from the button center and cleans up after finish', async () => {
    let resolveFinished!: () => void;
    const finishedPromise = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });

    const startViewTransition = vi.fn((cb: () => void) => {
      cb();
      return {
        ready: Promise.resolve(),
        finished: finishedPromise,
        updateCallbackDone: Promise.resolve(),
        skipTransition: vi.fn(),
      };
    });

    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: startViewTransition,
    });

    const animateSpy = vi.fn();
    document.documentElement.animate = animateSpy;

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>
    );

    const button = await screen.findByRole('button', { name: 'Alternar tema' });
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({
      left: 880,
      top: 20,
      width: 40,
      height: 40,
      right: 920,
      bottom: 60,
      x: 880,
      y: 20,
      toJSON: () => ({}),
    });

    fireEvent.click(button);

    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.themeTransition).toBe('active');

    const expectedX = 900;
    const expectedY = 40;
    const expectedRadius = Math.hypot(
      Math.max(expectedX, 1000 - expectedX),
      Math.max(expectedY, 800 - expectedY)
    );

    await waitFor(() => {
      expect(animateSpy).toHaveBeenCalledWith(
        {
          clipPath: [
            `circle(0px at ${expectedX}px ${expectedY}px)`,
            `circle(${expectedRadius}px at ${expectedX}px ${expectedY}px)`,
          ],
        },
        expect.objectContaining({
          duration: 750,
          easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
          pseudoElement: '::view-transition-new(root)',
        })
      );
    });

    resolveFinished();

    await waitFor(() => {
      expect(document.documentElement.dataset.themeTransition).toBeUndefined();
    });
  });

  it('inverts the committed theme for each deferred transition update', async () => {
    const updates: Array<() => void> = [];
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: (update: () => void) => {
        updates.push(update);
        return { ready: Promise.resolve(), finished: Promise.resolve() };
      },
    });
    document.documentElement.animate = vi.fn();

    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>
    );

    const button = await screen.findByRole('button', { name: 'Alternar tema' });
    fireEvent.click(button);
    fireEvent.click(button);

    expect(updates).toHaveLength(2);
    expect(document.documentElement).not.toHaveClass('dark');

    await act(async () => updates[0]());
    expect(document.documentElement).toHaveClass('dark');

    await act(async () => updates[1]());
    expect(document.documentElement).not.toHaveClass('dark');
    expect(window.localStorage.getItem('theme')).toBe('light');
  });

  it('switches immediately without animation when prefers-reduced-motion is enabled', async () => {
    mockMatchMedia(true);

    const startViewTransition = vi.fn();
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: startViewTransition,
    });

    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>
    );

    const button = await screen.findByRole('button', { name: 'Alternar tema' });
    fireEvent.click(button);

    expect(startViewTransition).not.toHaveBeenCalled();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.themeTransition).toBeUndefined();
  });

  it('falls back cleanly when document.startViewTransition is not supported', async () => {
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: undefined,
    });

    render(
      <ThemeProvider>
        <ThemeToggle />
      </ThemeProvider>
    );

    const button = await screen.findByRole('button', { name: 'Alternar tema' });
    fireEvent.click(button);

    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.themeTransition).toBeUndefined();
  });
});
