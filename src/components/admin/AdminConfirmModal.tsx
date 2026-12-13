'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import { useDialogFocusTrap } from './useDialogFocusTrap';

export interface AdminConfirmImpactItem {
  label: string;
  value: string | number;
}

export interface AdminConfirmModalProps {
  open: boolean;
  lang: Locale;
  eyebrow?: string;
  title: string;
  description?: string;
  variant?: 'default' | 'warning' | 'danger';
  /** High-impact deletions: live summary rows displayed above confirmation controls. */
  impactItems?: readonly AdminConfirmImpactItem[];
  /** High-impact deletions: exact phrase (e.g. email or slug) user must type to enable confirm. */
  confirmPhrase?: string;
  /** When set, renders a blocked-operation state and disables confirmation. */
  blockedReason?: string | null;
  confirmLabel?: string;
  cancelLabel?: string;
  isPending?: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  onConfirm?: () => void | Promise<void>;
}

export default function AdminConfirmModal({
  open,
  lang,
  eyebrow,
  title,
  description,
  variant = 'default',
  impactItems,
  confirmPhrase,
  blockedReason,
  confirmLabel,
  cancelLabel,
  isPending = false,
  errorMessage,
  onClose,
  onConfirm,
}: AdminConfirmModalProps) {
  const [typedValue, setTypedValue] = useState('');
  const [prevOpen, setPrevOpen] = useState(open);
  const [prevConfirmPhrase, setPrevConfirmPhrase] = useState(confirmPhrase);
  const titleId = useId();
  const inputId = useId();
  const dialogPanelRef = useRef<HTMLDivElement | null>(null);
  const dict = getDictionaryClient(lang);
  const modalDict = dict.admin.modal;

  useDialogFocusTrap(open, dialogPanelRef);

  if (open !== prevOpen || confirmPhrase !== prevConfirmPhrase) {
    setPrevOpen(open);
    setPrevConfirmPhrase(confirmPhrase);
    if (!open || confirmPhrase !== prevConfirmPhrase) {
      setTypedValue('');
    }
  }

  const handleClose = () => {
    if (isPending) return;
    setTypedValue('');
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isPending) {
        setTypedValue('');
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, isPending, onClose]);

  if (!open) return null;

  const isBlocked = Boolean(blockedReason);
  const requiresTypedConfirm = Boolean(confirmPhrase && !isBlocked);
  const typedMatches = !requiresTypedConfirm || typedValue.trim() === confirmPhrase;
  const canConfirm = !isBlocked && !isPending && typedMatches;

  const confirmButtonClasses =
    variant === 'danger'
      ? 'border-red-600 bg-red-600 text-white hover:bg-red-700 hover:border-red-700'
      : variant === 'warning'
        ? 'border-gold bg-gold text-charcoal hover:bg-charcoal hover:border-charcoal hover:text-parchment'
        : 'border-charcoal bg-charcoal text-parchment hover:bg-gold hover:border-gold hover:text-charcoal';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={handleClose}
    >
      <div
        ref={dialogPanelRef}
        tabIndex={-1}
        className="w-full max-w-lg bg-parchment text-charcoal border border-lines shadow-2xl p-6 space-y-5 focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-1 border-b border-lines pb-3">
          {eyebrow && (
            <p className="text-[10px] font-sans font-bold uppercase tracking-[0.2em] text-gold">
              {eyebrow}
            </p>
          )}
          <h3 id={titleId} className="font-serif text-xl font-bold text-charcoal">
            {title}
          </h3>
        </div>

        {isBlocked ? (
          <div
            role="alert"
            className="border border-red-500/40 bg-red-500/5 p-4 text-sm text-red-700 dark:text-red-300 space-y-1"
          >
            <p className="font-sans font-bold uppercase tracking-wider text-[11px]">
              {modalDict.blockedTitle}
            </p>
            <p className="font-sans leading-relaxed">{blockedReason}</p>
          </div>
        ) : (
          <>
            {description && (
              <p className="font-sans text-sm text-charcoal/80 leading-relaxed">
                {description}
              </p>
            )}

            {impactItems && impactItems.length > 0 && (
              <div className="border border-lines bg-surface p-4 space-y-2">
                <p className="text-[10px] font-sans font-bold uppercase tracking-[0.18em] text-charcoal/60">
                  {modalDict.impactSummaryTitle}
                </p>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs font-sans">
                  {impactItems.map((item) => (
                    <div key={item.label} className="flex items-baseline justify-between gap-2 sm:block">
                      <dt className="text-charcoal/60">{item.label}</dt>
                      <dd className="font-semibold text-charcoal">{item.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}

            {requiresTypedConfirm && confirmPhrase && (
              <div className="space-y-2">
                <label htmlFor={inputId} className="block font-sans text-xs text-charcoal/80">
                  {modalDict.typeToConfirmPrefix}{' '}
                  <code className="font-mono font-bold bg-surface border border-lines px-1.5 py-0.5 text-charcoal">
                    {confirmPhrase}
                  </code>{' '}
                  {modalDict.typeToConfirmSuffix}
                </label>
                <input
                  id={inputId}
                  type="text"
                  value={typedValue}
                  onChange={(e) => setTypedValue(e.target.value)}
                  disabled={isPending}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={confirmPhrase}
                  className="w-full px-3 py-2 text-sm font-mono bg-surface border border-lines text-charcoal focus:border-gold focus:outline-none disabled:opacity-50"
                />
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="border border-red-500/40 bg-red-500/5 px-3 py-2 text-xs font-sans text-red-700 dark:text-red-300"
              >
                {errorMessage}
              </div>
            )}
          </>
        )}

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-lines">
          {isBlocked ? (
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-charcoal bg-charcoal text-parchment hover:bg-gold hover:border-gold hover:text-charcoal transition-colors cursor-pointer"
            >
              {modalDict.close}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={handleClose}
                disabled={isPending}
                className="px-4 py-2 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-lines text-charcoal/70 hover:text-charcoal hover:border-charcoal transition-colors disabled:opacity-50 cursor-pointer"
              >
                {cancelLabel ?? modalDict.cancel}
              </button>
              <button
                type="button"
                onClick={() => void onConfirm?.()}
                disabled={!canConfirm}
                className={`px-4 py-2 text-xs font-sans font-bold uppercase tracking-[0.14em] border transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${confirmButtonClasses}`}
              >
                {isPending ? modalDict.processing : (confirmLabel ?? modalDict.confirm)}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
