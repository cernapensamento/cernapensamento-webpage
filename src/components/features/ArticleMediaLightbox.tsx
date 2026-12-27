'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Locale } from '@/i18n-config';
import { getDictionaryClient } from '@/dictionaries/client';

interface LightboxImageItem {
  element: HTMLImageElement;
  src: string;
  alt: string;
  caption: string | null;
}

interface ArticleMediaLightboxProps {
  lang: Locale;
  children: React.ReactNode;
  className?: string;
}

const ZOOMABLE_IMAGE_SELECTOR = '[data-lightbox-cover="true"] img, .article-content img';

function isExcludedLightboxTarget(el: Element): boolean {
  return Boolean(el.closest('figcaption') || el.closest('a'));
}

function clearLightboxImageAttributes(img: HTMLImageElement): void {
  if (!img.hasAttribute('data-lightbox-zoomable')) return;
  img.removeAttribute('data-lightbox-zoomable');
  img.removeAttribute('role');
  img.removeAttribute('tabindex');
  img.removeAttribute('aria-label');
}

function collectZoomableImages(container: HTMLElement): LightboxImageItem[] {
  const nodes = Array.from(container.querySelectorAll<HTMLImageElement>(ZOOMABLE_IMAGE_SELECTOR));
  const items: LightboxImageItem[] = [];

  for (const img of nodes) {
    if (isExcludedLightboxTarget(img)) {
      clearLightboxImageAttributes(img);
      continue;
    }

    const src = img.getAttribute('src') || img.currentSrc || img.src;
    if (!src) {
      clearLightboxImageAttributes(img);
      continue;
    }

    const figure = img.closest('figure');
    const captionText = figure?.querySelector('figcaption')?.textContent?.trim() || null;

    items.push({
      element: img,
      src,
      alt: img.alt || '',
      caption: captionText,
    });
  }

  return items;
}

