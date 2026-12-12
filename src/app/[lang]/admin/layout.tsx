import React from 'react';
import { notFound, redirect } from 'next/navigation';
import { getAuthenticatedUser } from '@/lib/auth';
import { PERMISSIONS, hasPermission } from '@/lib/db/schema';
import { getPermittedAdminSections } from '@/lib/admin/navigation';
import { resolveLocale } from '@/i18n-config';
import AdminShell from '@/components/admin/AdminShell';

export default async function AdminLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ lang: string }>;
}) {
  const [{ user, permissions }, resolvedParams] = await Promise.all([
    getAuthenticatedUser(),
    params,
  ]);
  const lang = resolveLocale(resolvedParams?.lang);

  if (!user) {
    redirect(`/${lang}/login`);
  }

  if (!hasPermission(permissions, PERMISSIONS.ADMIN_ACCESS)) {
    notFound();
  }

  const permittedSections = getPermittedAdminSections(permissions);

  return (
    <AdminShell lang={lang} permittedSections={permittedSections}>
      {children}
    </AdminShell>
  );
}
