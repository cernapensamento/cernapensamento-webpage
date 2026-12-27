"use client";

import React, { useEffect, useId, useRef, useState } from 'react';
import type { Locale } from '@/i18n-config';
import { getDictionaryClient } from '@/dictionaries/client';
import { normalizeArticleUrl } from '@/lib/editor/articleLinks';

interface EditorLinkDialogProps {
  routeLang: Locale;
  initialUrl: string;
  isEditingExistingLink: boolean;
  onApply: (normalizedUrl: string) => void;
  onRemove: () => void;
  onClose: () => void;
}

export default function EditorLinkDialog({
  routeLang,
  initialUrl,
  isEditingExistingLink,
  onApply,
  onRemove,
  onClose,
}: EditorLinkDialogProps) {
  const dict = getDictionaryClient(routeLang).articleEditor;
  const linkDict = dict.linkDialog;
  const titleId = useId();
  const inputId = useId();
  const errorId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [urlValue, setUrlValue] = useState(initialUrl);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    if (initialUrl) {
      input.select();
    }
  }, [initialUrl]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }

    if (e.key === 'Tab' && dialogRef.current) {
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (e.shiftKey) {
        if (!active || !dialogRef.current.contains(active) || active === first) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || !dialogRef.current.contains(active) || active === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlValue.trim();
    if (!trimmed) {
      setErrorMessage(linkDict.emptyUrl);
      inputRef.current?.focus();
      return;
    }

    const normalized = normalizeArticleUrl(trimmed);
    if (!normalized) {
      setErrorMessage(linkDict.invalidUrl);
      inputRef.current?.focus();
      return;
    }

    setErrorMessage(null);
    onApply(normalized);
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-charcoal/40 backdrop-blur-[2px] p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-md bg-parchment border border-lines shadow-2xl p-6 space-y-5"
      >
        <div className="flex items-center justify-between gap-4 border-b border-lines pb-3">
          <h2 id={titleId} className="font-serif text-xl text-charcoal font-bold">
            {isEditingExistingLink ? linkDict.editTitle : linkDict.title}
          </h2>
          <button
            type="button"
            aria-label={dict.cancel}
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center text-charcoal/60 hover:text-charcoal hover:bg-lines/30 transition-colors cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <label
              htmlFor={inputId}
              className="block text-xs font-sans uppercase tracking-widest text-charcoal/70"
            >
              {linkDict.urlLabel}
            </label>
            <input
              ref={inputRef}
              id={inputId}
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={urlValue}
              onChange={(e) => {
                setUrlValue(e.target.value);
                if (errorMessage) setErrorMessage(null);
              }}
              placeholder={linkDict.urlPlaceholder}
              aria-invalid={errorMessage ? 'true' : 'false'}
              aria-describedby={errorMessage ? errorId : undefined}
              className="w-full bg-surface border border-lines px-3 py-2.5 text-sm font-sans text-charcoal placeholder:text-charcoal/40 focus:outline-none focus:border-gold transition-colors"
            />
            {errorMessage && (
              <p
                id={errorId}
                role="alert"
                className="text-xs font-sans text-red-700 dark:text-red-400 pt-1"
              >
                {errorMessage}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div>
              {isEditingExistingLink && (
                <button
                  type="button"
                  onClick={onRemove}
                  className="px-3 py-2 border border-red-700/40 text-red-700 dark:border-red-400/40 dark:text-red-400 text-xs font-sans uppercase tracking-widest hover:bg-red-700 hover:text-parchment dark:hover:bg-red-500 dark:hover:text-parchment transition-colors cursor-pointer"
                >
                  {linkDict.remove}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 border border-lines text-charcoal/80 text-xs font-sans uppercase tracking-widest hover:bg-lines/30 transition-colors cursor-pointer"
              >
                {dict.cancel}
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-charcoal text-parchment text-xs font-sans uppercase tracking-widest hover:bg-gold transition-colors cursor-pointer"
              >
                {linkDict.apply}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
