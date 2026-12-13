import React from 'react';
import { notFound } from 'next/navigation';
import { getAuthenticatedUser } from '@/lib/auth';
import { resolveLocale } from '@/i18n-config';
import { listAdminTags, PERMISSIONS, hasPermission } from '@/lib/db';
import {
  ADMIN_PAGE_SIZES,
  ADMIN_SECTIONS,
  canAccessAdminSection,
  parseAdminSearchParams,
  type RawSearchParams,
} from '@/lib/admin';
import AdminAccessDenied from '@/components/admin/AdminAccessDenied';
import AdminTagsTable from '@/components/admin/AdminTagsTable';

export default async function AdminTagsPage({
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

  if (!canAccessAdminSection(permissions, ADMIN_SECTIONS.TAGS)) {
    return <AdminAccessDenied lang={lang} />;
  }

  const { q, page } = parseAdminSearchParams(resolvedSearchParams);
  const result = await listAdminTags({
    lang,
    q,
    page,
    pageSize: ADMIN_PAGE_SIZES.TAGS,
  });

  const canCreate = hasPermission(permissions, PERMISSIONS.TAGS_CREATE);
  const canUpdate = hasPermission(permissions, PERMISSIONS.TAGS_UPDATE);
  const canDelete = hasPermission(permissions, PERMISSIONS.TAGS_DELETE);

  return (
    <AdminTagsTable
      lang={lang}
      tags={result.items}
      totalCount={result.totalCount}
      page={result.page}
      totalPages={result.totalPages}
      searchQuery={q}
      canCreate={canCreate}
      canUpdate={canUpdate}
      canDelete={canDelete}
    />
  );
}
