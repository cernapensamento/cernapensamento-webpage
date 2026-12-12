import React from 'react';
import { notFound, redirect } from 'next/navigation';
import { getAuthenticatedUser } from '@/lib/auth';
import { PERMISSIONS, hasPermission } from '@/lib/db/schema';
import { resolveLocale } from '@/i18n-config';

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

  return <>{children}</>;
}
