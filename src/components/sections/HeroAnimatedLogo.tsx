'use client';

import React, { useSyncExternalStore } from 'react';
import Image from 'next/image';

interface HeroAnimatedLogoProps {
  className?: string;
}

const subscribeReducedMotion = (callback: () => void) => {
  if (typeof window === 'undefined') return () => {};
  const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  mediaQuery.addEventListener('change', callback);
  return () => mediaQuery.removeEventListener('change', callback);
};

const getReducedMotionSnapshot = () => {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
};

const subscribeDarkMode = (callback: () => void) => {
  if (typeof document === 'undefined') return () => {};
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class'],
  });
  return () => observer.disconnect();
};

const getDarkModeSnapshot = () => {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('dark');
};

const getServerSnapshot = () => false;

export default function HeroAnimatedLogo({ className = '' }: HeroAnimatedLogoProps) {
  // Single-play MP4s play once and freeze on the final frame (~25x smaller than GIF).
  // For users with prefers-reduced-motion, we render the static last-frame WebP directly.
  const prefersReducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getServerSnapshot
  );
  const isDark = useSyncExternalStore(
    subscribeDarkMode,
    getDarkModeSnapshot,
    getServerSnapshot
  );

  const posterSrc = isDark
    ? '/images/hero/cerna-presentation-dark-last-frame.webp'
    : '/images/hero/cerna-presentation-last-frame.webp';
  const videoSrc = isDark
    ? '/images/hero/cerna-presentation-dark.mp4'
    : '/images/hero/cerna-presentation.mp4';

  return (
    <div className={`relative overflow-hidden ${className}`}>
      {/* Always render the pre-compressed static WebP (~19KB) immediately so LCP paints at first byte */}
      <Image
        src={posterSrc}
        alt="Cerna Pensamento"
        fill
        unoptimized
        priority
        fetchPriority="high"
        sizes="(max-width: 768px) 100vw, (max-width: 1200px) 70vw, 960px"
        className="object-contain"
      />
      {!prefersReducedMotion && (
        <video
          key={isDark ? 'dark' : 'light'}
          src={videoSrc}
          autoPlay
          muted
          playsInline
          preload="none"
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-contain"
        />
      )}
    </div>
  );
}