export default function ArticleMediaLightbox({
  lang,
  children,
  className,
}: ArticleMediaLightboxProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const contentWrapperRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const triggerElementRef = useRef<HTMLElement | null>(null);
  const [images, setImages] = useState<LightboxImageItem[]>([]);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const imagesRef = useRef<LightboxImageItem[]>(images);
  const activeIndexRef = useRef<number | null>(activeIndex);

  useEffect(() => {
    imagesRef.current = images;
  }, [images]);

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  const dict = getDictionaryClient(lang).article.lightbox;

  const enhanceImages = useCallback(() => {
    const container = containerRef.current;
    if (!container) return [];

    const discovered = collectZoomableImages(container);
    for (const item of discovered) {
      const img = item.element;
      const ariaLabel = item.alt ? `${dict.openImage}: ${item.alt}` : dict.openImage;
      if (img.getAttribute('data-lightbox-zoomable') !== 'true') {
        img.setAttribute('data-lightbox-zoomable', 'true');
      }
      if (img.getAttribute('role') !== 'button') {
        img.setAttribute('role', 'button');
      }
      if (img.getAttribute('tabindex') !== '0') {
        img.setAttribute('tabindex', '0');
      }
      if (img.getAttribute('aria-label') !== ariaLabel) {
        img.setAttribute('aria-label', ariaLabel);
      }
    }

    return discovered;
  }, [dict.openImage]);

  const reconcileImages = useCallback(() => {
    const discovered = enhanceImages();
    const currentActiveIndex = activeIndexRef.current;
    if (currentActiveIndex === null) return discovered;

    const currentImages = imagesRef.current;
    const hasChanged =
      discovered.length !== currentImages.length ||
      discovered.some(
        (item, idx) =>
          item.element !== currentImages[idx]?.element ||
          item.src !== currentImages[idx]?.src ||
          item.alt !== currentImages[idx]?.alt ||
          item.caption !== currentImages[idx]?.caption
      );

    if (!hasChanged) return discovered;

    if (discovered.length === 0) {
      imagesRef.current = [];
      activeIndexRef.current = null;
      triggerElementRef.current = null;
      setImages([]);
      setActiveIndex(null);
      return discovered;
    }

    const currentActiveElement = currentImages[currentActiveIndex]?.element;
    const matchingIndex = currentActiveElement
      ? discovered.findIndex((item) => item.element === currentActiveElement)
      : -1;
    const nextIndex =
      matchingIndex !== -1 ? matchingIndex : Math.min(currentActiveIndex, discovered.length - 1);

    imagesRef.current = discovered;
    activeIndexRef.current = nextIndex;
    setImages(discovered);
    setActiveIndex(nextIndex);
    return discovered;
  }, [enhanceImages]);

  useEffect(() => {
    enhanceImages();
  }, [enhanceImages, children]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof MutationObserver === 'undefined') return;

    const observer = new MutationObserver(() => {
      reconcileImages();
    });

    observer.observe(container, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['src', 'alt'],
    });

    return () => observer.disconnect();
  }, [reconcileImages]);

  const openForElement = useCallback(
    (imgElement: HTMLImageElement) => {
      const discovered = enhanceImages();
      const idx = discovered.findIndex((item) => item.element === imgElement);
      if (idx === -1) return;

      triggerElementRef.current = imgElement;
      imagesRef.current = discovered;
      activeIndexRef.current = idx;
      setImages(discovered);
      setActiveIndex(idx);
    },
    [enhanceImages]
  );

  const closeLightbox = useCallback(() => {
    activeIndexRef.current = null;
    setActiveIndex(null);
    const trigger = triggerElementRef.current;
    triggerElementRef.current = null;
    if (trigger && trigger.isConnected) {
      trigger.focus();
    }
  }, []);

  const hasMultiple = images.length > 1;
  const isOpen = activeIndex !== null;

  const showPrevious = useCallback(() => {
    setActiveIndex((prev) => {
      if (prev === null || images.length <= 1) return prev;
      const next = (prev - 1 + images.length) % images.length;
      activeIndexRef.current = next;
      return next;
    });
  }, [images.length]);

  const showNext = useCallback(() => {
    setActiveIndex((prev) => {
      if (prev === null || images.length <= 1) return prev;
      const next = (prev + 1) % images.length;
      activeIndexRef.current = next;
      return next;
    });
  }, [images.length]);

  useEffect(() => {
    if (!isOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || hasMultiple) return;

    if (dialogRef.current && !dialogRef.current.contains(document.activeElement)) {
      closeButtonRef.current?.focus();
    }
  }, [isOpen, hasMultiple]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        closeLightbox();
      } else if (e.key === 'ArrowLeft' && hasMultiple) {
        e.preventDefault();
        e.stopPropagation();
        showPrevious();
      } else if (e.key === 'ArrowRight' && hasMultiple) {
        e.preventDefault();
        e.stopPropagation();
        showNext();
      } else if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, hasMultiple, closeLightbox, showPrevious, showNext]);

  const handleContainerClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (isExcludedLightboxTarget(target)) return;

      const img = target.closest('img');
      if (!img || isExcludedLightboxTarget(img) || !img.matches(ZOOMABLE_IMAGE_SELECTOR)) return;

      openForElement(img as HTMLImageElement);
    },
    [openForElement]
  );

  const handleContainerKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const target = e.target as HTMLElement | null;
      if (!target || target.tagName !== 'IMG') return;
      if (isExcludedLightboxTarget(target) || !target.matches(ZOOMABLE_IMAGE_SELECTOR)) return;

      e.preventDefault();
      openForElement(target as HTMLImageElement);
    },
    [openForElement]
  );

  const activeImage = activeIndex !== null ? images[activeIndex] ?? null : null;
  const counterLabel =
    activeIndex !== null && hasMultiple
      ? dict.imageCounter
          .replace('{current}', String(activeIndex + 1))
          .replace('{total}', String(images.length))
      : null;

  const modal =
    activeImage && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={dict.dialogLabel}
            onClick={(e) => {
              if (e.target === e.currentTarget || e.target === contentWrapperRef.current) {
                closeLightbox();
              }
            }}
            className="fixed inset-0 z-[200] bg-black/90 backdrop-blur-xs flex flex-col items-center justify-center p-4 sm:p-8"
          >
            {counterLabel && (
              <div
                aria-live="polite"
                className="fixed top-5 left-5 z-10 px-3 py-1.5 rounded-full bg-black/60 text-white/85 font-mono text-xs tracking-widest border border-white/15 select-none"
              >
                {counterLabel}
              </div>
            )}

            <button
              ref={closeButtonRef}
              type="button"
              onClick={closeLightbox}
              aria-label={dict.close}
              title={dict.close}
              className="fixed top-4 right-4 z-10 flex items-center justify-center w-11 h-11 rounded-full bg-black/60 text-white/90 hover:bg-black/80 hover:text-white border border-white/15 transition-colors cursor-pointer"
            >
              <span
                className="material-symbols-outlined text-[22px]"
                style={{ fontFamily: 'Material Symbols Outlined' }}
                aria-hidden="true"
              >
                close
              </span>
            </button>

            {hasMultiple && (
              <>
                <button
                  type="button"
                  onClick={showPrevious}
                  aria-label={dict.previous}
                  title={dict.previous}
                  className="fixed left-3 sm:left-6 top-1/2 -translate-y-1/2 z-10 flex items-center justify-center w-11 h-11 rounded-full bg-black/60 text-white/90 hover:bg-black/80 hover:text-white border border-white/15 transition-colors cursor-pointer"
                >
                  <span
                    className="material-symbols-outlined text-[24px]"
                    style={{ fontFamily: 'Material Symbols Outlined' }}
                    aria-hidden="true"
                  >
                    chevron_left
                  </span>
                </button>
                <button
                  type="button"
                  onClick={showNext}
                  aria-label={dict.next}
                  title={dict.next}
                  className="fixed right-3 sm:right-6 top-1/2 -translate-y-1/2 z-10 flex items-center justify-center w-11 h-11 rounded-full bg-black/60 text-white/90 hover:bg-black/80 hover:text-white border border-white/15 transition-colors cursor-pointer"
                >
                  <span
                    className="material-symbols-outlined text-[24px]"
                    style={{ fontFamily: 'Material Symbols Outlined' }}
                    aria-hidden="true"
                  >
                    chevron_right
                  </span>
                </button>
              </>
            )}

            <div
              ref={contentWrapperRef}
              className="flex flex-col items-center justify-center max-w-[92vw] max-h-[92vh] pointer-events-none"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activeImage.src}
                alt={activeImage.alt}
                className="max-w-[92vw] max-h-[85vh] w-auto h-auto object-contain select-none shadow-2xl pointer-events-auto"
              />
              {activeImage.caption && (
                <p className="mt-4 text-sm sm:text-base text-white/85 italic text-center font-serif max-w-3xl px-2 pointer-events-auto">
                  {activeImage.caption}
                </p>
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div
      ref={containerRef}
      className={className ? `article-lightbox-scope ${className}` : 'article-lightbox-scope'}
      onClick={handleContainerClick}
      onKeyDown={handleContainerKeyDown}
    >
      {children}
      {modal}
    </div>
  );
}
