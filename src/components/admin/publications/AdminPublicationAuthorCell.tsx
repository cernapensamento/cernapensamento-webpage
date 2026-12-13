'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import type {
  AdminAuthorOption,
  AdminPublicationRow,
} from '@/lib/db/queries/adminPublications';
import { adminReassignPublicationAuthorAction } from '@/actions/admin/publications';
import { useToast } from '@/components/ui/FeedbackProvider';

export interface AdminPublicationAuthorCellProps {
  row: AdminPublicationRow;
  displayTitle: string;
  lang: Locale;
  canUpdateAny: boolean;
  eligibleAuthors: readonly AdminAuthorOption[];
  disabled?: boolean;
}

/**
 * Inline author reassignment cell for `/[lang]/admin/publications`.
 * Renders plain text when `publications:update_any` is missing; otherwise clicking
 * opens an inline `<select>` restricted to eligible authors holding `publications:create`.
 */
export default function AdminPublicationAuthorCell({
  row,
  displayTitle,
  lang,
  canUpdateAny,
  eligibleAuthors,
  disabled = false,
}: AdminPublicationAuthorCellProps) {
  const router = useRouter();
  const toast = useToast();
  const pubDict = getDictionaryClient(lang).admin.publications;

  const [isEditing, setIsEditing] = useState(false);
  const [isPending, startTransition] = useTransition();

  const currentAuthorName = row.author.fullName || '—';

  if (!canUpdateAny) {
    return <span>{currentAuthorName}</span>;
  }

  const currentAuthorInEligible = eligibleAuthors.some((opt) => opt.id === row.author.id);

  const handleSelectChange = (nextAuthorId: string) => {
    if (!nextAuthorId || nextAuthorId === row.author.id) {
      setIsEditing(false);
      return;
    }

    startTransition(async () => {
      try {
        const res = await adminReassignPublicationAuthorAction(row.id, nextAuthorId, lang);
        if (!res.success) {
          toast.error(res.error ?? pubDict.errors.reassignAuthorFailed);
          return;
        }

        setIsEditing(false);
        toast.success(pubDict.feedback.authorReassigned);
        router.refresh();
      } catch {
        toast.error(pubDict.errors.reassignAuthorFailed);
      }
    });
  };

  if (!isEditing) {
    return (
      <button
        type="button"
        disabled={disabled || isPending}
        onClick={() => setIsEditing(true)}
        aria-label={pubDict.actions.reassignAuthorAria.replace('{title}', displayTitle)}
        title={pubDict.actions.reassignAuthorAria.replace('{title}', displayTitle)}
        className="inline-flex items-center gap-1 text-left text-charcoal/85 hover:text-gold border-b border-dotted border-charcoal/30 hover:border-gold transition-colors cursor-pointer disabled:opacity-50"
      >
        <span>{currentAuthorName}</span>
      </button>
    );
  }

  return (
    <div className="inline-flex items-center gap-1">
      <select
        autoFocus
        aria-label={pubDict.actions.selectAuthorAria.replace('{title}', displayTitle)}
        value={row.author.id}
        disabled={disabled || isPending}
        onChange={(e) => handleSelectChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setIsEditing(false);
          }
        }}
        className="px-2 py-1 text-xs font-sans bg-surface border border-gold text-charcoal focus:outline-none disabled:opacity-50 cursor-pointer max-w-[180px]"
      >
        {!currentAuthorInEligible && row.author.id && (
          <option value={row.author.id} disabled>
            {currentAuthorName}
          </option>
        )}
        {eligibleAuthors.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.fullName}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={isPending}
        onClick={() => setIsEditing(false)}
        aria-label={pubDict.actions.cancelReassignAria}
        title={pubDict.actions.cancelReassignAria}
        className="inline-flex items-center justify-center w-6 h-6 border border-lines bg-surface text-charcoal/60 hover:text-charcoal hover:border-charcoal transition-colors cursor-pointer disabled:opacity-40"
      >
        ×
      </button>
    </div>
  );
}
