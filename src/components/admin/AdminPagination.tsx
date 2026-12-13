import Link from 'next/link';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import { buildAdminPageHref } from '@/lib/admin/searchParams';

export interface AdminPaginationProps {
  lang: Locale;
  basePath: string;
  currentQuery: string;
  page: number;
  pageSize: number;
  totalCount: number;
  itemsCount: number;
  showingRangeTemplate?: string;
  /** When true, also renders the out-of-range fallback when `itemsCount === 0 && page > 1` (even if `totalCount === 0`). */
  showOutOfRangeWhenEmpty?: boolean;
  /** When true, hides the footer bar when `totalPages <= 1`. */
  hideWhenSinglePage?: boolean;
}

/**
 * Offset pagination footer ("Showing X–Y of N", Previous/Next) with an out-of-range
 * fallback banner ("Back to page 1") when `page > totalPages`.
 */
export default function AdminPagination({
  lang,
  basePath,
  currentQuery,
  page,
  pageSize,
  totalCount,
  itemsCount,
  showingRangeTemplate,
  showOutOfRangeWhenEmpty = false,
  hideWhenSinglePage = false,
}: AdminPaginationProps) {
  const dict = getDictionaryClient(lang);
  const paginationDict = dict.admin.pagination;
  const totalPages = totalCount > 0 ? Math.ceil(totalCount / pageSize) : 0;

  const isOutOfRange =
    itemsCount === 0 &&
    ((totalCount > 0 && page > totalPages) || (showOutOfRangeWhenEmpty && page > 1));

  if (isOutOfRange) {
    return (
      <div className="border border-lines bg-surface p-6 text-center space-y-3">
        <p className="font-sans text-sm text-charcoal/70">{paginationDict.outOfRange}</p>
        <Link
          href={buildAdminPageHref(basePath, currentQuery, 1)}
          className="inline-flex items-center gap-1.5 px-4 py-2 border border-charcoal bg-charcoal text-parchment hover:bg-gold hover:border-gold hover:text-charcoal transition-colors text-xs font-sans font-bold uppercase tracking-[0.14em]"
        >
          {paginationDict.backToFirstPage}
        </Link>
      </div>
    );
  }

  if (totalCount === 0 || (hideWhenSinglePage && totalPages <= 1)) {
    return null;
  }

  const from = (page - 1) * pageSize + 1;
  const to = Math.min(from + itemsCount - 1, totalCount);
  const template = showingRangeTemplate ?? dict.admin.publications.showingRange;
  const showingText = template
    .replace('{from}', String(from))
    .replace('{to}', String(to))
    .replace('{total}', String(totalCount));

  const pageOfText = paginationDict.pageOf
    .replace('{page}', String(page))
    .replace('{total}', String(Math.max(1, totalPages)));

  const hasPrev = page > 1;
  const hasNext = page < totalPages;

  return (
    <nav
      aria-label={paginationDict.ariaLabel}
      className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 text-xs font-sans"
    >
      <p className="text-charcoal/70">{showingText}</p>
      <div className="flex items-center gap-2">
        {hasPrev ? (
          <Link
            href={buildAdminPageHref(basePath, currentQuery, page - 1)}
            className="px-3 py-1.5 border border-lines bg-surface text-charcoal hover:border-charcoal transition-colors font-bold uppercase tracking-[0.12em]"
          >
            {paginationDict.previous}
          </Link>
        ) : (
          <span
            aria-disabled="true"
            className="px-3 py-1.5 border border-lines/60 bg-surface/50 text-charcoal/35 font-bold uppercase tracking-[0.12em]"
          >
            {paginationDict.previous}
          </span>
        )}
        <span className="px-2 text-charcoal/70 font-mono">{pageOfText}</span>
        {hasNext ? (
          <Link
            href={buildAdminPageHref(basePath, currentQuery, page + 1)}
            className="px-3 py-1.5 border border-lines bg-surface text-charcoal hover:border-charcoal transition-colors font-bold uppercase tracking-[0.12em]"
          >
            {paginationDict.next}
          </Link>
        ) : (
          <span
            aria-disabled="true"
            className="px-3 py-1.5 border border-lines/60 bg-surface/50 text-charcoal/35 font-bold uppercase tracking-[0.12em]"
          >
            {paginationDict.next}
          </span>
        )}
      </div>
    </nav>
  );
}
