import React from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { resolveLocale } from '@/i18n-config';
import { getDictionary } from '@/dictionaries';
import { getAuthenticatedUser } from '@/lib/auth';
import {
  ADMIN_SECTIONS,
  buildAdminSectionPath,
} from '@/lib/admin/navigation';
import {
  PERMISSIONS,
  getPublicationBySlug,
  hasAllPermissions,
} from '@/lib/db';
import { adminSavePublicationAction } from '@/actions/admin/publications';
import AdminAccessDenied from '@/components/admin/AdminAccessDenied';
import EditarArticuloForm from '@/components/forms/EditarArticuloForm';

interface AdminEditPublicationPageProps {
  params: Promise<{ lang: string; slug: string }>;
}

const REQUIRED_ADMIN_EDITOR_PERMISSIONS = [
  PERMISSIONS.ADMIN_ACCESS,
  PERMISSIONS.PUBLICATIONS_READ_ALL,
  PERMISSIONS.PUBLICATIONS_UPDATE_ANY,
] as const;

export default async function AdminEditPublicationPage({
  params,
}: AdminEditPublicationPageProps) {
  const [{ permissions }, resolvedParams] = await Promise.all([
    getAuthenticatedUser(),
    params,
  ]);
  const lang = resolveLocale(resolvedParams?.lang);
  const slug = resolvedParams.slug;

  if (!hasAllPermissions(permissions, REQUIRED_ADMIN_EDITOR_PERMISSIONS)) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <AdminAccessDenied lang={lang} />
      </div>
    );
  }

  const [publication, dict] = await Promise.all([
    getPublicationBySlug(slug, { lang }),
    getDictionary(lang),
  ]);

  if (!publication) {
    notFound();
  }

  const backHref = buildAdminSectionPath(lang, ADMIN_SECTIONS.PUBLICATIONS);
  const editorDict = dict.admin.publications.editor;

  return (
    <div className="relative">
      <EditarArticuloForm
        publication={publication}
        permissions={permissions}
        lang={lang}
        dict={dict.articleEditor}
        redirectTo={backHref}
        saveAction={adminSavePublicationAction}
      />

      <Link
        href={backHref}
        aria-label={editorDict.backToPublications}
        title={editorDict.backToPublications}
        className="fixed right-3 bottom-5 sm:right-6 sm:bottom-6 z-40 inline-flex items-center justify-center gap-2 w-10 h-10 sm:w-auto sm:h-auto sm:px-4 sm:py-2.5 rounded-full sm:rounded-none border border-lines bg-surface/95 backdrop-blur-sm text-charcoal shadow-md hover:border-gold hover:text-gold transition-colors"
      >
        <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
          arrow_back
        </span>
        <span className="hidden sm:inline font-sans text-xs font-bold uppercase tracking-[0.12em]">
          {editorDict.backToPublications}
        </span>
      </Link>
    </div>
  );
}
