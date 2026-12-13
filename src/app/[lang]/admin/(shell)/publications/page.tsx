import React from 'react';
import { notFound } from 'next/navigation';
import { resolveLocale } from '@/i18n-config';
import { getDictionary } from '@/dictionaries';
import { getAuthenticatedUser } from '@/lib/auth';
import {
  ADMIN_SECTIONS,
  buildAdminSectionPath,
  canAccessAdminSection,
} from '@/lib/admin/navigation';
import { ADMIN_PAGE_SIZES, type RawSearchParams } from '@/lib/admin/searchParams';
import {
  PERMISSIONS,
  getAdminEligibleAuthorOptions,
  getAdminPublicationAuthorOptions,
  getAdminPublications,
  hasPermission,
  parseAdminPublicationsSearchParams,
} from '@/lib/db';
import AdminAccessDenied from '@/components/admin/AdminAccessDenied';
import AdminPagination from '@/components/admin/AdminPagination';
import AdminPublicationsToolbar from '@/components/admin/publications/AdminPublicationsToolbar';
import AdminPublicationsTable from '@/components/admin/publications/AdminPublicationsTable';

function serializeRawSearchParams(raw: RawSearchParams): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    const single = Array.isArray(value) ? value[0] : value;
    if (single !== undefined && single !== '') {
      sp.set(key, single);
    }
  }
  return sp.toString();
}

export default async function AdminPublicationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<RawSearchParams>;
}) {
  const [{ permissions }, resolvedParams, resolvedSearchParams] = await Promise.all([
    getAuthenticatedUser(),
    params,
    searchParams,
  ]);
  const lang = resolveLocale(resolvedParams?.lang);

  if (!hasPermission(permissions, PERMISSIONS.ADMIN_ACCESS)) {
    notFound();
  }

  if (!canAccessAdminSection(permissions, ADMIN_SECTIONS.PUBLICATIONS)) {
    return <AdminAccessDenied lang={lang} />;
  }

  const parsed = parseAdminPublicationsSearchParams(resolvedSearchParams ?? {});
  const canUpdateAny = hasPermission(permissions, PERMISSIONS.PUBLICATIONS_UPDATE_ANY);
  const [dict, pageResult, authorOptions, eligibleAuthors] = await Promise.all([
    getDictionary(lang),
    getAdminPublications({
      q: parsed.q,
      page: parsed.page,
      pageSize: ADMIN_PAGE_SIZES.PUBLICATIONS,
      sort: parsed.sort,
      status: parsed.status,
      type: parsed.type,
      author: parsed.author,
      pinned: parsed.pinned,
      newsletter: parsed.newsletter,
    }),
    getAdminPublicationAuthorOptions(),
    canUpdateAny ? getAdminEligibleAuthorOptions() : Promise.resolve([]),
  ]);

  const pubDict = dict.admin.publications;
  const basePath = buildAdminSectionPath(lang, ADMIN_SECTIONS.PUBLICATIONS);
  const currentQuery = serializeRawSearchParams(resolvedSearchParams ?? {});
  const isOutOfRange =
    pageResult.totalCount > 0 &&
    pageResult.items.length === 0 &&
    pageResult.page > pageResult.totalPages;

  return (
    <section className="space-y-6">
      <div className="space-y-1">
        <h2 className="font-serif text-2xl font-bold text-charcoal">{pubDict.heading}</h2>
        <p className="font-sans text-sm text-charcoal/70">{pubDict.description}</p>
      </div>

      <AdminPublicationsToolbar
        lang={lang}
        params={parsed}
        authorOptions={authorOptions}
      />

      {!isOutOfRange && (
        <AdminPublicationsTable
          lang={lang}
          rows={pageResult.items}
          permissions={permissions}
          eligibleAuthors={eligibleAuthors}
        />
      )}

      <AdminPagination
        lang={lang}
        basePath={basePath}
        currentQuery={currentQuery}
        page={pageResult.page}
        pageSize={pageResult.pageSize}
        totalCount={pageResult.totalCount}
        itemsCount={pageResult.items.length}
        showingRangeTemplate={pubDict.showingRange}
      />
    </section>
  );
}
