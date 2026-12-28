'use client';

import { useEffect, type RefObject } from 'react';
import { getFocusableElements, trapDialogTabKey } from '@/lib/utils/focusTrap';

/**
 * Manages accessible dialog focus: moves initial focus into `containerRef` on open,
 * traps `Tab` / `Shift+Tab` within enabled focusable descendants, and restores focus
 * to the previously focused element on close.
 */
export function useDialogFocusTrap(
  isOpen: boolean,
  containerRef: RefObject<HTMLElement | null>
): void {
  useEffect(() => {
    if (!isOpen) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const container = containerRef.current;

    if (container) {
      const focusables = getFocusableElements(container);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        container.focus();
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      trapDialogTabKey(event, containerRef.current);
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [isOpen, containerRef]);
}
