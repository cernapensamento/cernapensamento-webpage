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
    return <AdminAccessDenied lang={lang} />;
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
    <section className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-lines pb-4">
        <div className="space-y-1">
          <p className="font-sans text-[11px] font-bold uppercase tracking-[0.2em] text-gold">
            {editorDict.eyebrow}
          </p>
          <h2 className="font-serif text-2xl font-bold text-charcoal">
            {editorDict.heading}
          </h2>
          <p className="font-sans text-sm text-charcoal/70">
            {editorDict.description}
          </p>
        </div>

        <Link
          href={backHref}
          className="inline-flex items-center px-3 py-2 border border-lines bg-surface font-sans text-xs font-bold uppercase tracking-[0.12em] text-charcoal/80 hover:border-charcoal hover:text-charcoal transition-colors"
        >
          ← {editorDict.backToPublications}
        </Link>
      </div>

      <EditarArticuloForm
        publication={publication}
        permissions={permissions}
        lang={lang}
        dict={dict.articleEditor}
        redirectTo={backHref}
        saveAction={adminSavePublicationAction}
      />
    </section>
  );
}
