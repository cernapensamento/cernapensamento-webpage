import React from 'react';
import { notFound } from 'next/navigation';
import { getAuthenticatedUser } from '@/lib/auth';
import { PERMISSIONS, hasPermission } from '@/lib/db/schema';
import { resolveLocale } from '@/i18n-config';
import {
  ADMIN_SECTIONS,
  canAccessAdminSection,
  ADMIN_PAGE_SIZES,
  ADMIN_QUERY_KEYS,
  parseAdminSearchParams,
  type RawSearchParams,
} from '@/lib/admin';
import {
  getAdminComments,
  getAdminCommentFilterOptions,
  isValidUuid,
} from '@/lib/db';
import AdminAccessDenied from '@/components/admin/AdminAccessDenied';
import AdminCommentsModeration from '@/components/admin/AdminCommentsModeration';

export default async function AdminCommentsPage({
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

  if (!canAccessAdminSection(permissions, ADMIN_SECTIONS.COMMENTS)) {
    return <AdminAccessDenied lang={lang} />;
  }

  const parsed = parseAdminSearchParams(resolvedSearchParams, {
    filters: {
      [ADMIN_QUERY_KEYS.PUBLICATION]: 'string',
      [ADMIN_QUERY_KEYS.AUTHOR]: 'string',
    },
  });

  const rawPublicationId = parsed.filters[ADMIN_QUERY_KEYS.PUBLICATION];
  const rawAuthorId = parsed.filters[ADMIN_QUERY_KEYS.AUTHOR];
  const publicationId = isValidUuid(rawPublicationId) ? rawPublicationId : undefined;
  const authorId = isValidUuid(rawAuthorId) ? rawAuthorId : undefined;

  const [commentsPage, filterOptions] = await Promise.all([
    getAdminComments({
      q: parsed.q,
      publicationId,
      authorId,
      page: parsed.page,
      pageSize: ADMIN_PAGE_SIZES.COMMENTS,
    }),
    getAdminCommentFilterOptions(),
  ]);

  return (
    <AdminCommentsModeration
      lang={lang}
      comments={commentsPage.items}
      total={commentsPage.total}
      page={commentsPage.page}
      totalPages={commentsPage.totalPages}
      filterOptions={filterOptions}
      initialPublicationId={publicationId ?? ''}
      initialAuthorId={authorId ?? ''}
      initialQuery={parsed.q}
    />
  );
}
