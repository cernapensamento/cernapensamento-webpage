'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import {
  ADMIN_QUERY_KEYS,
  buildAdminPageHref,
  buildAdminQueryString,
} from '@/lib/admin/searchParams';
import { resolvePublicationLocale } from '@/lib/i18n/publicationLanguage';
import { PUBLICATION_STATUSES, type PublicationStatusValue } from '@/lib/db/schema';
import type {
  AdminCommentRow,
  AdminCommentFilterOptions,
  AdminCommentPublication,
  AdminCommentPublicationOption,
} from '@/lib/db/queries/comments';
import { deleteAdminCommentAction } from '@/actions/admin/comments';
import { useToast } from '@/components/ui/FeedbackProvider';
import AdminSearchBar from './AdminSearchBar';
import AdminConfirmModal from './AdminConfirmModal';

const COMMENT_PREVIEW_MAX_LENGTH = 140;
const MODAL_SNIPPET_MAX_LENGTH = 160;

export interface AdminCommentsModerationProps {
  lang: Locale;
  comments: AdminCommentRow[];
  total: number;
  page: number;
  totalPages: number;
  filterOptions: AdminCommentFilterOptions;
  initialPublicationId?: string;
  initialAuthorId?: string;
  initialQuery?: string;
}

function truncateText(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function getLocalizedPublicationTitle(
  pub: Pick<AdminCommentPublication | AdminCommentPublicationOption, 'title' | 'original_language' | 'slug'>,
  lang: Locale,
  untitledFallback: string
): string {
  const { actualLocale } = resolvePublicationLocale(
    { title: pub.title, original_language: pub.original_language },
    lang
  );
  const titleObj = pub.title as Record<string, string | undefined> | null | undefined;
  const resolved = titleObj?.[actualLocale]?.trim();
  if (resolved) return resolved;
  return pub.slug || untitledFallback;
}

function formatCommentDate(isoDate: string, lang: Locale): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat(lang === 'gl' ? 'gl-ES' : 'es-ES', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function getStatusBadgeLabel(
  status: PublicationStatusValue,
  badges: { draft: string; in_review: string; published: string }
): string {
  switch (status) {
    case PUBLICATION_STATUSES.DRAFT:
      return badges.draft;
    case PUBLICATION_STATUSES.IN_REVIEW:
      return badges.in_review;
    case PUBLICATION_STATUSES.PUBLISHED:
    default:
      return badges.published;
  }
}

export default function AdminCommentsModeration({
  lang,
  comments,
  total,
  page,
  totalPages,
  filterOptions,
  initialPublicationId = '',
  initialAuthorId = '',
  initialQuery = '',
}: AdminCommentsModerationProps) {
  const dict = getDictionaryClient(lang);
  const cDict = dict.admin.comments;
  const pDict = dict.admin.pagination;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const toast = useToast();

  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [deleteTarget, setDeleteTarget] = useState<AdminCommentRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const activePublicationId =
    searchParams.get(ADMIN_QUERY_KEYS.PUBLICATION) ?? initialPublicationId;
  const activeAuthorId = searchParams.get(ADMIN_QUERY_KEYS.AUTHOR) ?? initialAuthorId;
  const activeQuery = searchParams.get(ADMIN_QUERY_KEYS.Q) ?? initialQuery;
  const hasActiveFilters = Boolean(activeQuery || activePublicationId || activeAuthorId);

  const isOutOfRange = total > 0 && page > totalPages;
  const totalCountLabel = (
    total === 1 ? cDict.totalCountSingular : cDict.totalCountPlural
  ).replace('{count}', String(total));

  const toggleExpanded = (commentId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(commentId)) {
        next.delete(commentId);
      } else {
        next.add(commentId);
      }
      return next;
    });
  };

  const handleFilterChange = (key: string, value: string) => {
    const query = buildAdminQueryString(
      searchParams,
      { [key]: value || null },
      { resetPagination: true }
    );
    const nextHref = query ? `${pathname}?${query}` : pathname;
    router.replace(nextHref, { scroll: false });
  };

  const handleClearFilters = () => {
    router.replace(pathname, { scroll: false });
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    setDeleteError(null);
    const target = deleteTarget;

    startTransition(async () => {
      const result = await deleteAdminCommentAction({
        commentId: target.id,
        publicationSlug: target.publication?.slug ?? null,
        lang,
      });

      if (!result.success) {
        setDeleteError(result.error ?? cDict.errors.deleteFailed);
        return;
      }

      setDeleteTarget(null);
      setDeleteError(null);
      toast.success(cDict.toast.deleted);
      router.refresh();
    });
  };

  const currentQueryString = searchParams.toString();

  return (
    <section className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-serif text-2xl font-bold text-charcoal">{cDict.title}</h2>
          <p className="font-sans text-sm text-charcoal/70">{cDict.description}</p>
        </div>
        <span className="text-xs font-mono uppercase tracking-[0.14em] text-charcoal/60 border border-lines bg-surface px-3 py-1.5 self-start md:self-auto">
          {totalCountLabel}
        </span>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3 border border-lines bg-surface/60 p-4">
        <AdminSearchBar
          lang={lang}
          placeholder={cDict.searchPlaceholder}
          className="lg:max-w-sm"
        />

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
          <label className="flex flex-col gap-1 flex-1 min-w-0">
            <span className="sr-only">{cDict.filterPublicationLabel}</span>
            <select
              aria-label={cDict.filterPublicationLabel}
              value={activePublicationId}
              onChange={(e) =>
                handleFilterChange(ADMIN_QUERY_KEYS.PUBLICATION, e.target.value)
              }
              className="w-full px-3 py-2 text-sm font-sans bg-parchment border border-lines text-charcoal focus:border-gold focus:outline-none"
            >
              <option value="">{cDict.allPublications}</option>
              {filterOptions.publications.map((pub) => (
                <option key={pub.id} value={pub.id}>
                  {getLocalizedPublicationTitle(pub, lang, cDict.untitledPublication)}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 flex-1 min-w-0">
            <span className="sr-only">{cDict.filterAuthorLabel}</span>
            <select
              aria-label={cDict.filterAuthorLabel}
              value={activeAuthorId}
              onChange={(e) => handleFilterChange(ADMIN_QUERY_KEYS.AUTHOR, e.target.value)}
              className="w-full px-3 py-2 text-sm font-sans bg-parchment border border-lines text-charcoal focus:border-gold focus:outline-none"
            >
              <option value="">{cDict.allAuthors}</option>
              {filterOptions.authors.map((author) => (
                <option key={author.id} value={author.id}>
                  {author.full_name}
                </option>
              ))}
            </select>
          </label>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="px-3 py-2 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-lines text-charcoal/70 hover:text-charcoal hover:border-charcoal transition-colors whitespace-nowrap cursor-pointer"
            >
              {cDict.clearFilters}
            </button>
          )}
        </div>
      </div>

      {/* Out-of-range page state */}
      {isOutOfRange ? (
        <div className="border border-lines bg-surface p-8 text-center space-y-4">
          <p className="font-sans text-sm text-charcoal/70">{pDict.outOfRange}</p>
          <Link
            href={buildAdminPageHref(pathname, currentQueryString, 1)}
            className="inline-flex items-center px-4 py-2 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-charcoal bg-charcoal text-parchment hover:bg-gold hover:border-gold hover:text-charcoal transition-colors"
          >
            {pDict.backToFirstPage}
          </Link>
        </div>
      ) : comments.length === 0 ? (
        <div className="border border-lines bg-surface p-8 text-center">
          <p className="font-sans text-sm text-charcoal/70">
            {hasActiveFilters ? pDict.noResults : cDict.empty}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto border border-lines bg-parchment">
          <table className="w-full text-left border-collapse min-w-[760px]">
            <thead>
              <tr className="border-b border-lines bg-surface/70 text-[10px] font-sans font-bold uppercase tracking-[0.18em] text-charcoal/60">
                <th className="py-3 px-4 w-[18%]">{cDict.columns.author}</th>
                <th className="py-3 px-4 w-[42%]">{cDict.columns.comment}</th>
                <th className="py-3 px-4 w-[20%]">{cDict.columns.publication}</th>
                <th className="py-3 px-4 w-[12%] whitespace-nowrap">{cDict.columns.date}</th>
                <th className="py-3 px-4 w-[8%] text-right">{cDict.columns.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-lines text-sm font-sans">
              {comments.map((comment) => {
                const isExpanded = expandedIds.has(comment.id);
                const authorName = comment.author?.full_name || cDict.unknownAuthor;
                const pubTitle = comment.publication
                  ? getLocalizedPublicationTitle(
                      comment.publication,
                      lang,
                      cDict.untitledPublication
                    )
                  : cDict.unknownPublication;
                const previewText = truncateText(comment.content, COMMENT_PREVIEW_MAX_LENGTH);

                return (
                  <tr
                    key={comment.id}
                    className="align-top hover:bg-surface/40 transition-colors"
                  >
                    <td className="py-3.5 px-4">
                      {comment.author?.slug ? (
                        <Link
                          href={`/${lang}/autor/${comment.author.slug}`}
                          className="font-semibold text-charcoal hover:text-gold transition-colors"
                        >
                          {authorName}
                        </Link>
                      ) : (
                        <span className="font-semibold text-charcoal">{authorName}</span>
                      )}
                    </td>

                    <td className="py-3.5 px-4">
                      <button
                        type="button"
                        onClick={() => toggleExpanded(comment.id)}
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? cDict.collapseComment : cDict.expandComment}
                        className="w-full text-left group cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-gold"
                      >
                        <p
                          className={
                            isExpanded
                              ? 'text-charcoal whitespace-pre-wrap break-words leading-relaxed'
                              : 'text-charcoal/85 group-hover:text-charcoal leading-relaxed'
                          }
                        >
                          {isExpanded ? comment.content : previewText}
                        </p>
                        <span className="inline-block mt-1 text-[10px] font-bold uppercase tracking-[0.14em] text-gold">
                          {isExpanded ? cDict.collapseComment : cDict.expandComment}
                        </span>
                      </button>
                    </td>

                    <td className="py-3.5 px-4 space-y-1">
                      {comment.publication ? (
                        <>
                          <Link
                            href={`/${lang}/articulo/${comment.publication.slug}`}
                            className="block text-charcoal hover:text-gold transition-colors font-medium leading-snug"
                          >
                            {pubTitle}
                          </Link>
                          {comment.publication.status !== PUBLICATION_STATUSES.PUBLISHED && (
                            <span className="inline-block text-[10px] font-mono uppercase tracking-[0.12em] px-1.5 py-0.5 border border-lines bg-surface text-charcoal/70">
                              {getStatusBadgeLabel(comment.publication.status, cDict.statusBadge)}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-charcoal/50 italic">{pubTitle}</span>
                      )}
                    </td>

                    <td className="py-3.5 px-4 whitespace-nowrap font-mono text-xs text-charcoal/65">
                      {formatCommentDate(comment.updated_at, lang)}
                    </td>

                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget(comment);
                        }}
                        className="px-2.5 py-1 text-xs font-sans font-bold uppercase tracking-[0.12em] border border-red-500/40 text-red-700 dark:text-red-400 hover:bg-red-600 hover:border-red-600 hover:text-white transition-colors cursor-pointer"
                      >
                        {cDict.deleteAction}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Offset Pagination Controls */}
      {totalPages > 1 && !isOutOfRange && (
        <nav
          aria-label={pDict.ariaLabel}
          className="flex items-center justify-between gap-4 pt-2 border-t border-lines"
        >
          <p className="text-xs font-mono text-charcoal/65">
            {pDict.pageOf
              .replace('{page}', String(page))
              .replace('{total}', String(totalPages))}
          </p>
          <div className="flex items-center gap-2">
            {page > 1 ? (
              <Link
                href={buildAdminPageHref(pathname, currentQueryString, page - 1)}
                className="px-3 py-1.5 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-lines text-charcoal hover:border-charcoal transition-colors"
              >
                {pDict.previous}
              </Link>
            ) : (
              <span className="px-3 py-1.5 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-lines text-charcoal/30 select-none">
                {pDict.previous}
              </span>
            )}

            {page < totalPages ? (
              <Link
                href={buildAdminPageHref(pathname, currentQueryString, page + 1)}
                className="px-3 py-1.5 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-lines text-charcoal hover:border-charcoal transition-colors"
              >
                {pDict.next}
              </Link>
            ) : (
              <span className="px-3 py-1.5 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-lines text-charcoal/30 select-none">
                {pDict.next}
              </span>
            )}
          </div>
        </nav>
      )}

      {/* Standard Contextual Delete Confirmation Modal */}
      <AdminConfirmModal
        open={Boolean(deleteTarget)}
        lang={lang}
        eyebrow={cDict.deleteModal.eyebrow}
        title={cDict.deleteModal.title}
        description={cDict.deleteModal.description}
        variant="danger"
        impactItems={
          deleteTarget
            ? [
                {
                  label: cDict.deleteModal.authorLabel,
                  value: deleteTarget.author?.full_name || cDict.unknownAuthor,
                },
                {
                  label: cDict.deleteModal.snippetLabel,
                  value: truncateText(deleteTarget.content, MODAL_SNIPPET_MAX_LENGTH),
                },
              ]
            : undefined
        }
        confirmLabel={cDict.deleteModal.confirmLabel}
        isPending={isPending}
        errorMessage={deleteError}
        onClose={() => {
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={handleConfirmDelete}
      />
    </section>
  );
}
