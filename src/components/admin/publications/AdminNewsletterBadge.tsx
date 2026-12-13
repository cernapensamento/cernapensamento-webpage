'use client';

import React, { useEffect, useRef, useState } from 'react';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import {
  ADMIN_NEWSLETTER_FILTERS,
  type AdminPublicationNewsletterInfo,
} from '@/lib/db/queries/adminPublications';

export interface AdminNewsletterBadgeProps {
  info: AdminPublicationNewsletterInfo;
  lang: Locale;
}

function formatDateTime(iso: string | null, lang: Locale): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(lang === 'gl' ? 'gl-ES' : 'es-ES', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

/**
 * Renders inline newsletter dispatch status (`Sent`, `Pending / Retrying N/5`,
 * `Failed N/5`, or `Not sent`) with an on-demand detail popover exposing
 * `attempts/5`, `last_status_code`, and `next_attempt_at` (never `request_id`).
 */
export default function AdminNewsletterBadge({ info, lang }: AdminNewsletterBadgeProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dict = getDictionaryClient(lang);
  const nlDict = dict.admin.publications.newsletter;

  useEffect(() => {
    if (!open) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  let label: string;
  let badgeClass: string;

  switch (info.status) {
    case ADMIN_NEWSLETTER_FILTERS.SENT:
      label = nlDict.sent;
      badgeClass =
        'border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300';
      break;
    case ADMIN_NEWSLETTER_FILTERS.PENDING:
      label = nlDict.pending
        .replace('{attempts}', String(info.attempts))
        .replace('{max}', String(info.maxAttempts));
      badgeClass = 'border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300';
      break;
    case ADMIN_NEWSLETTER_FILTERS.FAILED:
      label = nlDict.failed
        .replace('{attempts}', String(info.attempts))
        .replace('{max}', String(info.maxAttempts));
      badgeClass = 'border-red-600/40 bg-red-500/10 text-red-700 dark:text-red-300';
      break;
    case ADMIN_NEWSLETTER_FILTERS.NOT_SENT:
    default:
      label = nlDict.notSent;
      badgeClass = 'border-lines bg-surface text-charcoal/60';
      break;
  }

  return (
    <div ref={containerRef} className="relative inline-flex flex-col items-start gap-0.5">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        title={nlDict.detailsAria}
        className={`inline-flex items-center gap-1 px-2 py-0.5 border text-[11px] font-sans font-semibold whitespace-nowrap cursor-pointer transition-opacity hover:opacity-85 ${badgeClass}`}
      >
        <span>{label}</span>
      </button>

      {info.status === ADMIN_NEWSLETTER_FILTERS.SENT && info.sentAt && (
        <span className="text-[10px] font-mono text-charcoal/55 whitespace-nowrap">
          {formatDateTime(info.sentAt, lang)}
        </span>
      )}

      {open && (
        <div
          role="region"
          aria-label={nlDict.detailsAria}
          className="absolute right-0 top-full mt-1.5 z-40 w-60 bg-parchment border border-lines shadow-xl p-3 text-xs font-sans space-y-1.5"
        >
          <dl className="space-y-1">
            {info.sentAt && (
              <div className="flex items-center justify-between gap-2">
                <dt className="text-charcoal/60">{nlDict.sentAtLabel}</dt>
                <dd className="font-mono text-charcoal">{formatDateTime(info.sentAt, lang)}</dd>
              </div>
            )}
            <div className="flex items-center justify-between gap-2">
              <dt className="text-charcoal/60">{nlDict.attemptsLabel}</dt>
              <dd className="font-mono font-semibold text-charcoal">
                {info.attempts}/{info.maxAttempts}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-charcoal/60">{nlDict.statusCodeLabel}</dt>
              <dd className="font-mono text-charcoal">
                {info.lastStatusCode !== null ? String(info.lastStatusCode) : nlDict.noneValue}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-charcoal/60">{nlDict.nextAttemptLabel}</dt>
              <dd className="font-mono text-charcoal">
                {info.nextAttemptAt ? formatDateTime(info.nextAttemptAt, lang) : nlDict.noneValue}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}
