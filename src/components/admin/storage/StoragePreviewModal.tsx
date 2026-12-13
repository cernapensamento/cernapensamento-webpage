'use client';

import React, { useEffect, useId, useRef } from 'react';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import { formatStorageBytes, type StorageObjectWithEntity } from '@/lib/admin';
import { useDialogFocusTrap } from '@/components/admin/useDialogFocusTrap';

export interface StoragePreviewModalProps {
  item: StorageObjectWithEntity | null;
  lang: Locale;
  onClose: () => void;
}

/**
 * On-demand media preview modal.
 * Renders an `<img>` element strictly when opened so the table itself incurs zero eager image egress.
 */
export default function StoragePreviewModal({ item, lang, onClose }: StoragePreviewModalProps) {
  const titleId = useId();
  const dialogPanelRef = useRef<HTMLDivElement | null>(null);
  const dict = getDictionaryClient(lang);
  const storageDict = dict.admin.storage;
  const modalDict = dict.admin.modal;

  useDialogFocusTrap(Boolean(item), dialogPanelRef);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const isImage = Boolean(item.mimeType?.startsWith('image/'));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        ref={dialogPanelRef}
        tabIndex={-1}
        className="w-full max-w-2xl bg-parchment text-charcoal border border-lines shadow-2xl p-6 space-y-5 max-h-[90vh] overflow-y-auto focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-lines pb-3">
          <div className="min-w-0 space-y-1">
            <p className="text-[10px] font-sans font-bold uppercase tracking-[0.2em] text-gold">
              {storageDict.previewModal.eyebrow}
            </p>
            <h3 id={titleId} className="font-serif text-xl font-bold text-charcoal truncate">
              {item.filename}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={modalDict.close}
            className="text-charcoal/60 hover:text-charcoal p-1 cursor-pointer"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        <div className="border border-lines bg-surface flex items-center justify-center p-4 min-h-[200px]">
          {isImage ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- On-demand raw preview of dynamic storage URLs without Next Image proxy overhead */}
              <img
                src={item.publicUrl}
                alt={item.filename}
                className="max-h-[52vh] max-w-full object-contain"
              />
            </>
          ) : (
            <div className="flex flex-col items-center gap-2 text-charcoal/60 py-6">
              <span className="material-symbols-outlined text-[40px]" aria-hidden="true">
                inventory_2
              </span>
              <span className="font-mono text-xs">{item.mimeType ?? item.filename}</span>
            </div>
          )}
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 border border-lines bg-surface p-4 text-xs font-sans">
          <div className="sm:col-span-3 min-w-0">
            <dt className="text-charcoal/60 uppercase tracking-wider text-[10px] font-bold">
              {storageDict.previewModal.pathLabel}
            </dt>
            <dd className="font-mono text-charcoal break-all mt-0.5">{item.path}</dd>
          </div>
          <div>
            <dt className="text-charcoal/60 uppercase tracking-wider text-[10px] font-bold">
              {storageDict.previewModal.sizeLabel}
            </dt>
            <dd className="font-semibold text-charcoal mt-0.5">
              {formatStorageBytes(item.sizeBytes)}
            </dd>
          </div>
          <div>
            <dt className="text-charcoal/60 uppercase tracking-wider text-[10px] font-bold">
              {storageDict.previewModal.mimeLabel}
            </dt>
            <dd className="font-mono text-charcoal mt-0.5">{item.mimeType ?? '—'}</dd>
          </div>
        </dl>

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-lines">
          <a
            href={item.publicUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-lines text-charcoal hover:border-gold hover:text-gold transition-colors"
          >
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              open_in_new
            </span>
            <span>{storageDict.previewModal.openInNewTab}</span>
          </a>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-charcoal bg-charcoal text-parchment hover:bg-gold hover:border-gold hover:text-charcoal transition-colors cursor-pointer"
          >
            {modalDict.close}
          </button>
        </div>
      </div>
    </div>
  );
}
