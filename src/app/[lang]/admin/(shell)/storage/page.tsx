import React from 'react';
import { getAuthenticatedUser } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { resolveLocale } from '@/i18n-config';
import {
  ADMIN_PAGE_SIZES,
  ADMIN_QUERY_KEYS,
  ADMIN_SECTIONS,
  canAccessAdminSection,
  decodeStorageCursor,
  parseAdminSearchParams,
  STORAGE_PREFIX_FILTERS,
  STORAGE_SORT_OPTIONS,
  type RawSearchParams,
} from '@/lib/admin';
import {
  createSupabaseStorageAdminAdapter,
  resolveStorageEntities,
} from '@/lib/admin/storage';
import AdminAccessDenied from '@/components/admin/AdminAccessDenied';
import AdminStorageBrowser from '@/components/admin/storage/AdminStorageBrowser';

interface AdminStoragePageProps {
  params: Promise<{ lang: string }>;
  searchParams: Promise<RawSearchParams>;
}

export default async function AdminStoragePage({ params, searchParams }: AdminStoragePageProps) {
  const [{ permissions }, resolvedParams, resolvedSearchParams] = await Promise.all([
    getAuthenticatedUser(),
    params,
    searchParams,
  ]);
  const lang = resolveLocale(resolvedParams?.lang);

  if (!canAccessAdminSection(permissions, ADMIN_SECTIONS.STORAGE)) {
    return <AdminAccessDenied lang={lang} />;
  }

  const supabase = await createClient();
  const adapter = createSupabaseStorageAdminAdapter(supabase);

  const parsed = parseAdminSearchParams(resolvedSearchParams, {
    allowedSorts: STORAGE_SORT_OPTIONS,
    defaultSort: 'newest',
    filters: {
      [ADMIN_QUERY_KEYS.PREFIX]: STORAGE_PREFIX_FILTERS,
    },
  });

  const activePrefix = parsed.filters[ADMIN_QUERY_KEYS.PREFIX];
  const activeSort = adapter.capabilities.supportsSort ? parsed.sort : undefined;
  const activeSearch = adapter.capabilities.supportsSearch && parsed.q ? parsed.q : undefined;
  const validCursor =
    parsed.cursor && decodeStorageCursor(parsed.cursor, activeSort ?? 'newest')
      ? parsed.cursor
      : null;

  const [stats, listing] = await Promise.all([
    adapter.getStorageStats(),
    adapter.listStorageObjects({
      prefix: activePrefix,
      search: activeSearch,
      sort: activeSort,
      cursor: validCursor,
      pageSize: ADMIN_PAGE_SIZES.STORAGE,
    }),
  ]);

  const itemsWithEntities = await resolveStorageEntities(supabase, listing.items, lang);

  return (
    <AdminStorageBrowser
      lang={lang}
      stats={stats}
      items={itemsWithEntities}
      capabilities={adapter.capabilities}
      activePrefix={activePrefix}
      activeSort={activeSort}
      currentCursor={validCursor}
      nextCursor={listing.nextCursor}
      hasMore={listing.hasMore}
    />
  );
}
