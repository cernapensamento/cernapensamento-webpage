'use client';

import React from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import { PUBLICATION_STATUSES, PUBLICATION_TYPES } from '@/lib/db/schema';
import { ADMIN_QUERY_KEYS, buildAdminQueryString } from '@/lib/admin/searchParams';
import {
  ADMIN_NEWSLETTER_FILTERS,
  ADMIN_PUBLICATION_SORTS,
  type AdminAuthorOption,
  type AdminPublicationsSearchParams,
} from '@/lib/db/queries/adminPublications';
import AdminSearchBar from '@/components/admin/AdminSearchBar';

export interface AdminPublicationsToolbarProps {
  lang: Locale;
  params: AdminPublicationsSearchParams;
  authorOptions: readonly AdminAuthorOption[];
}

export default function AdminPublicationsToolbar({
  lang,
  params,
  authorOptions,
}: AdminPublicationsToolbarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const dict = getDictionaryClient(lang);
  const pubDict = dict.admin.publications;

  const updateParam = (key: string, value: string) => {
    const query = buildAdminQueryString(
      searchParams,
      { [key]: value || null },
      { resetPagination: true }
    );
    const nextUrl = query ? `${pathname}?${query}` : pathname;
    router.replace(nextUrl, { scroll: false });
  };

  const hasActiveFilters = Boolean(
    params.q ||
      params.status ||
      params.type ||
      params.author ||
      typeof params.pinned === 'boolean' ||
      params.newsletter ||
      params.sort !== ADMIN_PUBLICATION_SORTS.UPDATED
  );

  const handleClearAll = () => {
    router.replace(pathname, { scroll: false });
  };

  const selectClass =
    'px-2.5 py-2 text-xs font-sans bg-surface border border-lines text-charcoal focus:border-gold focus:outline-none cursor-pointer';

  return (
    <div className="space-y-3">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <AdminSearchBar lang={lang} placeholder={pubDict.searchPlaceholder} />

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={pubDict.columns.status}
            value={params.status ?? ''}
            onChange={(e) => updateParam(ADMIN_QUERY_KEYS.STATUS, e.target.value)}
            className={selectClass}
          >
            <option value="">{pubDict.filters.statusAll}</option>
            {Object.values(PUBLICATION_STATUSES).map((st) => (
              <option key={st} value={st}>
                {pubDict.statuses[st]}
              </option>
            ))}
          </select>

          <select
            aria-label={pubDict.columns.type}
            value={params.type ?? ''}
            onChange={(e) => updateParam(ADMIN_QUERY_KEYS.TYPE, e.target.value)}
            className={selectClass}
          >
            <option value="">{pubDict.filters.typeAll}</option>
            {Object.values(PUBLICATION_TYPES).map((tp) => (
              <option key={tp} value={tp}>
                {pubDict.types[tp]}
              </option>
            ))}
          </select>

          <select
            aria-label={pubDict.columns.author}
            value={params.author ?? ''}
            onChange={(e) => updateParam(ADMIN_QUERY_KEYS.AUTHOR, e.target.value)}
            className={selectClass}
          >
            <option value="">{pubDict.filters.authorAll}</option>
            {authorOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.fullName}
              </option>
            ))}
          </select>

          <select
            aria-label={pubDict.columns.pinned}
            value={
              typeof params.pinned === 'boolean' ? (params.pinned ? 'true' : 'false') : ''
            }
            onChange={(e) => updateParam(ADMIN_QUERY_KEYS.PINNED, e.target.value)}
            className={selectClass}
          >
            <option value="">{pubDict.filters.pinnedAll}</option>
            <option value="true">{pubDict.filters.pinnedOnly}</option>
            <option value="false">{pubDict.filters.unpinnedOnly}</option>
          </select>

          <select
            aria-label={pubDict.columns.newsletter}
            value={params.newsletter ?? ''}
            onChange={(e) => updateParam(ADMIN_QUERY_KEYS.NEWSLETTER, e.target.value)}
            className={selectClass}
          >
            <option value="">{pubDict.filters.newsletterAll}</option>
            <option value={ADMIN_NEWSLETTER_FILTERS.SENT}>{pubDict.newsletter.sent}</option>
            <option value={ADMIN_NEWSLETTER_FILTERS.PENDING}>
              {pubDict.newsletter.pending.replace(' {attempts}/{max}', '')}
            </option>
            <option value={ADMIN_NEWSLETTER_FILTERS.FAILED}>
              {pubDict.newsletter.failed.replace(' {attempts}/{max}', '')}
            </option>
            <option value={ADMIN_NEWSLETTER_FILTERS.NOT_SENT}>
              {pubDict.newsletter.notSent}
            </option>
          </select>

          <select
            aria-label={pubDict.filters.sortLabel}
            value={params.sort}
            onChange={(e) =>
              updateParam(
                ADMIN_QUERY_KEYS.SORT,
                e.target.value === ADMIN_PUBLICATION_SORTS.UPDATED ? '' : e.target.value
              )
            }
            className={selectClass}
          >
            <option value={ADMIN_PUBLICATION_SORTS.UPDATED}>
              {pubDict.filters.sortUpdated}
            </option>
            <option value={ADMIN_PUBLICATION_SORTS.PUBLISHED}>
              {pubDict.filters.sortPublished}
            </option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearAll}
              className="px-2.5 py-2 text-xs font-sans font-bold uppercase tracking-[0.12em] border border-lines text-charcoal/70 hover:text-charcoal hover:border-charcoal transition-colors cursor-pointer"
            >
              {pubDict.clearFilters}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
