'use client';

import React, { useId, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { getDictionaryClient } from '@/dictionaries/client';
import type { Locale } from '@/i18n-config';
import {
  ADMIN_QUERY_KEYS,
  buildAdminQueryString,
  formatStorageBytes,
  STORAGE_PREFIX_FILTERS,
  STORAGE_SORT_OPTIONS,
  type StorageAdapterCapabilities,
  type StorageObjectCategory,
  type StorageObjectWithEntity,
  type StoragePrefixFilter,
  type StorageSortOption,
  type StorageStats,
} from '@/lib/admin';
import AdminSearchBar from '@/components/admin/AdminSearchBar';
import StoragePreviewModal from './StoragePreviewModal';

export interface AdminStorageBrowserProps {
  lang: Locale;
  stats: StorageStats;
  items: readonly StorageObjectWithEntity[];
  capabilities: StorageAdapterCapabilities;
  activePrefix: StoragePrefixFilter | undefined;
  activeSort: StorageSortOption | undefined;
  currentCursor: string | null;
  nextCursor: string | null;
  hasMore: boolean;
}

const CATEGORY_ICONS: Record<StorageObjectCategory, string> = {
  user_avatar: 'account_circle',
  publication_cover: 'image',
  publication_inline: 'photo_library',
  publication_asset: 'perm_media',
  orphan: 'folder_off',
  legacy: 'inventory_2',
};

function formatDate(iso: string | null, lang: Locale): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const localeTag = lang === 'gl' ? 'gl-ES' : 'es-ES';
  return new Intl.DateTimeFormat(localeTag, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  }).format(date);
}

