import React from 'react';
import { getAuthenticatedUser } from '@/lib/auth';
import { getPermittedAdminSections } from '@/lib/admin/navigation';
import { resolveLocale } from '@/i18n-config';
import AdminShell from '@/components/admin/AdminShell';

export default async function AdminShellLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ lang: string }>;
}) {
  const [{ permissions }, resolvedParams] = await Promise.all([
    getAuthenticatedUser(),
    params,
  ]);
  const lang = resolveLocale(resolvedParams?.lang);
  const permittedSections = getPermittedAdminSections(permissions);

  return (
    <AdminShell lang={lang} permittedSections={permittedSections}>
      {children}
    </AdminShell>
  );
}
