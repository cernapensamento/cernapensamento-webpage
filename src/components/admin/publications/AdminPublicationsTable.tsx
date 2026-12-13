'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import {
  PERMISSIONS,
  PUBLICATION_STATUSES,
  hasPermission,
  type PermissionValue,
} from '@/lib/db/schema';
import type { PublicationStatus } from '@/lib/db/types';
import {
  ADMIN_NEWSLETTER_FILTERS,
  deriveAdminLanguageBadge,
  resolveAdminPublicationTitle,
  type AdminAuthorOption,
  type AdminPublicationRow,
} from '@/lib/db/queries/adminPublications';
import {
  adminDeletePublicationAction,
  adminTogglePublicationPinAction,
  adminUpdatePublicationStatusAction,
} from '@/actions/admin/publications';
import { useToast } from '@/components/ui/FeedbackProvider';
import AdminConfirmModal, {
  type AdminConfirmImpactItem,
} from '@/components/admin/AdminConfirmModal';
import AdminNewsletterBadge from './AdminNewsletterBadge';
import AdminPublicationAuthorCell from './AdminPublicationAuthorCell';

export interface AdminPublicationsTableProps {
  lang: Locale;
  rows: readonly AdminPublicationRow[];
  permissions: readonly PermissionValue[];
  /** Eligible authors holding `publications:create` for inline reassignment. */
  eligibleAuthors?: readonly AdminAuthorOption[];
}

type PendingModal =
  | { kind: 'publish_newsletter'; row: AdminPublicationRow; targetStatus: PublicationStatus }
  | { kind: 'unpublish'; row: AdminPublicationRow; targetStatus: PublicationStatus }
  | { kind: 'delete'; row: AdminPublicationRow };

function formatShortDate(iso: string | null, lang: Locale): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(lang === 'gl' ? 'gl-ES' : 'es-ES', {
    dateStyle: 'short',
  }).format(date);
}