export default function AdminStorageBrowser({
  lang,
  stats,
  items,
  capabilities,
  activePrefix,
  activeSort,
  currentCursor,
  nextCursor,
  hasMore,
}: AdminStorageBrowserProps) {
  const dict = getDictionaryClient(lang);
  const storageDict = dict.admin.storage;
  const paginationDict = dict.admin.pagination;

  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const prefixSelectId = useId();
  const sortSelectId = useId();

  const [previewItem, setPreviewItem] = useState<StorageObjectWithEntity | null>(null);

  const navigateWithUpdates = (
    updates: Record<string, string | number | null | undefined>,
    resetPagination = true
  ) => {
    const query = buildAdminQueryString(searchParams.toString(), updates, { resetPagination });
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const buildCursorHref = (targetCursor: string | null): string => {
    const query = buildAdminQueryString(
      searchParams.toString(),
      {
        [ADMIN_QUERY_KEYS.CURSOR]: targetCursor,
        [ADMIN_QUERY_KEYS.PAGE]: null,
      },
      { resetPagination: false }
    );
    return query ? `${pathname}?${query}` : pathname;
  };

  const prefixLabels: Record<StoragePrefixFilter, string> = {
    'users/': storageDict.filters.prefixUsers,
    'publications/': storageDict.filters.prefixPublications,
    '_orphans/': storageDict.filters.prefixOrphans,
  };

  const sortLabels: Record<StorageSortOption, string> = {
    newest: storageDict.filters.sortNewest,
    largest: storageDict.filters.sortLargest,
  };

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <h2 className="font-serif text-2xl font-bold text-charcoal">{storageDict.title}</h2>
            <span className="px-2 py-0.5 text-[10px] font-sans font-bold uppercase tracking-[0.18em] border border-lines bg-surface text-charcoal/70">
              {storageDict.readOnlyBadge}
            </span>
          </div>
          <p className="font-sans text-sm text-charcoal/65 max-w-2xl">{storageDict.subtitle}</p>
        </div>
      </div>

      {/* Summary metrics bar */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="border border-lines bg-surface p-4 space-y-1">
          <p className="text-[10px] font-sans font-bold uppercase tracking-[0.18em] text-charcoal/60">
            {storageDict.summary.totalObjects}
          </p>
          <p className="font-serif text-2xl font-bold text-charcoal">{stats.totalCount}</p>
        </div>

        <div className="border border-lines bg-surface p-4 space-y-1">
          <p className="text-[10px] font-sans font-bold uppercase tracking-[0.18em] text-charcoal/60">
            {storageDict.summary.totalSize}
          </p>
          <p className="font-serif text-2xl font-bold text-gold">
            {formatStorageBytes(stats.totalBytes)}
          </p>
        </div>

        <div className="border border-lines bg-surface p-4 space-y-1">
          <p className="text-[10px] font-sans font-bold uppercase tracking-[0.18em] text-charcoal/60">
            {storageDict.summary.usersCategory}
          </p>
          <p className="font-sans text-sm font-semibold text-charcoal">
            {formatStorageBytes(stats.categories.users.bytes)}
          </p>
          <p className="font-mono text-[11px] text-charcoal/60">
            {stats.categories.users.count} {storageDict.summary.objectsUnit}
          </p>
        </div>

        <div className="border border-lines bg-surface p-4 space-y-1">
          <p className="text-[10px] font-sans font-bold uppercase tracking-[0.18em] text-charcoal/60">
            {storageDict.summary.publicationsCategory}
          </p>
          <p className="font-sans text-sm font-semibold text-charcoal">
            {formatStorageBytes(stats.categories.publications.bytes)}
          </p>
          <p className="font-mono text-[11px] text-charcoal/60">
            {stats.categories.publications.count} {storageDict.summary.objectsUnit}
          </p>
        </div>

        <div className="border border-lines bg-surface p-4 space-y-1 col-span-2 lg:col-span-1">
          <p className="text-[10px] font-sans font-bold uppercase tracking-[0.18em] text-charcoal/60">
            {storageDict.summary.legacyCategory}
          </p>
          <p className="font-sans text-sm font-semibold text-charcoal">
            {formatStorageBytes(stats.categories.legacy.bytes)}
          </p>
          <p className="font-mono text-[11px] text-charcoal/60">
            {stats.categories.legacy.count} {storageDict.summary.objectsUnit}
          </p>
        </div>
      </section>

      {/* Filter toolbar (search & sort strictly gated by adapter.capabilities) */}
      <section className="flex flex-wrap items-center gap-3">
        {capabilities.supportsSearch && (
          <AdminSearchBar
            lang={lang}
            placeholder={storageDict.filters.searchPlaceholder}
            className="min-w-[220px]"
          />
        )}

        <div className="flex items-center gap-2">
          <label
            htmlFor={prefixSelectId}
            className="text-[11px] font-sans font-bold uppercase tracking-[0.14em] text-charcoal/60"
          >
            {storageDict.filters.prefixLabel}
          </label>
          <select
            id={prefixSelectId}
            value={activePrefix ?? ''}
            onChange={(e) =>
              navigateWithUpdates({
                [ADMIN_QUERY_KEYS.PREFIX]: e.target.value || null,
              })
            }
            className="px-3 py-2 text-xs font-sans bg-surface border border-lines text-charcoal focus:border-gold focus:outline-none"
          >
            <option value="">{storageDict.filters.prefixAll}</option>
            {STORAGE_PREFIX_FILTERS.map((prefix) => (
              <option key={prefix} value={prefix}>
                {prefixLabels[prefix]}
              </option>
            ))}
          </select>
        </div>

        {capabilities.supportsSort && (
          <div className="flex items-center gap-2">
            <label
              htmlFor={sortSelectId}
              className="text-[11px] font-sans font-bold uppercase tracking-[0.14em] text-charcoal/60"
            >
              {storageDict.filters.sortLabel}
            </label>
            <select
              id={sortSelectId}
              value={activeSort ?? 'newest'}
              onChange={(e) =>
                navigateWithUpdates({
                  [ADMIN_QUERY_KEYS.SORT]: e.target.value === 'newest' ? null : e.target.value,
                })
              }
              className="px-3 py-2 text-xs font-sans bg-surface border border-lines text-charcoal focus:border-gold focus:outline-none"
            >
              {STORAGE_SORT_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {sortLabels[opt]}
                </option>
              ))}
            </select>
          </div>
        )}
      </section>

      {/* Objects table */}
      {items.length === 0 ? (
        <div className="border border-lines bg-surface p-8 text-center space-y-3">
          <p className="font-sans text-sm text-charcoal/70">{storageDict.empty}</p>
          {currentCursor && (
            <Link
              href={buildCursorHref(null)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-charcoal bg-charcoal text-parchment hover:bg-gold hover:border-gold hover:text-charcoal transition-colors"
            >
              {paginationDict.backToStart}
            </Link>
          )}
        </div>
      ) : (
        <div className="border border-lines bg-parchment overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[820px]">
            <caption className="sr-only">{storageDict.table.caption}</caption>
            <thead>
              <tr className="border-b border-lines bg-surface text-[10px] font-sans font-bold uppercase tracking-[0.18em] text-charcoal/65">
                <th className="py-3 px-3 w-12">{storageDict.table.colType}</th>
                <th className="py-3 px-3">{storageDict.table.colPath}</th>
                <th className="py-3 px-3">{storageDict.table.colCategory}</th>
                <th className="py-3 px-3">{storageDict.table.colSize}</th>
                <th className="py-3 px-3">{storageDict.table.colMime}</th>
                <th className="py-3 px-3">{storageDict.table.colCreated}</th>
                <th className="py-3 px-3">{storageDict.table.colEntity}</th>
                <th className="py-3 px-3 text-right">{storageDict.table.colActions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-lines text-xs font-sans">
              {items.map((item) => {
                const icon = CATEGORY_ICONS[item.category];
                const categoryLabel = storageDict.categories[item.category];
                const entity = item.resolvedEntity;

                return (
                  <tr key={item.id} className="hover:bg-surface/60 transition-colors">
                    <td className="py-3 px-3 align-middle">
                      <span
                        className="material-symbols-outlined text-[18px] text-charcoal/70"
                        aria-hidden="true"
                      >
                        {icon}
                      </span>
                    </td>
                    <td className="py-3 px-3 align-middle max-w-[300px]">
                      <p className="font-semibold text-charcoal truncate" title={item.filename}>
                        {item.filename}
                      </p>
                      <p
                        className="font-mono text-[11px] text-charcoal/55 truncate"
                        title={item.path}
                      >
                        {item.path}
                      </p>
                    </td>
                    <td className="py-3 px-3 align-middle whitespace-nowrap text-charcoal/80">
                      {categoryLabel}
                    </td>
                    <td className="py-3 px-3 align-middle whitespace-nowrap font-mono text-charcoal">
                      {formatStorageBytes(item.sizeBytes)}
                    </td>
                    <td className="py-3 px-3 align-middle whitespace-nowrap font-mono text-[11px] text-charcoal/65">
                      {item.mimeType ?? '—'}
                    </td>
                    <td className="py-3 px-3 align-middle whitespace-nowrap text-charcoal/70">
                      {formatDate(item.createdAt, lang)}
                    </td>
                    <td className="py-3 px-3 align-middle max-w-[200px]">
                      {!entity ? (
                        <span className="text-charcoal/40">—</span>
                      ) : entity.status === 'missing' ? (
                        <span
                          title={entity.id}
                          className="inline-flex items-center px-2 py-0.5 text-[10px] font-sans font-bold uppercase tracking-wider border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                        >
                          {storageDict.missingEntity}
                        </span>
                      ) : entity.slug ? (
                        <Link
                          href={
                            entity.kind === 'user'
                              ? `/${lang}/autor/${entity.slug}`
                              : `/${lang}/articulo/${entity.slug}`
                          }
                          className="text-charcoal hover:text-gold underline decoration-lines underline-offset-2 truncate block"
                          title={entity.label}
                        >
                          {entity.label}
                        </Link>
                      ) : (
                        <span className="text-charcoal/80 truncate block" title={entity.label}>
                          {entity.label}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 align-middle whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPreviewItem(item)}
                          className="px-2.5 py-1 text-[11px] font-sans font-semibold border border-lines bg-surface text-charcoal hover:border-gold hover:text-gold transition-colors cursor-pointer"
                        >
                          {storageDict.actions.preview}
                        </button>
                        <a
                          href={item.publicUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 text-[11px] font-sans font-semibold border border-lines text-charcoal/75 hover:border-gold hover:text-gold transition-colors"
                        >
                          {storageDict.actions.open}
                        </a>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Cursor pagination footer */}
      {items.length > 0 && (currentCursor || (hasMore && nextCursor)) && (
        <nav
          aria-label={storageDict.table.caption}
          className="flex items-center justify-between gap-4 pt-2"
        >
          <div>
            {currentCursor && (
              <Link
                href={buildCursorHref(null)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-lines bg-surface text-charcoal hover:border-gold hover:text-gold transition-colors"
              >
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  first_page
                </span>
                <span>{paginationDict.backToStart}</span>
              </Link>
            )}
          </div>
          <div>
            {hasMore && nextCursor && (
              <Link
                href={buildCursorHref(nextCursor)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-sans font-bold uppercase tracking-[0.14em] border border-charcoal bg-charcoal text-parchment hover:bg-gold hover:border-gold hover:text-charcoal transition-colors"
              >
                <span>{paginationDict.next}</span>
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  chevron_right
                </span>
              </Link>
            )}
          </div>
        </nav>
      )}

      <StoragePreviewModal item={previewItem} lang={lang} onClose={() => setPreviewItem(null)} />
    </div>
  );
}
