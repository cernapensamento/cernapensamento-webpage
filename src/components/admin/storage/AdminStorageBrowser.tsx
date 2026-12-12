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
  STORAGE_BUCKET_CAPACITY_BYTES,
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
  };

  const sortLabels: Record<StorageSortOption, string> = {
    newest: storageDict.filters.sortNewest,
    largest: storageDict.filters.sortLargest,
  };

  const capacityPercent = Math.min(
    100,
    Math.max(0, (stats.totalBytes / STORAGE_BUCKET_CAPACITY_BYTES) * 100)
  );
  const formattedCapacityPercent =
    capacityPercent > 0 && capacityPercent < 0.1
      ? '<0.1'
      : capacityPercent.toFixed(capacityPercent >= 10 ? 0 : 1);

  const imageCount = stats.fileTypes.images;
  const otherCount = stats.fileTypes.other;
  const fileTypeTotal = imageCount + otherCount;
  const imageRatio = fileTypeTotal > 0 ? imageCount / fileTypeTotal : 0;
  const imagePercent = fileTypeTotal > 0 ? Math.round(imageRatio * 100) : 0;
  const otherPercent = fileTypeTotal > 0 ? 100 - imagePercent : 0;

  const ringRadius = 26;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const imageDashLength = ringCircumference * imageRatio;

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="font-serif text-2xl font-bold text-charcoal">{storageDict.title}</h2>
          <p className="font-sans text-sm text-charcoal/65 max-w-2xl">{storageDict.subtitle}</p>
        </div>
      </div>

      {/* Summary metrics bar */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* Storage used / capacity */}
        <div className="border border-lines bg-surface p-4 flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <p className="text-[10px] font-sans font-bold uppercase tracking-[0.18em] text-charcoal/60">
              {storageDict.summary.totalSize}
            </p>
            <p className="font-serif text-2xl font-bold text-gold">
              <span>{formatStorageBytes(stats.totalBytes)}</span>
              <span className="font-sans text-xs font-medium text-charcoal/55 ml-1.5">
                / {formatStorageBytes(STORAGE_BUCKET_CAPACITY_BYTES)}
              </span>
            </p>
          </div>
          <div className="space-y-1.5">
            <div
              className="h-1.5 w-full bg-lines/60 overflow-hidden"
              role="progressbar"
              aria-valuenow={Math.round(capacityPercent)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={storageDict.summary.totalSize}
            >
              <div
                className="h-full bg-gold transition-all"
                style={{ width: `${Math.min(100, Math.max(capacityPercent, stats.totalBytes > 0 ? 1 : 0))}%` }}
              />
            </div>
            <p className="font-mono text-[11px] text-charcoal/60">
              {storageDict.summary.capacityUsedPercent.replace('{percent}', formattedCapacityPercent)}
            </p>
          </div>
        </div>

        {/* Total elements */}
        <div className="border border-lines bg-surface p-4 flex flex-col justify-between">
          <p className="text-[10px] font-sans font-bold uppercase tracking-[0.18em] text-charcoal/60">
            {storageDict.summary.totalObjects}
          </p>
          <p className="font-serif text-3xl font-bold text-charcoal mt-2">{stats.totalCount}</p>
        </div>

        {/* File types ring chart */}
        <div className="border border-lines bg-surface p-4 flex items-center gap-4">
          <div className="shrink-0">
            <svg
              width="68"
              height="68"
              viewBox="0 0 68 68"
              role="img"
              aria-label={storageDict.summary.fileTypesTitle}
              className="-rotate-90"
            >
              <circle
                cx="34"
                cy="34"
                r={ringRadius}
                fill="none"
                strokeWidth="8"
                className={fileTypeTotal > 0 ? 'stroke-charcoal/20' : 'stroke-lines'}
              />
              {fileTypeTotal > 0 && imageCount > 0 && (
                <circle
                  cx="34"
                  cy="34"
                  r={ringRadius}
                  fill="none"
                  strokeWidth="8"
                  strokeDasharray={`${imageDashLength} ${ringCircumference}`}
                  strokeLinecap="butt"
                  className="stroke-gold"
                />
              )}
            </svg>
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-[10px] font-sans font-bold uppercase tracking-[0.18em] text-charcoal/60">
              {storageDict.summary.fileTypesTitle}
            </p>
            {fileTypeTotal === 0 ? (
              <p className="font-sans text-xs text-charcoal/55">{storageDict.summary.fileTypesEmpty}</p>
            ) : (
              <ul className="space-y-1 text-xs font-sans">
                <li className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-charcoal truncate">
                    <span className="w-2 h-2 shrink-0 bg-gold" aria-hidden="true" />
                    <span className="truncate">{storageDict.summary.fileTypesImages}</span>
                  </span>
                  <span className="font-mono text-[11px] text-charcoal/70 whitespace-nowrap">
                    {imageCount} ({imagePercent}%)
                  </span>
                </li>
                <li className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-charcoal/80 truncate">
                    <span className="w-2 h-2 shrink-0 bg-charcoal/25" aria-hidden="true" />
                    <span className="truncate">{storageDict.summary.fileTypesOther}</span>
                  </span>
                  <span className="font-mono text-[11px] text-charcoal/65 whitespace-nowrap">
                    {otherCount} ({otherPercent}%)
                  </span>
                </li>
              </ul>
            )}
          </div>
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
                      {!entity || entity.status === 'unknown' ? (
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
                        {item.mimeType?.startsWith('image/') && (
                          <button
                            type="button"
                            onClick={() => setPreviewItem(item)}
                            className="px-2.5 py-1 text-[11px] font-sans font-semibold border border-lines bg-surface text-charcoal hover:border-gold hover:text-gold transition-colors cursor-pointer"
                          >
                            {storageDict.actions.preview}
                          </button>
                        )}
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