export default function AdminPublicationsTable({
  lang,
  rows,
  permissions,
  eligibleAuthors = [],
}: AdminPublicationsTableProps) {
  const router = useRouter();
  const toast = useToast();
  const dict = getDictionaryClient(lang);
  const pubDict = dict.admin.publications;

  const [pendingModal, setPendingModal] = useState<PendingModal | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const canPublish = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_PUBLISH);
  const canUpdateAny = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_UPDATE_ANY);
  const canPin = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_PIN);
  const canDeleteAny = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_DELETE_ANY);
  const canChangeAnyStatus = canPublish || canUpdateAny;

  const executeStatusChange = (row: AdminPublicationRow, targetStatus: PublicationStatus) => {
    if (isPending) return;
    setBusyRowId(row.id);
    setModalError(null);

    startTransition(async () => {
      try {
        const res = await adminUpdatePublicationStatusAction(row.id, targetStatus, lang);

        if (!res.success) {
          const message = res.error ?? pubDict.errors.statusUpdateFailed;
          setModalError(message);
          toast.error(message);
          return;
        }

        setPendingModal(null);
        setModalError(null);
        toast.success(pubDict.feedback.statusUpdated);
        router.refresh();
      } catch {
        const message = pubDict.errors.statusUpdateFailed;
        setModalError(message);
        toast.error(message);
      } finally {
        setBusyRowId(null);
      }
    });
  };

  const handleStatusSelectChange = (
    row: AdminPublicationRow,
    targetStatus: PublicationStatus
  ) => {
    if (isPending || targetStatus === row.status) return;
    setModalError(null);

    if (targetStatus === PUBLICATION_STATUSES.PUBLISHED && row.newsletterSentAt === null) {
      setPendingModal({ kind: 'publish_newsletter', row, targetStatus });
      return;
    }

    if (
      row.status === PUBLICATION_STATUSES.PUBLISHED &&
      (targetStatus === PUBLICATION_STATUSES.DRAFT ||
        targetStatus === PUBLICATION_STATUSES.IN_REVIEW)
    ) {
      setPendingModal({ kind: 'unpublish', row, targetStatus });
      return;
    }

    executeStatusChange(row, targetStatus);
  };

  const handleTogglePin = (row: AdminPublicationRow) => {
    if (!canPin || isPending) return;
    const nextPinned = !row.isPinned;
    setBusyRowId(row.id);

    startTransition(async () => {
      try {
        const res = await adminTogglePublicationPinAction(row.id, nextPinned, lang);

        if (!res.success) {
          toast.error(res.error ?? pubDict.errors.pinUpdateFailed);
          return;
        }

        toast.success(nextPinned ? pubDict.feedback.pinned : pubDict.feedback.unpinned);
        router.refresh();
      } catch {
        toast.error(pubDict.errors.pinUpdateFailed);
      } finally {
        setBusyRowId(null);
      }
    });
  };

  const handleConfirmDelete = (row: AdminPublicationRow) => {
    if (isPending) return;
    setBusyRowId(row.id);
    setModalError(null);

    startTransition(async () => {
      try {
        const res = await adminDeletePublicationAction(row.id, lang);

        if (!res.success) {
          const message = res.error ?? pubDict.errors.deleteFailed;
          setModalError(message);
          toast.error(message);
          return;
        }

        setPendingModal(null);
        setModalError(null);
        toast.success(pubDict.feedback.deleted);
        router.refresh();
      } catch {
        const message = pubDict.errors.deleteFailed;
        setModalError(message);
        toast.error(message);
      } finally {
        setBusyRowId(null);
      }
    });
  };

  const getNewsletterSummaryLabel = (row: AdminPublicationRow): string => {
    switch (row.newsletter.status) {
      case ADMIN_NEWSLETTER_FILTERS.SENT:
        return pubDict.newsletter.sent;
      case ADMIN_NEWSLETTER_FILTERS.PENDING:
        return pubDict.newsletter.pending
          .replace('{attempts}', String(row.newsletter.attempts))
          .replace('{max}', String(row.newsletter.maxAttempts));
      case ADMIN_NEWSLETTER_FILTERS.FAILED:
        return pubDict.newsletter.failed
          .replace('{attempts}', String(row.newsletter.attempts))
          .replace('{max}', String(row.newsletter.maxAttempts));
      default:
        return pubDict.newsletter.notSent;
    }
  };

  const deleteImpactItems: AdminConfirmImpactItem[] =
    pendingModal?.kind === 'delete'
      ? [
          {
            label: pubDict.modals.impactStatus,
            value: pubDict.statuses[pendingModal.row.status],
          },
          {
            label: pubDict.modals.impactComments,
            value: pendingModal.row.commentCount,
          },
          {
            label: pubDict.modals.impactTags,
            value: pendingModal.row.tagCount,
          },
          {
            label: pubDict.modals.impactNewsletter,
            value: getNewsletterSummaryLabel(pendingModal.row),
          },
        ]
      : [];

  if (rows.length === 0) {
    return (
      <div className="border border-lines bg-surface p-8 text-center">
        <p className="font-sans text-sm text-charcoal/70">{dict.admin.pagination.noResults}</p>
      </div>
    );
  }

  return (
    <>
      <div className="w-full overflow-x-auto border border-lines bg-parchment">
        <table className="w-full border-collapse text-left text-xs font-sans">
          <thead>
            <tr className="border-b border-lines bg-surface text-[10px] font-bold uppercase tracking-[0.16em] text-charcoal/65">
              <th className="py-3 px-4">{pubDict.columns.title}</th>
              <th className="py-3 px-3">{pubDict.columns.author}</th>
              <th className="py-3 px-3">{pubDict.columns.status}</th>
              <th className="py-3 px-3">{pubDict.columns.type}</th>
              <th className="py-3 px-3">{pubDict.columns.language}</th>
              <th className="py-3 px-3 text-center">{pubDict.columns.pinned}</th>
              <th className="py-3 px-3">{pubDict.columns.dates}</th>
              <th className="py-3 px-3">{pubDict.columns.newsletter}</th>
              <th className="py-3 px-4 text-right">{pubDict.columns.actions}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-lines">
            {rows.map((row) => {
              const displayTitle = resolveAdminPublicationTitle(
                row.title,
                lang,
                row.originalLanguage,
                row.slug
              );
              const langBadge = deriveAdminLanguageBadge(row.title, row.originalLanguage);
              const isRowBusy = isPending && busyRowId === row.id;

              return (
                <tr
                  key={row.id}
                  className="hover:bg-surface/60 transition-colors align-middle"
                >
                  {/* Title + Slug */}
                  <td className="py-3 px-4 max-w-[280px]">
                    <p className="font-serif text-sm font-semibold text-charcoal truncate" title={displayTitle}>
                      {displayTitle}
                    </p>
                    <p className="font-mono text-[11px] text-charcoal/55 truncate" title={row.slug}>
                      {row.slug}
                    </p>
                  </td>

                  {/* Author */}
                  <td className="py-3 px-3 whitespace-nowrap text-charcoal/85">
                    <AdminPublicationAuthorCell
                      row={row}
                      displayTitle={displayTitle}
                      lang={lang}
                      canUpdateAny={canUpdateAny}
                      eligibleAuthors={eligibleAuthors}
                      disabled={isRowBusy}
                    />
                  </td>

                  {/* Inline Status Override */}
                  <td className="py-3 px-3 whitespace-nowrap">
                    {canChangeAnyStatus ? (
                      <select
                        aria-label={pubDict.actions.statusAria.replace('{title}', displayTitle)}
                        value={row.status}
                        disabled={isRowBusy}
                        onChange={(e) =>
                          handleStatusSelectChange(row, e.target.value as PublicationStatus)
                        }
                        className="px-2 py-1 text-xs font-sans bg-surface border border-lines text-charcoal focus:border-gold focus:outline-none disabled:opacity-50 cursor-pointer"
                      >
                        <option
                          value={PUBLICATION_STATUSES.DRAFT}
                          disabled={!canUpdateAny && row.status !== PUBLICATION_STATUSES.DRAFT}
                        >
                          {pubDict.statuses.draft}
                        </option>
                        <option
                          value={PUBLICATION_STATUSES.IN_REVIEW}
                          disabled={
                            !canUpdateAny && row.status !== PUBLICATION_STATUSES.IN_REVIEW
                          }
                        >
                          {pubDict.statuses.in_review}
                        </option>
                        <option
                          value={PUBLICATION_STATUSES.PUBLISHED}
                          disabled={!canPublish && row.status !== PUBLICATION_STATUSES.PUBLISHED}
                        >
                          {pubDict.statuses.published}
                        </option>
                      </select>
                    ) : (
                      <span className="inline-block px-2 py-0.5 border border-lines bg-surface text-[11px] font-semibold text-charcoal/80">
                        {pubDict.statuses[row.status]}
                      </span>
                    )}
                  </td>

                  {/* Type */}
                  <td className="py-3 px-3 whitespace-nowrap text-charcoal/80">
                    {pubDict.types[row.type]}
                  </td>

                  {/* Language Mode */}
                  <td className="py-3 px-3 whitespace-nowrap">
                    <span className="inline-block px-1.5 py-0.5 border border-lines bg-surface font-mono text-[10px] font-bold tracking-wider text-charcoal/80">
                      {langBadge}
                    </span>
                  </td>

                  {/* Pinned Toggle */}
                  <td className="py-3 px-3 text-center whitespace-nowrap">
                    {canPin ? (
                      <button
                        type="button"
                        onClick={() => handleTogglePin(row)}
                        disabled={isRowBusy}
                        aria-pressed={row.isPinned}
                        aria-label={
                          row.isPinned ? pubDict.actions.unpinAria : pubDict.actions.pinAria
                        }
                        title={
                          row.isPinned ? pubDict.actions.unpinAria : pubDict.actions.pinAria
                        }
                        className={`inline-flex items-center justify-center w-7 h-7 border transition-colors cursor-pointer disabled:opacity-40 ${
                          row.isPinned
                            ? 'border-gold bg-gold/15 text-gold hover:bg-gold/25'
                            : 'border-lines bg-surface text-charcoal/40 hover:text-charcoal hover:border-charcoal'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                          push_pin
                        </span>
                      </button>
                    ) : (
                      <span
                        className={`text-[11px] font-semibold ${
                          row.isPinned ? 'text-gold' : 'text-charcoal/35'
                        }`}
                      >
                        {row.isPinned ? pubDict.actions.pinnedLabel : '—'}
                      </span>
                    )}
                  </td>

                  {/* Dates */}
                  <td className="py-3 px-3 whitespace-nowrap font-mono text-[11px] text-charcoal/70 space-y-0.5">
                    <div>
                      <span className="text-charcoal/45 mr-1">{pubDict.dates.updated}</span>
                      {formatShortDate(row.updatedAt, lang)}
                    </div>
                    {row.publishedAt && (
                      <div>
                        <span className="text-charcoal/45 mr-1">{pubDict.dates.published}</span>
                        {formatShortDate(row.publishedAt, lang)}
                      </div>
                    )}
                  </td>

                  {/* Inline Newsletter Status */}
                  <td className="py-3 px-3 whitespace-nowrap">
                    <AdminNewsletterBadge info={row.newsletter} lang={lang} />
                  </td>

                  {/* Compact Row Actions */}
                  <td className="py-3 px-4 whitespace-nowrap text-right">
                    <div className="inline-flex items-center justify-end gap-2">
                      {canUpdateAny && row.slug && (
                        <Link
                          href={`/${lang}/admin/publications/${row.slug}/edit`}
                          className="px-2 py-1 border border-lines bg-surface text-[11px] font-bold uppercase tracking-[0.1em] text-charcoal/80 hover:border-gold hover:text-gold transition-colors"
                        >
                          {pubDict.actions.edit}
                        </Link>
                      )}

                      {row.status === PUBLICATION_STATUSES.PUBLISHED && row.slug && (
                        <Link
                          href={`/${lang}/articulo/${row.slug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2 py-1 border border-lines bg-surface text-[11px] font-bold uppercase tracking-[0.1em] text-charcoal/80 hover:border-charcoal hover:text-charcoal transition-colors"
                        >
                          {pubDict.actions.viewLive}
                        </Link>
                      )}

                      {canDeleteAny && (
                        <button
                          type="button"
                          onClick={() => {
                            setModalError(null);
                            setPendingModal({ kind: 'delete', row });
                          }}
                          disabled={isRowBusy}
                          className="px-2 py-1 border border-red-600/40 bg-red-500/5 text-[11px] font-bold uppercase tracking-[0.1em] text-red-700 dark:text-red-300 hover:bg-red-600 hover:text-white hover:border-red-600 transition-colors cursor-pointer disabled:opacity-40"
                        >
                          {pubDict.actions.delete}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Newsletter delivery warning modal before publishing */}
      <AdminConfirmModal
        open={pendingModal?.kind === 'publish_newsletter'}
        lang={lang}
        variant="warning"
        eyebrow={pubDict.modals.publishNewsletterEyebrow}
        title={pubDict.modals.publishNewsletterTitle}
        description={pubDict.modals.publishNewsletterDescription}
        confirmLabel={pubDict.modals.publishNewsletterConfirm}
        isPending={isPending}
        errorMessage={modalError}
        onClose={() => {
          setPendingModal(null);
          setModalError(null);
        }}
        onConfirm={() => {
          if (pendingModal?.kind === 'publish_newsletter') {
            executeStatusChange(pendingModal.row, pendingModal.targetStatus);
          }
        }}
      />

      {/* Unpublish warning modal */}
      <AdminConfirmModal
        open={pendingModal?.kind === 'unpublish'}
        lang={lang}
        variant="warning"
        eyebrow={pubDict.modals.unpublishEyebrow}
        title={pubDict.modals.unpublishTitle}
        description={pubDict.modals.unpublishDescription}
        confirmLabel={pubDict.modals.unpublishConfirm}
        isPending={isPending}
        errorMessage={modalError}
        onClose={() => {
          setPendingModal(null);
          setModalError(null);
        }}
        onConfirm={() => {
          if (pendingModal?.kind === 'unpublish') {
            executeStatusChange(pendingModal.row, pendingModal.targetStatus);
          }
        }}
      />

      {/* Typed-slug hard-delete modal with live impact counts */}
      <AdminConfirmModal
        open={pendingModal?.kind === 'delete'}
        lang={lang}
        variant="danger"
        eyebrow={pubDict.modals.deleteEyebrow}
        title={pubDict.modals.deleteTitle}
        description={pubDict.modals.deleteDescription}
        impactItems={deleteImpactItems}
        confirmPhrase={pendingModal?.kind === 'delete' ? pendingModal.row.slug : undefined}
        confirmLabel={pubDict.modals.deleteConfirm}
        isPending={isPending}
        errorMessage={modalError}
        onClose={() => {
          setPendingModal(null);
          setModalError(null);
        }}
        onConfirm={() => {
          if (pendingModal?.kind === 'delete') {
            handleConfirmDelete(pendingModal.row);
          }
        }}
      />
    </>
  );
}
